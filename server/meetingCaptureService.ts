import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import type { WebSocket, WebSocketServer } from "ws";
import type {
  AcousticFeatures,
  CaptureSource,
  ClientWsMessage,
  LiveIntelligence,
  MeetingSummaryReport,
  ServerWsMessage,
  TranscriptItem,
} from "../src/types/meeting";
import { sanitizeSummaryReport } from "../src/utils/taskUtils";
import { getFirebaseAuthApiKey, verifyFirebaseBearerToken } from "./meetingsStore";

export interface SpeakerVoiceProfile {
  label: string;
  pitchSamples: number[];
  centroidSamples: number[];
  turnCount: number;
}

interface CaptureSessionState {
  sessionId: string;
  ownerId?: string;
  title: string;
  source: CaptureSource;
  transcript: TranscriptItem[];
  speakers: string[];
  speakerAliases: Map<string, string>;
  voiceProfiles: Map<string, SpeakerVoiceProfile>;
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

export interface ParsedDiarizedUtterance {
  speaker: string;
  speakerId: string;
  text: string;
  uncertainSpeaker: boolean;
  speakerConfidence: "high" | "medium" | "low";
}

const sessions = new Map<string, CaptureSessionState>();
const httpDiarizationSessions = new Map<
  string,
  {
    speakers: string[];
    voiceProfiles: Map<string, SpeakerVoiceProfile>;
    speakerAliases: Map<string, string>;
    updatedAt: number;
  }
>();

const STT_CHUNK_TIMEOUT_MS = 18000;
const PRIMARY_TRANSCRIBE_MODEL = "gemini-3.5-transcribe";
const PRIMARY_REASONING_MODEL = "gemini-2.5-flash";
const FALLBACK_REASONING_MODEL = [
  "gemini-2.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
];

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
      : status === 429
      ? "RATE_LIMITED"
      : "GEMINI_ERROR";
  return { message, code, status };
}

function isRetryableStatus(err: any): boolean {
  const status = Number(err?.status || 0);
  const msg = String(err?.message || "").toLowerCase();
  return (
    status === 429 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    msg.includes("resource exhausted") ||
    msg.includes("temporarily unavailable") ||
    msg.includes("high demand") ||
    msg.includes("unavailable") ||
    msg.includes("fetch failed") ||
    msg.includes("econnreset") ||
    msg.includes("timed out")
  );
}

function isModelNotFoundError(err: any): boolean {
  const status = Number(err?.status || 0);
  const msg = String(err?.message || "").toLowerCase();
  return (
    status === 404 ||
    msg.includes("not found") ||
    msg.includes("not supported for generatecontent")
  );
}

async function withGeminiRetry<T>(
  fn: (modelName: string) => Promise<T>,
  primaryModel: string,
  fallbackModel?: string | string[],
  maxRetries = 2
): Promise<T> {
  const fallbacks = Array.isArray(fallbackModel)
    ? fallbackModel
    : fallbackModel
    ? [fallbackModel]
    : [];
  const models = Array.from(new Set([primaryModel, ...fallbacks].filter(Boolean)));
  let modelIdx = 0;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= maxRetries + models.length; attempt++) {
    const activeModel = models[modelIdx];
    try {
      return await fn(activeModel);
    } catch (err: any) {
      lastErr = err;
      if (modelIdx < models.length - 1 && (isModelNotFoundError(err) || isRetryableStatus(err))) {
        modelIdx += 1;
        continue;
      }
      if (attempt < maxRetries && isRetryableStatus(err)) {
        const delayMs = 350 * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function sendWs(ws: WebSocket, payload: ServerWsMessage) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function isSilenceMarker(text: string): boolean {
  const norm = text.trim().toLowerCase();
  if (!norm) return true;
  return [
    "[silence]",
    "(silence)",
    "silence",
    "no speech",
    "[no speech]",
    "(no speech)",
    "[inaudible]",
    "(inaudible)",
    "[music]",
    "[noise]",
    "[background noise]",
    "[blank_audio]",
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

function isUncertainSpeakerLabel(label: string): boolean {
  const lower = label.trim().toLowerCase();
  return (
    !lower ||
    lower === "unknown" ||
    lower === "unknown speaker" ||
    lower === "uncertain" ||
    lower === "uncertain speaker" ||
    lower.includes("uncertain") ||
    lower.includes("overlap") ||
    lower.includes("multiple speaker") ||
    lower.includes("speaker ?") ||
    lower === "?"
  );
}

function normalizeSpeakerId(rawLabel: string): {
  speakerId: string;
  uncertain: boolean;
  confidence: "high" | "medium" | "low";
} {
  const clean = rawLabel
    .replace(/^[\[\(]+|[\]\)]+$/g, "")
    .trim();

  if (isUncertainSpeakerLabel(clean)) {
    return {
      speakerId: "Uncertain Speaker",
      uncertain: true,
      confidence: "low",
    };
  }

  const numbered = clean.match(/^speaker[\s_-]*(\d+)$/i);
  if (numbered) {
    return {
      speakerId: `Speaker ${numbered[1]}`,
      uncertain: false,
      confidence: "high",
    };
  }

  return {
    speakerId: clean,
    uncertain: false,
    confidence: "medium",
  };
}

function resolveAlias(
  speakerId: string,
  speakerAliases?: Map<string, string> | Record<string, string>
): string {
  if (!speakerAliases) return speakerId;
  if (speakerAliases instanceof Map) {
    return speakerAliases.get(speakerId) || speakerId;
  }
  return speakerAliases[speakerId] || speakerId;
}

/**
 * Pure parser for diarized transcription outputs (supports JSON utterances or `Speaker N: text` lines).
 * Preserves speaker IDs, flags uncertain/overlapping attribution rather than silently assigning Speaker 1,
 * and filters out silence markers.
 */
export function parseDiarizedTranscriptionOutput(
  rawText: string,
  speakerAliases?: Map<string, string> | Record<string, string>
): ParsedDiarizedUtterance[] {
  const utterances: ParsedDiarizedUtterance[] = [];
  const trimmed = (rawText || "").trim();
  if (!trimmed || isSilenceMarker(trimmed)) return utterances;

  // Support structured JSON wrapper when model returns JSON
  if (trimmed.startsWith("{") || trimmed.startsWith("```json")) {
    try {
      const parsed = parseJsonObject(trimmed);
      if (Array.isArray(parsed?.utterances)) {
        for (const u of parsed.utterances) {
          const text = String(u?.text || "").trim();
          if (!text || isSilenceMarker(text)) continue;

          const rawSpeaker = String(u?.speaker || "").trim();
          const norm = normalizeSpeakerId(rawSpeaker || "Uncertain Speaker");
          const flaggedUncertain = Boolean(u?.uncertain) || norm.uncertain;
          const speakerId = flaggedUncertain && norm.uncertain
            ? "Uncertain Speaker"
            : norm.speakerId;
          const resolvedSpeaker = flaggedUncertain && norm.uncertain
            ? "Uncertain Speaker"
            : resolveAlias(speakerId, speakerAliases);

          utterances.push({
            speaker: resolvedSpeaker,
            speakerId,
            text,
            uncertainSpeaker: flaggedUncertain,
            speakerConfidence: flaggedUncertain
              ? "low"
              : (u?.confidence as "high" | "medium" | "low") || norm.confidence,
          });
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

  for (const rawLine of lines) {
    const line = rawLine.replace(/^\[\d{1,2}:\d{2}(?::\d{2})?\]\s*/, "").trim();
    if (!line || isSilenceMarker(line)) continue;

    // Match formats: "Speaker 1: text", "[Uncertain Speaker]: text", "Speaker ? (overlapping): text", "Ayush: text"
    const match = line.match(
      /^(\[?Uncertain(?:\s+Speaker)?\]?|\[?Overlapping(?:\s+Speech)?\]?|Speaker\s+\d+|Speaker\s+\?|[A-Za-z][A-Za-z0-9 .'-]{1,28}):\s+(.+)$/i
    );

    if (match) {
      const rawSpeaker = match[1].trim();
      const txt = match[2].trim();
      if (!txt || isSilenceMarker(txt)) continue;

      const norm = normalizeSpeakerId(rawSpeaker);
      const resolvedSpeaker = norm.uncertain
        ? "Uncertain Speaker"
        : resolveAlias(norm.speakerId, speakerAliases);

      utterances.push({
        speaker: resolvedSpeaker,
        speakerId: norm.speakerId,
        text: txt,
        uncertainSpeaker: norm.uncertain,
        speakerConfidence: norm.confidence,
      });
    } else {
      // No speaker prefix returned: mark speaker attribution as uncertain rather than guessing Speaker 1
      utterances.push({
        speaker: "Uncertain Speaker",
        speakerId: "Uncertain Speaker",
        text: line,
        uncertainSpeaker: true,
        speakerConfidence: "low",
      });
    }
  }

  return utterances;
}

function formatVoiceProfileSummary(
  profiles: Map<string, SpeakerVoiceProfile>,
  speakerAliases?: Map<string, string> | Record<string, string>
): string {
  if (profiles.size === 0) return "";
  const lines: string[] = [];
  for (const [id, profile] of profiles.entries()) {
    if (id === "Uncertain Speaker") continue;
    const display = resolveAlias(id, speakerAliases);
    const avgPitch =
      profile.pitchSamples.length > 0
        ? Math.round(
            profile.pitchSamples.reduce((a, b) => a + b, 0) /
              profile.pitchSamples.length
          )
        : undefined;
    const avgCentroid =
      profile.centroidSamples.length > 0
        ? Math.round(
            profile.centroidSamples.reduce((a, b) => a + b, 0) /
              profile.centroidSamples.length
          )
        : undefined;
    const cues: string[] = [`${profile.turnCount} turns`];
    if (avgPitch) cues.push(`~${avgPitch} Hz fundamental pitch`);
    if (avgCentroid) cues.push(`~${avgCentroid} Hz brightness`);
    lines.push(`- ${id}${display !== id ? ` (named "${display}")` : ""}: ${cues.join(", ")}`);
  }
  return lines.join("\n");
}

function updateVoiceProfiles(
  profiles: Map<string, SpeakerVoiceProfile>,
  utterances: ParsedDiarizedUtterance[],
  acousticFeatures?: AcousticFeatures
) {
  const uniqueSpeakers = new Set(
    utterances.filter((u) => !u.uncertainSpeaker).map((u) => u.speakerId)
  );
  const singleClearSpeaker = uniqueSpeakers.size === 1;

  for (const u of utterances) {
    if (u.uncertainSpeaker || u.speakerId === "Uncertain Speaker") continue;
    let profile = profiles.get(u.speakerId);
    if (!profile) {
      profile = {
        label: u.speakerId,
        pitchSamples: [],
        centroidSamples: [],
        turnCount: 0,
      };
      profiles.set(u.speakerId, profile);
    }
    profile.turnCount += 1;

    // Only attribute chunk-level acoustic averages to a profile if one clear speaker spoke in the chunk
    if (singleClearSpeaker && acousticFeatures) {
      if (
        typeof acousticFeatures.estimatedPitchHz === "number" &&
        acousticFeatures.estimatedPitchHz >= 70 &&
        acousticFeatures.estimatedPitchHz <= 350
      ) {
        profile.pitchSamples.push(acousticFeatures.estimatedPitchHz);
        if (profile.pitchSamples.length > 20) profile.pitchSamples.shift();
      }
      if (
        typeof acousticFeatures.spectralCentroidHz === "number" &&
        acousticFeatures.spectralCentroidHz > 0
      ) {
        profile.centroidSamples.push(acousticFeatures.spectralCentroidHz);
        if (profile.centroidSamples.length > 20) profile.centroidSamples.shift();
      }
    }
  }
}

function buildDiarizationPrompt(params: {
  knownSpeakers: string[];
  recentLines: string[];
  voiceProfileSummary: string;
  acousticFeatures?: AcousticFeatures;
}): string {
  const known =
    params.knownSpeakers.length > 0
      ? params.knownSpeakers.join(", ")
      : "None established yet (start with Speaker 1, Speaker 2, etc.)";

  const chunkAcousticHint = params.acousticFeatures
    ? [
        params.acousticFeatures.estimatedPitchHz
          ? `estimated pitch ~${Math.round(params.acousticFeatures.estimatedPitchHz)} Hz`
          : null,
        params.acousticFeatures.spectralCentroidHz
          ? `spectral brightness ~${Math.round(params.acousticFeatures.spectralCentroidHz)} Hz`
          : null,
        `duration ${Math.round(params.acousticFeatures.durationMs)} ms`,
      ]
        .filter(Boolean)
        .join(", ")
    : "";

  return `Transcribe ONLY clear spoken words from this audio segment verbatim and perform careful speaker diarization.

Rules:
1. Do NOT invent, guess, or hallucinate speech. If the audio contains only silence, breathing, clicks, music, or unintelligible noise, output [SILENCE] and nothing else.
2. Output plain lines only, one speaker turn per line using the exact format:
Speaker 1: spoken words
3. Keep speaker IDs ("Speaker 1", "Speaker 2", "Speaker 3", ...) consistent across turns and across audio chunks based on vocal timbre and pitch. Do NOT assign every voice to Speaker 1.
4. When a second distinct voice speaks, label them "Speaker 2" (and "Speaker 3", etc. for additional distinct voices). If two voices overlap or speaker identity is genuinely ambiguous/uncertain, use:
Uncertain Speaker: spoken words
5. Previously detected speakers: ${known}
${params.voiceProfileSummary ? `Speaker acoustic profiles from earlier in this meeting:\n${params.voiceProfileSummary}\n` : ""}${chunkAcousticHint ? `Current chunk acoustic cues: ${chunkAcousticHint}\n` : ""}${params.recentLines.length > 0 ? `Recent conversation context:\n${params.recentLines.slice(-6).join("\n")}\n` : ""}`;
}

function nextAutoId(prefix: string, seq: number, index: number): string {
  return `${prefix}-${seq}-${index}-${Date.now()}`;
}

export async function transcribeDiarizedHttpSegment(params: {
  audioBase64: string;
  mimeType: string;
  sessionId?: string;
  timestamp?: string;
  knownSpeakers?: string[];
  speakerAliases?: Record<string, string>;
  recentTranscript?: Array<{ speaker: string; text: string }>;
  acousticFeatures?: AcousticFeatures;
}): Promise<{
  utterances: TranscriptItem[];
  speakers: string[];
  text: string;
}> {
  const ai = getServerGenAIClient();
  const timestamp =
    params.timestamp ||
    new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

  const sessionKey = params.sessionId || "default-http";
  let httpState = httpDiarizationSessions.get(sessionKey);
  if (!httpState) {
    httpState = {
      speakers: [...(params.knownSpeakers || [])],
      voiceProfiles: new Map(),
      speakerAliases: new Map(Object.entries(params.speakerAliases || {})),
      updatedAt: Date.now(),
    };
    httpDiarizationSessions.set(sessionKey, httpState);
    if (httpDiarizationSessions.size > 200) {
      const cutoff = Date.now() - 3600_000;
      for (const [k, v] of httpDiarizationSessions.entries()) {
        if (v.updatedAt < cutoff) httpDiarizationSessions.delete(k);
      }
    }
  } else {
    httpState.updatedAt = Date.now();
    if (params.speakerAliases) {
      for (const [k, v] of Object.entries(params.speakerAliases)) {
        httpState.speakerAliases.set(k, v);
      }
    }
    if (Array.isArray(params.knownSpeakers)) {
      for (const s of params.knownSpeakers) {
        if (s && s !== "Uncertain Speaker" && !httpState.speakers.includes(s)) {
          httpState.speakers.push(s);
        }
      }
    }
  }

  const knownIdList = Array.from(
    new Set([
      ...httpState.speakers,
      ...Array.from(httpState.voiceProfiles.keys()),
    ])
  ).filter((s) => s !== "Uncertain Speaker");

  const recentLines = (params.recentTranscript || [])
    .slice(-6)
    .map((t) => `${t.speaker}: ${t.text}`);

  const prompt = buildDiarizationPrompt({
    knownSpeakers: knownIdList,
    recentLines,
    voiceProfileSummary: formatVoiceProfileSummary(
      httpState.voiceProfiles,
      httpState.speakerAliases
    ),
    acousticFeatures: params.acousticFeatures,
  });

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

  const response = await Promise.race([
    withGeminiRetry(
      (model) =>
        ai.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: params.mimeType || "audio/wav",
                  data: params.audioBase64,
                },
              },
              { text: prompt },
            ],
          },
        }),
      PRIMARY_TRANSCRIBE_MODEL,
      PRIMARY_REASONING_MODEL
    ),
    timeoutPromise,
  ]);

  const rawText = (response.text || "").trim();
  if (!rawText || isSilenceMarker(rawText)) {
    return { utterances: [], speakers: [...httpState.speakers], text: "" };
  }

  const parsed = parseDiarizedTranscriptionOutput(rawText, httpState.speakerAliases);
  if (parsed.length === 0) {
    return { utterances: [], speakers: [...httpState.speakers], text: "" };
  }

  updateVoiceProfiles(httpState.voiceProfiles, parsed, params.acousticFeatures);

  const utterances: TranscriptItem[] = [];
  const seq = Date.now();
  for (let i = 0; i < parsed.length; i++) {
    const u = parsed[i];
    if (!u.uncertainSpeaker && !httpState.speakers.includes(u.speaker)) {
      httpState.speakers.push(u.speaker);
    }
    utterances.push({
      id: nextAutoId("utt-http", seq, i),
      speaker: u.speaker,
      speakerId: u.speakerId,
      text: u.text,
      timestamp,
      isFinal: true,
      highlighted: false,
      uncertainSpeaker: u.uncertainSpeaker,
      speakerConfidence: u.speakerConfidence,
    });
  }

  return {
    utterances,
    speakers: [...httpState.speakers],
    text: utterances.map((u) => u.text).join(" "),
  };
}

async function transcribeAudioChunkStreaming(
  session: CaptureSessionState,
  ws: WebSocket,
  audioBase64: string,
  mimeType: string,
  timestamp: string,
  seq: number,
  acousticFeatures?: AcousticFeatures
): Promise<TranscriptItem[]> {
  const ai = getServerGenAIClient();

  const knownIdList = Array.from(
    new Set([
      ...Array.from(session.voiceProfiles.keys()),
      ...session.speakers,
    ])
  ).filter((s) => s !== "Uncertain Speaker");

  const recentLines = session.transcript
    .filter((t) => !t.isSystemNote)
    .slice(-6)
    .map((t) => `${t.speaker}: ${t.text}`);

  const prompt = buildDiarizationPrompt({
    knownSpeakers: knownIdList,
    recentLines,
    voiceProfileSummary: formatVoiceProfileSummary(
      session.voiceProfiles,
      session.speakerAliases
    ),
    acousticFeatures,
  });

  const runStream = async (): Promise<string> => {
    const streamResult = await withGeminiRetry(
      (model) =>
        ai.models.generateContentStream({
          model,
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
        }),
      PRIMARY_TRANSCRIBE_MODEL,
      PRIMARY_REASONING_MODEL
    );

    let accumulated = "";
    let lastInterimSent = "";
    for await (const chunk of streamResult) {
      if (session.stopped) break;
      const piece = chunk.text || "";
      if (!piece) continue;
      accumulated += piece;

      const parsedSoFar = parseDiarizedTranscriptionOutput(
        accumulated,
        session.speakerAliases
      );
      if (parsedSoFar.length > 0) {
        const latest = parsedSoFar[parsedSoFar.length - 1];
        const previewKey = `${latest.speaker}:${latest.text}`;
        if (previewKey !== lastInterimSent && latest.text.length >= 2) {
          lastInterimSent = previewKey;
          sendWs(ws, {
            type: "transcript:interim",
            seq,
            speaker: latest.speaker,
            text: latest.text,
            timestamp,
            uncertainSpeaker: latest.uncertainSpeaker,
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

  const parsedUtterances = parseDiarizedTranscriptionOutput(
    rawText,
    session.speakerAliases
  );
  if (parsedUtterances.length === 0) {
    return [];
  }

  updateVoiceProfiles(session.voiceProfiles, parsedUtterances, acousticFeatures);

  const results: TranscriptItem[] = [];
  for (let i = 0; i < parsedUtterances.length; i++) {
    const u = parsedUtterances[i];
    if (!u.uncertainSpeaker && !session.speakers.includes(u.speaker)) {
      session.speakers.push(u.speaker);
    }

    results.push({
      id: nextAutoId("utt", seq, i),
      speaker: u.speaker,
      speakerId: u.speakerId,
      text: u.text,
      timestamp,
      chunkSeq: seq,
      isFinal: true,
      highlighted: false,
      uncertainSpeaker: u.uncertainSpeaker,
      speakerConfidence: u.speakerConfidence,
    });
  }

  return results;
}

function buildReasoningThinkingConfig(model: string) {
  if (model === "gemini-4-hydrogen") {
    return { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } };
  }
  if (model.startsWith("gemini-2.5-flash")) {
    return { thinkingConfig: { thinkingBudget: 0 } };
  }
  return {};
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

  const prompt = `Analyze this live meeting transcript excerpt (English, Hindi, or Hinglish) and extract real-time structured intelligence.

Meeting Title: ${session.title}
Detected Speakers: ${session.speakers.join(", ") || "Speaker 1"}

Transcript:
${transcriptText}

Strict Grounding Rules:
- Extract ONLY information explicitly supported by the transcript above. Return [] for any empty category.
- Do NOT invent decisions, task owners, or deadlines.
- Only include a decision if speakers clearly agreed or decided on it.
- Capture host/speaker task directives (e.g., "you have to do...", "please handle...", "make sure to...", "tume ye karna hai") in emergingActionItems with assignee, assignedBy, deadline, priority, sourceQuote, timestamp, and uncertain.`;

  const response = await withGeminiRetry(
    (model) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          ...buildReasoningThinkingConfig(model),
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
                    assignedBy: { type: Type.STRING },
                    deadline: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    sourceQuote: { type: Type.STRING },
                    timestamp: { type: Type.STRING },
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
      }),
    PRIMARY_REASONING_MODEL,
    FALLBACK_REASONING_MODEL,
    1
  );

  const parsed = parseJsonObject(response.text || "{}");
  const clean = sanitizeSummaryReport({
    summary: "live",
    keyTopics: parsed.topics,
    keyPoints: parsed.keyPoints,
    decisions: parsed.decisions,
    unresolvedQuestions: parsed.unresolvedQuestions,
    actionItems: parsed.emergingActionItems,
    uncertainties: [],
    sentiment: "Informational",
  });
  return {
    keyPoints: clean.keyPoints.slice(0, 8),
    topics: clean.keyTopics.slice(0, 6),
    decisions: clean.decisions.slice(0, 8),
    unresolvedQuestions: clean.unresolvedQuestions.slice(0, 8),
    emergingActionItems: clean.actionItems.slice(0, 8),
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
      uncertainties: [],
      sentiment: "Informational",
    };
  }

  const ai = getServerGenAIClient();
  const transcriptText = spoken
    .map(
      (item) =>
        `[${item.timestamp}]${item.highlighted ? " [HIGHLIGHTED]" : ""}${
          item.uncertainSpeaker ? " [UNCERTAIN SPEAKER]" : ""
        } ${item.speaker}: ${item.text}`
    )
    .join("\n");

  const prompt = `Analyze the finalized meeting transcript below (English, Hindi, or Hinglish) and produce a strictly grounded meeting report.

Meeting Title: ${params.title || "Untitled Meeting"}
Speakers: ${
    params.participants.length > 0 ? params.participants.join(", ") : "Unknown Speakers"
  }

Transcript:
${transcriptText}

Strict Rules (NEVER fabricate or add filler):
1. summary: 2-4 sentence executive summary grounded strictly in what was said.
2. keyTopics & keyPoints: Only topics and takeaways evidenced in the transcript (prioritize [HIGHLIGHTED] turns). Return [] if none.
3. decisions: ONLY decisions clearly agreed upon in the transcript. Return [] if none were explicitly decided.
4. unresolvedQuestions: Genuine open questions raised. Return [] if none.
5. actionItems: Carefully capture EVERY task, assignment, follow-up, or host/speaker directive in English, Hindi, or Hinglish (e.g., "you have to do this task", "you need to...", "please send...", "make sure to...", "I'll handle...", "tume ye karna hai", "aapko ye complete karna hai"). Return [] if no tasks were spoken.
   - task: Crisp actionable software task title.
   - assignee: Person/speaker responsible or addressed, or "Unassigned (not specified)" with uncertain=true.
   - assignedBy: Speaker who assigned or committed to this task.
   - deadline: Stated deadline/date/time, or "Not specified" with uncertain=true.
   - priority: "high" (urgent/today/ASAP/blocker), "low", or "medium".
   - sourceQuote: Exact short verbatim quote from transcript showing this task.
   - timestamp: Transcript timestamp where spoken.
   - uncertain: true if owner or deadline is ambiguous/omitted.
6. uncertainties: ONLY genuine ambiguities (unclear ownership, missing deadline on a task, or [UNCERTAIN SPEAKER] segments). Return [] if everything in the transcript is clear—NEVER output filler like "None" or "No uncertainties".
7. sentiment: One word (Productive, Strategic, Technical, Collaborative, Informational, Urgent).`;

  const timeoutPromise = new Promise<never>((_, reject) => {
    setTimeout(() => {
      const err = new Error(
        "AI summary request timed out; please retry."
      ) as Error & { status?: number };
      err.status = 504;
      reject(err);
    }, 18000);
  });

  const response = await Promise.race([
    withGeminiRetry(
      (model) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            ...buildReasoningThinkingConfig(model),
            systemInstruction:
              "You are a fast, expert meeting analyst. Extract tasks, host directives, and decisions strictly grounded in the transcript without inventing filler.",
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
                      assignedBy: { type: Type.STRING },
                      deadline: { type: Type.STRING },
                      priority: { type: Type.STRING },
                      sourceQuote: { type: Type.STRING },
                      timestamp: { type: Type.STRING },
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
        }),
      PRIMARY_REASONING_MODEL,
      FALLBACK_REASONING_MODEL,
      1
    ),
    timeoutPromise,
  ]);

  const parsed = parseJsonObject(response.text || "{}");
  return sanitizeSummaryReport(parsed);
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
      voiceProfiles: new Map(),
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
  wss.on("connection", (ws, req) => {
    let authenticatedUid: string | null = null;
    const authRequired = Boolean(getFirebaseAuthApiKey());

    const initialAuthPromise = (async () => {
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
    })();

    const ensureAuthorizedForSession = async (
      authToken?: string,
      session?: CaptureSessionState
    ): Promise<boolean> => {
      await initialAuthPromise;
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

    let messageQueue: Promise<void> = Promise.resolve();

    ws.on("message", (rawData) => {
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

      messageQueue = messageQueue.then(async () => {
        await initialAuthPromise;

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
        if (msg.speakerAliases) {
          for (const [k, v] of Object.entries(msg.speakerAliases)) {
            session.speakerAliases.set(k, v);
          }
        }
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
        if (msg.speakerAliases) {
          for (const [k, v] of Object.entries(msg.speakerAliases)) {
            session.speakerAliases.set(k, v);
          }
        }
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
          msg.utterance.speaker !== "Uncertain Speaker" &&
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
            return {
              ...item,
              speaker: cleanNew,
              uncertainSpeaker:
                cleanNew === "Uncertain Speaker" ? item.uncertainSpeaker : false,
            };
          }
          return item;
        });

        if (msg.scope === "all") {
          for (const [origKey, mappedVal] of session.speakerAliases.entries()) {
            if (mappedVal === msg.oldName) {
              session.speakerAliases.set(origKey, cleanNew);
            }
          }
          if (msg.oldName !== "Uncertain Speaker") {
            session.speakerAliases.set(msg.oldName, cleanNew);
          }
          session.speakers = Array.from(
            new Set(session.speakers.map((s) => (s === msg.oldName ? cleanNew : s)))
          ).filter((s) => s !== "Uncertain Speaker");
        } else if (
          cleanNew !== "Uncertain Speaker" &&
          !session.speakers.includes(cleanNew)
        ) {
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
              msg.seq,
              msg.acousticFeatures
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
        let reportError: string | undefined;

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
            reportError = info.message;
            sendWs(ws, {
              type: "error",
              code: info.code,
              message: info.message,
              recoverable: false,
            });
            report = {
              summary: `AI summary generation failed: ${info.message}`,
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
          ...(reportError ? { reportError } : {}),
        });

        setTimeout(() => {
          sessions.delete(session.sessionId);
        }, 60_000).unref();
      }
      }).catch((err) => {
        console.error("WS message handler error:", err);
      });
    });
  });
}
