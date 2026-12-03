import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import type { WebSocket, WebSocketServer } from "ws";
import type {
  CaptureSource,
  ClientWsMessage,
  LiveIntelligence,
  MeetingSummaryReport,
  ServerWsMessage,
  TranscriptItem,
} from "../src/types/meeting";
import { getFirebaseAuthApiKey, verifyFirebaseBearerToken } from "./meetingsStore";

interface CaptureSessionState {
  sessionId: string;
  ownerId?: string;
  title: string;
  source: CaptureSource;
  transcript: TranscriptItem[];
  speakers: string[];
  speakerAliases: Map<string, string>;
  processedSeqs: Set<number>;
  lastSeq: number;
  inFlightChunks: number;
  queue: Promise<void>;
  intelligence: LiveIntelligence;
  lastIntelligenceAt: number;
  utterancesSinceIntelligence: number;
  intelligenceRunning: boolean;
  stopped: boolean;
}

const sessions = new Map<string, CaptureSessionState>();
const STT_CHUNK_TIMEOUT_MS = 15000;

function createEmptyIntelligence(): LiveIntelligence {
  return {
    keyPoints: [],
    topics: [],
    decisions: [],
    unresolvedQuestions: [],
    emergingActionItems: [],
    updatedAt: "",
  };
}

export function getServerGenAIClient(): GoogleGenAI {
  const apiKey = (process.env.API_KEY || process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    const err = new Error(
      "Gemini API key is not configured. Please add GEMINI_API_KEY in Settings > Secrets."
    ) as Error & { status?: number; code?: string };
    err.status = 503;
    err.code = "MISSING_API_KEY";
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

export function extractGeminiErrorMessage(err: any): {
  message: string;
  code: string;
  status: number;
} {
  const raw = String(err?.message || "").trim();
  const status = Number(err?.status || err?.code || 500) || 500;
  let message = raw || "Audio processing failed.";
  try {
    const parsed = JSON.parse(raw);
    const inner = parsed?.error?.message || parsed?.message;
    if (typeof inner === "string" && inner.trim()) {
      message = inner.trim();
    }
  } catch {
    // non-JSON error message
  }
  const code =
    err?.code === "MISSING_API_KEY" || message.includes("GEMINI_API_KEY")
      ? "MISSING_API_KEY"
      : status === 401 || status === 403
      ? "AUTH_ERROR"
      : err?.code === "STT_TIMEOUT"
      ? "STT_TIMEOUT"
      : "GEMINI_ERROR";
  return { message, code, status };
}

function sendWs(ws: WebSocket, payload: ServerWsMessage) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function isSilenceMarker(text: string): boolean {
  const norm = text.trim().toLowerCase();
  if (!norm) return true;
  return [
    "[silence]",
    "(silence)",
    "silence",
    "no speech",
    "[no speech]",
    "[inaudible]",
    "(inaudible)",
    "[music]",
    "[noise]",
    "[background noise]",
    "none",
  ].includes(norm);
}

function parseJsonObject(raw: string): any {
  const trimmed = (raw || "").trim();
  if (!trimmed) return {};
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      const cleaned = trimmed.replace(/```json/gi, "").replace(/```/g, "").trim();
      return JSON.parse(cleaned);
    } catch {
      return {
        summary: trimmed || "Summary generated from transcript.",
        keyTopics: [],
        keyPoints: [],
        decisions: [],
        unresolvedQuestions: [],
        actionItems: [],
        uncertainties: [],
        sentiment: "Productive",
      };
    }
  }
}

function parseDiarizedLines(
  rawText: string
): Array<{ speaker: string; text: string }> {
  const utterances: Array<{ speaker: string; text: string }> = [];
  const trimmed = (rawText || "").trim();
  if (!trimmed || isSilenceMarker(trimmed)) return utterances;

  // Accept accidental JSON wrapper gracefully
  if (trimmed.startsWith("{")) {
    try {
      const parsed = parseJsonObject(trimmed);
      if (Array.isArray(parsed?.utterances)) {
        for (const u of parsed.utterances) {
          const t = String(u?.text || "").trim();
          if (t && !isSilenceMarker(t)) {
            utterances.push({
              speaker: String(u?.speaker || "Speaker 1").trim() || "Speaker 1",
              text: t,
            });
          }
        }
        return utterances;
      }
    } catch {
      // fall through to line parser
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const match = line.match(/^(Speaker\s+\d+|[A-Za-z][A-Za-z0-9 .'-]{1,28}):\s+(.+)$/);
    if (match) {
      const spk = match[1].trim();
      const txt = match[2].trim();
      if (txt && !isSilenceMarker(txt)) {
        utterances.push({ speaker: spk, text: txt });
      }
    } else if (!isSilenceMarker(line)) {
      utterances.push({ speaker: "Speaker 1", text: line });
    }
  }
  return utterances;
}

async function transcribeAudioChunkStreaming(
  session: CaptureSessionState,
  ws: WebSocket,
  audioBase64: string,
  mimeType: string,
  timestamp: string,
  seq: number
): Promise<TranscriptItem[]> {
  const ai = getServerGenAIClient();

  const knownSpeakers =
    session.speakers.length > 0 ? session.speakers.join(", ") : "Speaker 1, Speaker 2";
  const recentLines = session.transcript
    .filter((t) => !t.isSystemNote)
    .slice(-5)
    .map((t) => `${t.speaker}: ${t.text}`)
    .join("\n");

  const prompt = `Transcribe ONLY clear spoken words from this audio segment verbatim.
Rules:
1. Do NOT invent, guess, or hallucinate speech. If the audio contains only silence, breathing, clicks, music, or unintelligible noise, output [SILENCE] and nothing else.
2. Output plain lines only, one speaker turn per line using the exact format:
Speaker 1: spoken words
3. Known speaker labels in this session: ${knownSpeakers}. Reuse matching labels consistently or introduce the next label ("Speaker 1", "Speaker 2", "Speaker 3", ...) for a distinct voice.
${recentLines ? `Recent conversation context:\n${recentLines}\n` : ""}`;

  const runStream = async (): Promise<string> => {
    const streamResult = await ai.models.generateContentStream({
      model: "gemini-3.5-transcribe",
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: mimeType || "audio/wav",
              data: audioBase64,
            },
          },
          { text: prompt },
        ],
      },
    });

    let accumulated = "";
    let lastInterimSent = "";
    for await (const chunk of streamResult) {
      if (session.stopped) break;
      const piece = chunk.text || "";
      if (!piece) continue;
      accumulated += piece;

      const parsedSoFar = parseDiarizedLines(accumulated);
      if (parsedSoFar.length > 0) {
        const latest = parsedSoFar[parsedSoFar.length - 1];
        const resolvedSpeaker =
          session.speakerAliases.get(latest.speaker) || latest.speaker;
        const previewKey = `${resolvedSpeaker}:${latest.text}`;
        if (previewKey !== lastInterimSent && latest.text.length >= 2) {
          lastInterimSent = previewKey;
          sendWs(ws, {
            type: "transcript:interim",
            seq,
            speaker: resolvedSpeaker,
            text: latest.text,
            timestamp,
          });
        }
      }
    }
    return accumulated.trim();
  };

  const timeoutPromise = new Promise<never>((_, reject) => {
    setTimeout(() => {
      const err = new Error(
        "Audio transcription timed out for a segment; continuing live capture."
      ) as Error & { code?: string; status?: number };
      err.code = "STT_TIMEOUT";
      err.status = 504;
      reject(err);
    }, STT_CHUNK_TIMEOUT_MS);
  });

  const rawText = await Promise.race([runStream(), timeoutPromise]);
  if (!rawText || isSilenceMarker(rawText)) {
    return [];
  }

  const rawUtterances = parseDiarizedLines(rawText);
  const results: TranscriptItem[] = [];

  for (let i = 0; i < rawUtterances.length; i++) {
    const u = rawUtterances[i];
    const cleanText = u.text.trim();
    if (!cleanText || isSilenceMarker(cleanText)) continue;

    const baseSpeaker = u.speaker || "Speaker 1";
    const resolvedSpeaker = session.speakerAliases.get(baseSpeaker) || baseSpeaker;

    if (!session.speakers.includes(resolvedSpeaker)) {
      session.speakers.push(resolvedSpeaker);
    }

    results.push({
      id: `utt-${seq}-${i}-${Date.now()}`,
      speaker: resolvedSpeaker,
      text: cleanText,
      timestamp,
      chunkSeq: seq,
      isFinal: true,
      highlighted: false,
    });
  }

  return results;
}

async function generateLiveIntelligence(
  session: CaptureSessionState
): Promise<LiveIntelligence> {
  const spokenLines = session.transcript.filter((t) => !t.isSystemNote);
  if (spokenLines.length === 0) {
    return session.intelligence;
  }

  const ai = getServerGenAIClient();
  const transcriptText = spokenLines
    .slice(-45)
    .map((t) => `[${t.timestamp}] ${t.speaker}: ${t.text}`)
    .join("\n");

  const prompt = `Analyze this live meeting transcript excerpt and extract real-time structured intelligence.

Meeting Title: ${session.title}
Detected Speakers: ${session.speakers.join(", ") || "Speaker 1"}

Transcript:
${transcriptText}

Strict Grounding Rules:
- Extract ONLY information explicitly supported by the transcript above.
- Do NOT invent decisions, task owners, or deadlines.
- Only include a decision if speakers clearly agreed or decided on it.
- For emergingActionItems: if no owner is clearly stated, set assignee to "Unassigned (uncertain)" and uncertain=true. If no deadline is stated, set deadline to "Not specified" and uncertain=true.`;

  const response = await ai.models.generateContent({
    model: "gemini-4-hydrogen",
    contents: prompt,
    config: {
      systemInstruction:
        "You are a precision real-time meeting intelligence engine. Never fabricate facts, owners, deadlines, or decisions not grounded in the transcript.",
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
          topics: { type: Type.ARRAY, items: { type: Type.STRING } },
          decisions: { type: Type.ARRAY, items: { type: Type.STRING } },
          unresolvedQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
          emergingActionItems: {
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
        },
        required: [
          "keyPoints",
          "topics",
          "decisions",
          "unresolvedQuestions",
          "emergingActionItems",
        ],
      },
    },
  });

  const parsed = parseJsonObject(response.text || "{}");
  return {
    keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints.slice(0, 8) : [],
    topics: Array.isArray(parsed.topics) ? parsed.topics.slice(0, 6) : [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions.slice(0, 8) : [],
    unresolvedQuestions: Array.isArray(parsed.unresolvedQuestions)
      ? parsed.unresolvedQuestions.slice(0, 8)
      : [],
    emergingActionItems: Array.isArray(parsed.emergingActionItems)
      ? parsed.emergingActionItems.slice(0, 8).map((a: any) => ({
          task: String(a?.task || "").trim(),
          assignee: String(a?.assignee || "Unassigned (uncertain)").trim(),
          deadline: String(a?.deadline || "Not specified").trim(),
          uncertain: Boolean(a?.uncertain),
        }))
      : [],
    updatedAt: new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
  };
}

export async function generateFinalMeetingReport(params: {
  title: string;
  transcript: TranscriptItem[];
  participants: string[];
}): Promise<MeetingSummaryReport> {
  const spoken = (params.transcript || []).filter(
    (t) => !t.isSystemNote && t.text?.trim()
  );
  if (spoken.length === 0) {
    return {
      summary: "No spoken audio was captured during this meeting session.",
      keyTopics: [],
      keyPoints: [],
      decisions: [],
      unresolvedQuestions: [],
      actionItems: [],
      uncertainties: [
        "No spoken transcript was recorded, so decisions, owners, and deadlines could not be extracted.",
      ],
      sentiment: "Informational",
    };
  }

  const ai = getServerGenAIClient();
  const transcriptText = spoken
    .map(
      (item) =>
        `[${item.timestamp}]${item.highlighted ? " [HIGHLIGHTED]" : ""} ${
          item.speaker
        }: ${item.text}`
    )
    .join("\n");

  const prompt = `You are Vinxa Live Meeting Intelligence Analyst. Analyze the finalized meeting transcript below and produce a strictly grounded meeting report.

Meeting Title: ${params.title || "Untitled Meeting"}
Speakers: ${
    params.participants.length > 0 ? params.participants.join(", ") : "Unknown Speakers"
  }

Transcript:
${transcriptText}

Strict Grounding Rules:
1. Summary: Concise 2-5 sentence executive summary grounded strictly in what was actually said.
2. Key Topics & Key Points: Only topics and discussion points directly evidenced in the transcript (prioritize [HIGHLIGHTED] moments when relevant).
3. Key Decisions: ONLY include decisions clearly agreed upon or confirmed in the transcript. If none were explicitly decided, return an empty array [].
4. Unresolved Questions: Open questions or unresolved points raised during the discussion.
5. Action Items: Only tasks mentioned or committed to in the transcript.
   - assignee: Name the responsible person ONLY if clearly supported by the transcript; otherwise set "Unassigned (not specified)" and mark uncertain=true.
   - deadline: State the mentioned deadline ONLY if explicitly stated in the transcript; otherwise set "Not specified" and mark uncertain=true.
6. Uncertainties: Explicitly note any unclear task ownership, unmentioned deadlines, tentative proposals, or ambiguous details so readers know what needs confirmation.
7. Sentiment: One word such as Productive, Strategic, Technical, Collaborative, Exploratory, or Urgent.`;

  const response = await ai.models.generateContent({
    model: "gemini-4-hydrogen",
    contents: prompt,
    config: {
      systemInstruction:
        "You are an expert meeting analyst. Never invent decisions, task owners, or deadlines that are not supported by the transcript. Mark uncertain information explicitly.",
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
    },
  });

  const parsed = parseJsonObject(response.text || "{}");
  return {
    summary: String(parsed.summary || "").trim() || "Summary unavailable.",
    keyTopics: Array.isArray(parsed.keyTopics) ? parsed.keyTopics : [],
    keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
    unresolvedQuestions: Array.isArray(parsed.unresolvedQuestions)
      ? parsed.unresolvedQuestions
      : [],
    actionItems: Array.isArray(parsed.actionItems)
      ? parsed.actionItems.map((a: any) => ({
          task: String(a?.task || "").trim(),
          assignee: String(a?.assignee || "Unassigned (not specified)").trim(),
          deadline: String(a?.deadline || "Not specified").trim(),
          uncertain: Boolean(a?.uncertain),
        }))
      : [],
    uncertainties: Array.isArray(parsed.uncertainties) ? parsed.uncertainties : [],
    sentiment: String(parsed.sentiment || "Productive").trim(),
  };
}

function getOrCreateSession(
  sessionId: string,
  title: string,
  source: CaptureSource
): CaptureSessionState {
  let existing = sessions.get(sessionId);
  if (!existing) {
    existing = {
      sessionId,
      title: title || "Untitled Meeting",
      source,
      transcript: [],
      speakers: [],
      speakerAliases: new Map(),
      processedSeqs: new Set(),
      lastSeq: 0,
      inFlightChunks: 0,
      queue: Promise.resolve(),
      intelligence: createEmptyIntelligence(),
      lastIntelligenceAt: 0,
      utterancesSinceIntelligence: 0,
      intelligenceRunning: false,
      stopped: false,
    };
    sessions.set(sessionId, existing);
  }
  return existing;
}

function maybeTriggerIntelligence(session: CaptureSessionState, ws: WebSocket) {
  const now = Date.now();
  if (
    session.intelligenceRunning ||
    session.stopped ||
    session.utterancesSinceIntelligence === 0
  ) {
    return;
  }
  const timeSinceLast = now - session.lastIntelligenceAt;
  if (session.utterancesSinceIntelligence < 2 && timeSinceLast < 8000) {
    return;
  }

  session.intelligenceRunning = true;
  session.utterancesSinceIntelligence = 0;
  session.lastIntelligenceAt = now;

  generateLiveIntelligence(session)
    .then((nextIntel) => {
      session.intelligence = nextIntel;
      sendWs(ws, { type: "intelligence:update", intelligence: nextIntel });
    })
    .catch((err) => {
      const info = extractGeminiErrorMessage(err);
      if (info.code === "MISSING_API_KEY" || info.code === "AUTH_ERROR") {
        sendWs(ws, {
          type: "error",
          code: info.code,
          message: info.message,
          recoverable: false,
        });
      } else {
        console.warn("Live intelligence update skipped:", info.message);
      }
    })
    .finally(() => {
      session.intelligenceRunning = false;
    });
}

export function attachMeetingCaptureWebSocket(wss: WebSocketServer) {
  wss.on("connection", async (ws, req) => {
    let authenticatedUid: string | null = null;
    const authRequired = Boolean(getFirebaseAuthApiKey());

    try {
      const reqUrl = new URL(req.url || "/", "http://localhost");
      const queryToken = reqUrl.searchParams.get("token");
      if (queryToken) {
        const identity = await verifyFirebaseBearerToken(`Bearer ${queryToken}`);
        if (identity) {
          authenticatedUid = identity.uid;
        }
      }
    } catch {
      // Ignore malformed query string
    }

    const ensureAuthorizedForSession = async (
      authToken?: string,
      session?: CaptureSessionState
    ): Promise<boolean> => {
      if (!authenticatedUid && authToken) {
        const identity = await verifyFirebaseBearerToken(`Bearer ${authToken}`);
        if (identity) {
          authenticatedUid = identity.uid;
        }
      }
      if (authRequired && !authenticatedUid) {
        sendWs(ws, {
          type: "error",
          code: "AUTH_REQUIRED",
          message: "Authentication required for live capture.",
          recoverable: false,
        });
        return false;
      }
      if (session?.ownerId && authenticatedUid && session.ownerId !== authenticatedUid) {
        sendWs(ws, {
          type: "error",
          code: "FORBIDDEN",
          message: "You do not have permission to access this capture session.",
          recoverable: false,
        });
        return false;
      }
      return true;
    };

    ws.on("message", async (rawData) => {
      let msg: ClientWsMessage;
      try {
        msg = JSON.parse(rawData.toString()) as ClientWsMessage;
      } catch {
        sendWs(ws, {
          type: "error",
          code: "INVALID_MESSAGE",
          message: "Malformed WebSocket message.",
          recoverable: true,
        });
        return;
      }

      if (msg.type === "session:ping") {
        sendWs(ws, {
          type: "session:pong",
          ts: msg.ts || Date.now(),
        });
        return;
      }

      if (msg.type === "session:start") {
        const existing = sessions.get(msg.sessionId);
        if (!(await ensureAuthorizedForSession(msg.authToken, existing))) return;
        const session = getOrCreateSession(msg.sessionId, msg.title, msg.source);
        if (authenticatedUid && !session.ownerId) {
          session.ownerId = authenticatedUid;
        }
        session.title = msg.title || session.title;
        session.source = msg.source;
        session.stopped = false;
        const apiConfigured = Boolean(
          (process.env.API_KEY || process.env.GEMINI_API_KEY || "").trim()
        );
        sendWs(ws, {
          type: "session:started",
          sessionId: session.sessionId,
          apiConfigured,
        });
        if (!apiConfigured) {
          sendWs(ws, {
            type: "error",
            code: "MISSING_API_KEY",
            message:
              "Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable real-time audio transcription.",
            recoverable: false,
          });
        }
        return;
      }

      if (msg.type === "session:sync") {
        const existing = sessions.get(msg.sessionId);
        if (!(await ensureAuthorizedForSession(msg.authToken, existing))) return;
        const session = getOrCreateSession(msg.sessionId, msg.title, msg.source);
        if (authenticatedUid && !session.ownerId) {
          session.ownerId = authenticatedUid;
        }
        session.title = msg.title || session.title;
        if (
          session.transcript.length === 0 &&
          Array.isArray(msg.transcript) &&
          msg.transcript.length > 0
        ) {
          session.transcript = msg.transcript;
          session.speakers = Array.from(new Set(msg.speakers || []));
          session.lastSeq = Math.max(session.lastSeq, msg.lastSeq || 0);
        }
        sendWs(ws, {
          type: "session:synced",
          sessionId: session.sessionId,
          lastSeq: session.lastSeq,
          transcript: session.transcript,
          speakers: session.speakers,
          intelligence: session.intelligence,
        });
        return;
      }

      if (authRequired && !authenticatedUid) {
        sendWs(ws, {
          type: "error",
          code: "AUTH_REQUIRED",
          message: "Authentication required for live capture.",
          recoverable: false,
        });
        return;
      }

      if (msg.type === "session:title") {
        const session = sessions.get(msg.sessionId);
        if (session) {
          session.title = msg.title;
        }
        return;
      }

      if (msg.type === "utterance:highlight") {
        const session = sessions.get(msg.sessionId);
        if (!session) return;
        session.transcript = session.transcript.map((item) =>
          item.id === msg.itemId ? { ...item, highlighted: msg.highlighted } : item
        );
        return;
      }

      if (msg.type === "manual:utterance") {
        const session = sessions.get(msg.sessionId);
        if (!session) return;
        session.transcript.push({ ...msg.utterance, isFinal: true });
        if (
          !msg.utterance.isSystemNote &&
          !session.speakers.includes(msg.utterance.speaker)
        ) {
          session.speakers.push(msg.utterance.speaker);
        }
        session.utterancesSinceIntelligence += 1;
        maybeTriggerIntelligence(session, ws);
        return;
      }

      if (msg.type === "speaker:rename") {
        const session = sessions.get(msg.sessionId);
        if (!session) return;
        const cleanNew = msg.newName.trim();
        if (!cleanNew || cleanNew === msg.oldName) return;

        session.transcript = session.transcript.map((item) => {
          if (msg.scope === "all" ? item.speaker === msg.oldName : item.id === msg.itemId) {
            return { ...item, speaker: cleanNew };
          }
          return item;
        });

        if (msg.scope === "all") {
          session.speakerAliases.set(msg.oldName, cleanNew);
          session.speakers = Array.from(
            new Set(session.speakers.map((s) => (s === msg.oldName ? cleanNew : s)))
          );
        } else if (!session.speakers.includes(cleanNew)) {
          session.speakers.push(cleanNew);
        }

        sendWs(ws, {
          type: "speakers:updated",
          speakers: session.speakers,
          transcript: session.transcript,
        });
        return;
      }

      if (msg.type === "audio:chunk") {
        const session = sessions.get(msg.sessionId);
        if (!session || session.stopped) return;
        if (session.processedSeqs.has(msg.seq)) {
          return;
        }
        session.processedSeqs.add(msg.seq);
        session.lastSeq = Math.max(session.lastSeq, msg.seq);
        session.inFlightChunks += 1;

        sendWs(ws, {
          type: "processing:state",
          inFlightChunks: session.inFlightChunks,
          lastSeq: session.lastSeq,
        });

        session.queue = session.queue.then(async () => {
          try {
            const utterances = await transcribeAudioChunkStreaming(
              session,
              ws,
              msg.audioBase64,
              msg.mimeType,
              msg.timestamp,
              msg.seq
            );
            if (utterances.length > 0) {
              session.transcript.push(...utterances);
              session.utterancesSinceIntelligence += utterances.length;
              sendWs(ws, {
                type: "transcript:append",
                seq: msg.seq,
                utterances,
                speakers: [...session.speakers],
              });
              maybeTriggerIntelligence(session, ws);
            }
          } catch (err) {
            const info = extractGeminiErrorMessage(err);
            sendWs(ws, {
              type: "error",
              code: info.code,
              message: info.message,
              recoverable:
                info.code !== "MISSING_API_KEY" && info.code !== "AUTH_ERROR",
            });
          } finally {
            session.inFlightChunks = Math.max(0, session.inFlightChunks - 1);
            sendWs(ws, {
              type: "processing:state",
              inFlightChunks: session.inFlightChunks,
              lastSeq: session.lastSeq,
            });
          }
        });
        return;
      }

      if (msg.type === "session:stop") {
        const session = sessions.get(msg.sessionId);
        if (!session) {
          sendWs(ws, {
            type: "error",
            code: "SESSION_NOT_FOUND",
            message: "Capture session not found on server.",
            recoverable: false,
          });
          return;
        }
        session.stopped = true;
        await session.queue;

        let report: MeetingSummaryReport;
        if (!msg.autoSummarize) {
          report = {
            summary:
              session.transcript.filter((t) => !t.isSystemNote).length > 0
                ? "Auto-summarization was disabled for this session. Review the full transcript below."
                : "No spoken audio was captured during this meeting session.",
            keyTopics: session.intelligence.topics,
            keyPoints: session.intelligence.keyPoints,
            decisions: session.intelligence.decisions,
            unresolvedQuestions: session.intelligence.unresolvedQuestions,
            actionItems: session.intelligence.emergingActionItems,
            uncertainties: [],
            sentiment: "Informational",
          };
        } else {
          try {
            report = await generateFinalMeetingReport({
              title: session.title,
              transcript: session.transcript,
              participants: session.speakers,
            });
          } catch (err) {
            const info = extractGeminiErrorMessage(err);
            sendWs(ws, {
              type: "error",
              code: info.code,
              message: info.message,
              recoverable: false,
            });
            report = {
              summary: `AI summary could not be generated: ${info.message}`,
              keyTopics: session.intelligence.topics,
              keyPoints: session.intelligence.keyPoints,
              decisions: session.intelligence.decisions,
              unresolvedQuestions: session.intelligence.unresolvedQuestions,
              actionItems: session.intelligence.emergingActionItems,
              uncertainties: [info.message],
              sentiment: "Informational",
            };
          }
        }

        sendWs(ws, {
          type: "session:finalized",
          sessionId: session.sessionId,
          transcript: session.transcript,
          speakers: session.speakers,
          report,
        });

        setTimeout(() => {
          sessions.delete(session.sessionId);
        }, 60_000);
      }
    });
  });
}
