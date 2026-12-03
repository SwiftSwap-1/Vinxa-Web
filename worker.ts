/**
 * Vinxa AI — Complete Cloudflare Worker Backend
 * Features:
 * - Gemini AI Meeting Summarization & Report Generation (/api/gemini/summarize)
 * - Gemini AI Verbatim Audio Transcription (/api/gemini/transcribe)
 * - Gemini AI Transcript & Summary Grounded Q&A (/api/gemini/qa)
 * - Cross-Meeting Natural Language Intelligence (/api/gemini/ask-meetings)
 * - Health Check (/api/health)
 */

import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export default {
  async fetch(request: Request, env: any, ctx: any): Promise<Response> {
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

    const jsonResponse = (data: any, status = 200) =>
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

      const ai = new GoogleGenAI({ apiKey });

      // --- 1. Meeting Summarization & Intelligence ---
      if (path === "/api/gemini/summarize" && request.method === "POST") {
        const body: any = await request.json().catch(() => ({}));
        const { title, transcript, participants } = body;
        if (!transcript || !Array.isArray(transcript) || transcript.length === 0) {
          return jsonResponse({ error: "Transcript is empty or missing." }, 400);
        }

        const transcriptText = transcript
          .map((item: any) => `[${item.timestamp}]${item.highlighted ? " [HIGHLIGHTED]" : ""} ${item.speaker}: ${item.text}`)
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

        const response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: prompt,
          config: {
            systemInstruction: "You are Vinxa AI, an expert meeting analyst. Never fabricate facts.",
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                summary: { type: Type.STRING },
                keyTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
                keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
                decisions: { type: Type.ARRAY, items: { type: Type.STRING } },
                unresolvedQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
                actionItems: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      task: { type: Type.STRING },
                      assignee: { type: Type.STRING },
                      deadline: { type: Type.STRING },
                      uncertain: { type: Type.BOOLEAN },
                    },
                    required: ["task", "assignee", "deadline", "uncertain"],
                  },
                },
                uncertainties: { type: Type.ARRAY, items: { type: Type.STRING } },
                sentiment: { type: Type.STRING },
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
            },
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });

        const report = JSON.parse(response.text || "{}");
        return jsonResponse(report);
      }

      // --- 2. Speech-to-Text Transcription ---
      if (path === "/api/gemini/transcribe" && request.method === "POST") {
        const body: any = await request.json().catch(() => ({}));
        const { audioBase64, mimeType } = body;
        if (!audioBase64) {
          return jsonResponse({ error: "Audio payload is required." }, 400);
        }

        const response = await ai.models.generateContent({
          model: "gemini-3.5-transcribe",
          contents: {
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
        });

        const text = (response.text || "").trim();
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
        const body: any = await request.json().catch(() => ({}));
        const { question, transcript, summary } = body;
        if (!question) {
          return jsonResponse({ error: "Question is required." }, 400);
        }

        const transcriptText = Array.isArray(transcript)
          ? transcript.map((t: any) => `[${t.timestamp}] ${t.speaker}: ${t.text}`).join("\n")
          : "";

        const prompt = `Based strictly on the meeting summary and transcript below, answer the user's question accurately as Vinxa AI. If the answer is not in the transcript, say so.
Summary: ${summary || "N/A"}
Transcript:
${transcriptText}
Question: ${question}`;

        const response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: prompt,
          config: {
            systemInstruction: "You are Vinxa AI, a grounded meeting analyst.",
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });

        return jsonResponse({ answer: response.text || "I couldn't find an answer in the transcript." });
      }

      // --- 4. Cross-Meeting Intelligence (Ask Across Meetings) ---
      if (path === "/api/gemini/ask-meetings" && request.method === "POST") {
        const body: any = await request.json().catch(() => ({}));
        const { question, meetings } = body;
        if (!question) {
          return jsonResponse({ error: "Question is required." }, 400);
        }

        const meetingsContext = (meetings || [])
          .map(
            (m: any) =>
              `Meeting ID: ${m.id}\nTitle: ${m.title}\nDate: ${m.date}\nSummary: ${m.summary}\nDecisions: ${(m.decisions || []).join("; ")}\nAction Items: ${(m.actionItems || []).map((a: any) => `${a.task} (@${a.assignee})`).join("; ")}`
          )
          .join("\n\n---\n\n");

        const prompt = `You are Vinxa AI, answering user questions across their entire meeting archive.
Saved Meetings Archive:
${meetingsContext}

User Question: ${question}

Provide a comprehensive, accurate answer citing specific meeting titles and dates.`;

        const response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: prompt,
          config: {
            systemInstruction: "You are Vinxa AI cross-meeting intelligence assistant.",
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });

        return jsonResponse({
          answer: response.text || "No relevant information found across your saved meetings.",
          citations: [],
        });
      }

      if (path === "/api/health") {
        return jsonResponse({ status: "ok", service: "Vinxa AI Cloudflare Worker" });
      }

      return jsonResponse({ error: "Not found" }, 404);
    } catch (err: any) {
      return jsonResponse({ error: err?.message || "Internal server error" }, 500);
    }
  },
};
