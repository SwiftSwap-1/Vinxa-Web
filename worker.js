/**
 * Vinxa AI — Cloudflare Worker Backend (Zero External NPM Dependencies)
 * Calls Gemini REST API directly using fetch so it runs natively in Cloudflare Workers without module import errors.
 */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const jsonResponse = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });

    try {
      const apiKey = env.GEMINI_API_KEY || env.API_KEY || "";
      if (!apiKey) {
        return jsonResponse(
          { error: "Gemini API key is not configured on the Cloudflare worker environment." },
          503
        );
      }

      // Helper to call Gemini REST API directly
      const callGeminiRest = async (modelName, contents, systemInstruction, responseSchema) => {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
        const payload = {
          contents: typeof contents === "string" ? [{ role: "user", parts: [{ text: contents }] }] : contents,
          ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
          ...(responseSchema ? { generationConfig: { responseMimeType: "application/json", responseSchema } } : {}),
        };

        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error?.message || `Gemini API error (${res.status})`);
        }
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        return text;
      };

      // --- 1. Meeting Summarization & Intelligence ---
      if (path === "/api/gemini/summarize" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const { title, transcript, participants } = body;
        if (!transcript || !Array.isArray(transcript) || transcript.length === 0) {
          return jsonResponse({ error: "Transcript is empty or missing." }, 400);
        }

        const transcriptText = transcript
          .map((item) => `[${item.timestamp}]${item.highlighted ? " [HIGHLIGHTED]" : ""} ${item.speaker}: ${item.text}`)
          .join("\n");

        const prompt = `You are Vinxa AI Meeting Intelligence Analyst. Analyze the finalized meeting transcript below and produce a strictly grounded meeting report.
Meeting Title: ${title || "Untitled Meeting"}
Participants: ${(participants || []).join(", ") || "Unknown Speakers"}

Transcript:
${transcriptText}

Extract:
1. summary: 2-5 sentence executive summary grounded strictly in the transcript.
2. keyTopics: Array of topics discussed.
3. keyPoints: Array of discussion points (prioritize highlighted moments).
4. decisions: Array of confirmed decisions.
5. unresolvedQuestions: Open questions.
6. actionItems: Array of { task, assignee, deadline, uncertain }.
7. uncertainties: Explicitly note any unclear task ownership or unmentioned deadlines.
8. sentiment: One word (Productive, Strategic, Technical, Collaborative, etc.).`;

        const schema = {
          type: "OBJECT",
          properties: {
            summary: { type: "STRING" },
            keyTopics: { type: "ARRAY", items: { type: "STRING" } },
            keyPoints: { type: "ARRAY", items: { type: "STRING" } },
            decisions: { type: "ARRAY", items: { type: "STRING" } },
            unresolvedQuestions: { type: "ARRAY", items: { type: "STRING" } },
            actionItems: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  task: { type: "STRING" },
                  assignee: { type: "STRING" },
                  deadline: { type: "STRING" },
                  uncertain: { type: "BOOLEAN" },
                },
                required: ["task", "assignee", "deadline", "uncertain"],
              },
            },
            uncertainties: { type: "ARRAY", items: { type: "STRING" } },
            sentiment: { type: "STRING" },
          },
          required: [
            "summary",
            "keyTopics",
            "keyPoints",
            "decisions",
            "unresolvedQuestions",
            "actionItems",
            "uncertainties",
            "sentiment",
          ],
        };

        const rawText = await callGeminiRest(
          "gemini-2.5-flash",
          prompt,
          "You are Vinxa AI, an expert meeting analyst. Never fabricate facts.",
          schema
        );

        const report = JSON.parse(rawText || "{}");
        return jsonResponse(report);
      }

      // --- 2. Speech-to-Text Transcription ---
      if (path === "/api/gemini/transcribe" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const { audioBase64, mimeType } = body;
        if (!audioBase64) {
          return jsonResponse({ error: "Audio payload is required." }, 400);
        }

        const contents = [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  mimeType: mimeType || "audio/webm",
                  data: audioBase64,
                },
              },
              { text: "Transcribe only clear spoken words verbatim. If silence or noise, return empty." },
            ],
          },
        ];

        const rawText = await callGeminiRest("gemini-2.5-flash", contents, null, null);
        const text = rawText.trim();
        const lower = text.toLowerCase();
        if (
          !text ||
          lower === "[silence]" ||
          lower === "(silence)" ||
          lower === "silence" ||
          lower === "no speech"
        ) {
          return jsonResponse({ text: "" });
        }

        return jsonResponse({ text });
      }

      // --- 3. Single Meeting Q&A ---
      if (path === "/api/gemini/qa" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const { question, transcript, summary } = body;
        if (!question) {
          return jsonResponse({ error: "Question is required." }, 400);
        }

        const transcriptText = Array.isArray(transcript)
          ? transcript.map((t) => `[${t.timestamp}] ${t.speaker}: ${t.text}`).join("\n")
          : "";

        const prompt = `Based strictly on the meeting summary and transcript below, answer the user's question accurately as Vinxa AI. If the answer is not in the transcript, say so.\nSummary: ${summary || "N/A"}\nTranscript:\n${transcriptText}\nQuestion: ${question}`;

        const answer = await callGeminiRest(
          "gemini-2.5-flash",
          prompt,
          "You are Vinxa AI, a grounded meeting analyst.",
          null
        );

        return jsonResponse({ answer: answer || "I couldn't find an answer in the transcript." });
      }

      // --- 4. Cross-Meeting Intelligence (Ask Across Meetings) ---
      if (path === "/api/gemini/ask-meetings" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const { question, meetings } = body;
        if (!question) {
          return jsonResponse({ error: "Question is required." }, 400);
        }

        const meetingsContext = (meetings || [])
          .map(
            (m) =>
              `Meeting ID: ${m.id}\nTitle: ${m.title}\nDate: ${m.date}\nSummary: ${m.summary}\nDecisions: ${(m.decisions || []).join("; ")}\nAction Items: ${(m.actionItems || []).map((a) => `${a.task} (@${a.assignee})`).join("; ")}`
          )
          .join("\n\n---\n\n");

        const prompt = `You are Vinxa AI, answering user questions across their entire meeting archive.\nSaved Meetings Archive:\n${meetingsContext}\n\nUser Question: ${question}\n\nProvide a comprehensive, accurate answer citing specific meeting titles and dates.`;

        const answer = await callGeminiRest(
          "gemini-2.5-flash",
          prompt,
          "You are Vinxa AI cross-meeting intelligence assistant.",
          null
        );

        return jsonResponse({
          answer: answer || "No relevant information found across your saved meetings.",
          citations: [],
        });
      }

      if (path === "/api/health") {
        return jsonResponse({ status: "ok", service: "Vinxa AI Cloudflare Worker" });
      }

      return jsonResponse({ error: "Not found" }, 404);
    } catch (err) {
      return jsonResponse({ error: err?.message || "Internal server error" }, 500);
    }
  },
};
