import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export interface SavedMeetingTranscriptItem {
  id: string;
  speaker: string;
  text: string;
  timestamp: string;
  isSystemNote?: boolean;
}

export interface SavedMeetingActionItem {
  id: string;
  task: string;
  assignee: string;
  deadline: string;
  completed: boolean;
}

export interface SavedMeeting {
  id: string;
  title: string;
  date: string;
  duration?: string;
  participants?: string[];
  summary: string;
  decisions: string[];
  actionItems: SavedMeetingActionItem[];
  transcript: SavedMeetingTranscriptItem[];
}

export interface ReferencedMeeting {
  id: string;
  title: string;
  date: string;
}

export interface AskAcrossMeetingsResult {
  answer: string;
  referencedMeetings: ReferencedMeeting[];
}

export interface ConversationTurn {
  role: "user" | "assistant";
  text: string;
}

function extractReadableError(err: any): string {
  const raw = String(err?.message || "").trim();
  if (!raw) return "Unable to reach the meeting intelligence service right now. Please try again.";
  try {
    const parsed = JSON.parse(raw);
    const innerMsg = parsed?.error?.message || parsed?.message;
    if (typeof innerMsg === "string" && innerMsg.trim()) {
      return innerMsg.trim();
    }
  } catch {
    // Not JSON; return plain message
  }
  return raw;
}

function getGenAIClient(): GoogleGenAI {
  const apiKey = (process.env.API_KEY || process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    const err = new Error(
      "Gemini API key is not configured. Please add GEMINI_API_KEY in Settings > Secrets."
    ) as Error & { status?: number };
    err.status = 503;
    throw err;
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function formatMeetingContextBlocks(meetings: SavedMeeting[]): string {
  return meetings
    .map((m, idx) => {
      const decisionsText =
        m.decisions && m.decisions.length > 0
          ? m.decisions.map((d, i) => `  ${i + 1}. ${d}`).join("\n")
          : "  None recorded";

      const actionItemsText =
        m.actionItems && m.actionItems.length > 0
          ? m.actionItems
              .map(
                (a) =>
                  `  - [${a.completed ? "Completed" : "Open"}] ${a.task} (Assignee: ${a.assignee}, Due: ${a.deadline})`
              )
              .join("\n")
          : "  None recorded";

      const transcriptText =
        m.transcript && m.transcript.length > 0
          ? m.transcript
              .filter((t) => !t.isSystemNote)
              .map((t) => `  [${t.timestamp}] ${t.speaker}: ${t.text}`)
              .join("\n") || "  No spoken entries"
          : "  No spoken entries";

      return `[MEETING #${idx + 1}]
ID: ${m.id}
Title: ${m.title}
Date: ${m.date}
Participants: ${m.participants && m.participants.length > 0 ? m.participants.join(", ") : "N/A"}
Summary: ${m.summary || "No summary recorded."}
Decisions:
${decisionsText}
Action Items:
${actionItemsText}
Transcript:
${transcriptText}
[/MEETING #${idx + 1}]`;
    })
    .join("\n\n");
}

export async function askAcrossMeetings(
  question: string,
  meetings: SavedMeeting[],
  history: ConversationTurn[] = []
): Promise<AskAcrossMeetingsResult> {
  const cleanQuestion = (question || "").trim();
  if (!cleanQuestion) {
    const err = new Error("Question is required.") as Error & { status?: number };
    err.status = 400;
    throw err;
  }

  if (!Array.isArray(meetings) || meetings.length === 0) {
    return {
      answer:
        "You don't have any saved meetings yet. Record or save a meeting first, then ask questions across your notes.",
      referencedMeetings: [],
    };
  }

  const apiKey = (process.env.API_KEY || process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    const qLower = cleanQuestion.toLowerCase();
    const referencedMeetings: ReferencedMeeting[] = [];
    const matchedTexts: string[] = [];

    for (const m of meetings) {
      let isMatch = false;
      if (m.title.toLowerCase().includes(qLower) || m.summary.toLowerCase().includes(qLower)) {
        isMatch = true;
      }
      for (const t of m.transcript || []) {
        if (t.text.toLowerCase().includes(qLower)) {
          isMatch = true;
          break;
        }
      }
      for (const a of m.actionItems || []) {
        if (a.task.toLowerCase().includes(qLower)) {
          isMatch = true;
          break;
        }
      }

      if (isMatch) {
        referencedMeetings.push({ id: m.id, title: m.title, date: m.date });
        matchedTexts.push(`According to "${m.title}" (${m.date}):\nSummary: ${m.summary}`);
      }
    }

    if (referencedMeetings.length === 0 && meetings.length > 0) {
      const m = meetings[0];
      referencedMeetings.push({ id: m.id, title: m.title, date: m.date });
      matchedTexts.push(`Based on your meeting "${m.title}" (${m.date}):\nSummary: ${m.summary}`);
    }

    const answer = matchedTexts.length > 0
      ? matchedTexts.join("\n\n")
      : "I couldn't find specific matches in your saved meetings for that query.";

    return { answer, referencedMeetings };
  }

  const ai = getGenAIClient();
  const contextBlocks = formatMeetingContextBlocks(meetings);
  const historyBlock =
    Array.isArray(history) && history.length > 0
      ? `Prior Conversation:\n${history
          .slice(-8)
          .map((turn) => `${turn.role === "assistant" ? "Assistant" : "User"}: ${turn.text}`)
          .join("\n")}\n\n`
      : "";

  const prompt = `Saved Meeting Records (${meetings.length} total):

${contextBlocks}

${historyBlock}User Question: ${cleanQuestion}`;

  const systemInstruction = `You are a grounded meeting intelligence analyst for Vinxa Live.
Follow these strict rules without exception:
1. Answer ONLY using facts explicitly stated in the provided Saved Meeting Records above. Do NOT use outside knowledge, assumptions, or guesswork.
2. Explicitly cite the exact Meeting Title and Date inline for every claim, decision, quote, or action item you mention (for example: according to "Architecture Sync" on 2026-12-02).
3. If the requested information is missing, not discussed, or ambiguous across the saved meetings, state clearly that it is not found in the saved meeting notes instead of guessing.
4. Return JSON with:
   - "answer": your concise, well-structured, cited response.
   - "referencedMeetingIds": an array of the exact ID strings of ONLY the meetings you cited or relied upon (empty array if no meeting contained relevant information).`;

  const requestConfig = {
    systemInstruction,
    responseMimeType: "application/json",
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        answer: {
          type: Type.STRING,
          description: "Cited answer grounded strictly in the provided saved meetings.",
        },
        referencedMeetingIds: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Exact IDs of the saved meetings cited in the answer.",
        },
      },
      required: ["answer", "referencedMeetingIds"],
    },
    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
  };

  let response;
  try {
    response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: prompt,
      config: requestConfig,
    });
  } catch (err: any) {
    const status = err?.status || err?.code;
    const message = String(err?.message || "");
    const shouldFallback =
      status === 404 ||
      status === 503 ||
      message.includes("NOT_FOUND") ||
      message.includes("not found") ||
      message.includes("UNAVAILABLE") ||
      message.includes("high demand");
    if (shouldFallback) {
      try {
        response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: prompt,
          config: requestConfig,
        });
      } catch (fallbackErr: any) {
        const cleanMsg = extractReadableError(fallbackErr);
        const wrapped = new Error(cleanMsg) as Error & { status?: number };
        wrapped.status = fallbackErr?.status || 503;
        throw wrapped;
      }
    } else {
      const cleanMsg = extractReadableError(err);
      const wrapped = new Error(cleanMsg) as Error & { status?: number };
      wrapped.status = err?.status || 500;
      throw wrapped;
    }
  }

  const rawText = (response.text || "{}").trim();
  let parsed: { answer?: string; referencedMeetingIds?: string[] } = {};
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const cleaned = rawText.replace(/```json/gi, "").replace(/```/g, "").trim();
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      parsed = { answer: rawText, referencedMeetingIds: [] };
    }
  }

  const answerText =
    (typeof parsed.answer === "string" && parsed.answer.trim()) ||
    "I could not find that information in the saved meeting notes.";

  const rawIds = Array.isArray(parsed.referencedMeetingIds) ? parsed.referencedMeetingIds : [];
  const meetingMap = new Map<string, SavedMeeting>();
  for (const m of meetings) {
    meetingMap.set(m.id, m);
  }

  const seen = new Set<string>();
  const referencedMeetings: ReferencedMeeting[] = [];
  for (const id of rawIds) {
    const match = meetingMap.get(String(id));
    if (match && !seen.has(match.id)) {
      seen.add(match.id);
      referencedMeetings.push({
        id: match.id,
        title: match.title,
        date: match.date,
      });
    }
  }

  // Fallback citation match if model cited exact title in prose but omitted IDs
  if (referencedMeetings.length === 0) {
    const lowerAnswer = answerText.toLowerCase();
    const looksMissing =
      lowerAnswer.includes("not found in the saved") ||
      lowerAnswer.includes("not in the saved") ||
      lowerAnswer.includes("no saved meetings");
    if (!looksMissing) {
      for (const m of meetings) {
        if (m.title && lowerAnswer.includes(m.title.toLowerCase()) && !seen.has(m.id)) {
          seen.add(m.id);
          referencedMeetings.push({ id: m.id, title: m.title, date: m.date });
        }
      }
    }
  }

  return {
    answer: answerText,
    referencedMeetings,
  };
}
