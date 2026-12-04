import { GoogleGenAI, Type } from "@google/genai";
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
import { getFirebaseAuthApiKey, verifyFirebaseBearerToken } from "./meetingsStore";
import { resolveDeadlineIsoFromText } from "../src/utils/actionItemUtils";
import { applySpeakerRenameToLiveIntelligence } from "../src/utils/speakerUtils";
import {
  sanitizeDetectedParticipantName,
  SpeakerIdentityTracker,
} from "../src/utils/speakerIdentity";
import type {
  DetectedParticipant,
  SpeakerIdentificationSource,
  TabVisualParticipantSnapshot,
} from "../src/types/meeting";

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
  identityTracker: SpeakerIdentityTracker;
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
  identificationSource?: SpeakerIdentificationSource;
  channelSource?: "mic" | "tab" | "mixed";
  text: string;
  originalText: string;
  englishText?: string;
  detectedLanguage?: string;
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
    identityTracker: SpeakerIdentityTracker;
    updatedAt: number;
  }
>();

const STT_CHUNK_TIMEOUT_MS = 18000;
const REASONING_TIMEOUT_MS = 12000;
const STOP_QUEUE_FLUSH_TIMEOUT_MS = 3000;
const PRIMARY_TRANSCRIBE_MODEL = "gemini-3.5-transcribe";
const PRIMARY_REASONING_MODEL = "gemini-2.5-flash";
const FALLBACK_REASONING_MODEL = [
  "gemini-2.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
];

function buildThinkingConfig(model: string): Record<string, any> | undefined {
  if (model.startsWith("gemini-2.5-flash")) {
    return { thinkingBudget: 0 };
  }
  if (model === "gemini-4-hydrogen") {
    return { thinkingLevel: "LOW" };
  }
  return undefined;
}

function withReasoningTimeout<T>(promise: Promise<T>, ms = REASONING_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const err = new Error("AI reasoning request timed out.") as Error & { status?: number };
      err.status = 504;
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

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

function normalizeDetectedLanguage(rawLang?: string): string | undefined {
  const clean = String(rawLang || "")
    .replace(/^[\[\(]+|[\]\)]+$/g, "")
    .trim();
  if (!clean || clean.length > 40) return undefined;
  const lower = clean.toLowerCase();
  if (isUncertainSpeakerLabel(lower)) return undefined;
  if (lower === "en" || lower === "eng" || lower === "english") return "English";
  if (lower === "hi" || lower === "hin" || lower === "hindi") return "Hindi";
  if (lower === "es" || lower === "spa" || lower === "spanish") return "Spanish";
  if (lower === "fr" || lower === "fra" || lower === "french") return "French";
  if (lower === "de" || lower === "deu" || lower === "german") return "German";
  if (lower === "ja" || lower === "jpn" || lower === "japanese") return "Japanese";
  if (lower === "ko" || lower === "kor" || lower === "korean") return "Korean";
  if (lower === "zh" || lower === "zh-cn" || lower === "zh-tw" || lower === "chinese" || lower === "mandarin") {
    return lower === "mandarin" ? "Mandarin" : "Chinese";
  }
  if (lower === "ar" || lower === "ara" || lower === "arabic") return "Arabic";
  if (lower === "pt" || lower === "por" || lower === "portuguese") return "Portuguese";
  if (lower === "ru" || lower === "rus" || lower === "russian") return "Russian";
  if (lower === "ta" || lower === "tam" || lower === "tamil") return "Tamil";
  if (lower === "te" || lower === "tel" || lower === "telugu") return "Telugu";
  if (lower === "bn" || lower === "ben" || lower === "bengali") return "Bengali";
  if (lower === "mr" || lower === "mar" || lower === "marathi") return "Marathi";
  if (lower === "ur" || lower === "urd" || lower === "urdu") return "Urdu";
  if (lower === "it" || lower === "ita" || lower === "italian") return "Italian";
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function splitOriginalAndEnglishTranslation(
  payload: string,
  detectedLanguage?: string
): {
  originalText: string;
  englishText?: string;
} {
  let cleanPayload = String(payload || "").trim();
  if (!cleanPayload) {
    return { originalText: "" };
  }

  // Strip trailing incomplete delimiter fragments while streaming (e.g. " ||", " || E", " || EN:")
  cleanPayload = cleanPayload
    .replace(/\s*\|\|?\s*(?:E(?:N|ng(?:l(?:i(?:s(?:h)?)?)?)?)?)?\s*:?\s*$/i, (m) => {
      // Only strip if there's nothing meaningful after EN:
      return m.includes("EN:") && cleanPayload.split(/EN:\s*/i)[1]?.trim() ? m : "";
    })
    .trim();

  const sepMatch = cleanPayload.match(/^([\s\S]*?)\s*\|\|?\s*(?:EN|English)\s*:\s*([\s\S]*)$/i);
  if (sepMatch) {
    const orig = sepMatch[1].trim();
    const eng = sepMatch[2].trim();
    const effectiveOrig = orig || eng;
    if (!effectiveOrig) {
      return { originalText: "" };
    }
    return {
      originalText: effectiveOrig,
      englishText:
        eng || (detectedLanguage === "English" ? effectiveOrig : undefined),
    };
  }

  if (detectedLanguage === "English") {
    return {
      originalText: cleanPayload,
      englishText: cleanPayload,
    };
  }

  return {
    originalText: cleanPayload,
  };
}

function formatTranscriptEntryForAi(item: {
  speaker: string;
  text: string;
  originalText?: string;
  englishText?: string;
  detectedLanguage?: string;
  timestamp: string;
  highlighted?: boolean;
  uncertainSpeaker?: boolean;
}): string {
  const orig = (item.originalText || item.text || "").trim();
  const eng = (item.englishText || "").trim();
  const langTag = item.detectedLanguage ? ` [${item.detectedLanguage}]` : "";
  const hasTranslation = Boolean(eng && orig && eng.toLowerCase() !== orig.toLowerCase());
  const content = hasTranslation ? `${orig} (English translation: ${eng})` : orig;
  return `[${item.timestamp}]${item.highlighted ? " [HIGHLIGHTED]" : ""}${
    item.uncertainSpeaker ? " [UNCERTAIN SPEAKER]" : ""
  } ${item.speaker}${langTag}: ${content}`;
}

/**
 * Pure parser for diarized transcription outputs (supports JSON utterances or `Speaker N [Language]: original || EN: english` lines).
 * Preserves speaker IDs, flags uncertain/overlapping attribution rather than silently assigning Speaker 1,
 * extracts detected language + simultaneous English translation, and filters out silence markers.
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
          const detectedLanguage = normalizeDetectedLanguage(
            u?.language || u?.detectedLanguage
          );
          const rawOrig = String(u?.originalText || u?.text || "").trim();
          const rawEng = String(u?.englishText || u?.translation || "").trim();
          const split = rawEng
            ? { originalText: rawOrig || rawEng, englishText: rawEng }
            : splitOriginalAndEnglishTranslation(rawOrig, detectedLanguage);
          const text = split.originalText;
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
            originalText: text,
            ...(split.englishText ? { englishText: split.englishText } : {}),
            ...(detectedLanguage ? { detectedLanguage } : {}),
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

    // Match formats:
    // "Speaker 1 [Hindi]: हम कल मिलेंगे || EN: We will meet tomorrow"
    // "Speaker 1: We should launch the project next week."
    // "[Uncertain Speaker] [Spanish]: Hola || EN: Hello"
    // "Speaker ? (overlapping): text"
    const match = line.match(
      /^(\[?Uncertain(?:\s+Speaker)?\]?|\[?Overlapping(?:\s+Speech)?\]?|Speaker\s+\d+|Speaker\s+\?|[A-Za-z][A-Za-z0-9 .'-]{1,28})(?:\s*[\[(]([^\]\)]{2,40})[\])])?:\s+(.+)$/i
    );

    if (match) {
      const rawSpeaker = match[1].trim();
      const rawTag = match[2]?.trim();
      const payload = match[3].trim();
      if (!payload || isSilenceMarker(payload)) continue;

      const norm = normalizeSpeakerId(rawSpeaker);
      const tagLooksUncertain = Boolean(rawTag && isUncertainSpeakerLabel(rawTag));
      const uncertain = norm.uncertain || tagLooksUncertain;
      const speakerId = uncertain ? "Uncertain Speaker" : norm.speakerId;
      const resolvedSpeaker = uncertain
        ? "Uncertain Speaker"
        : resolveAlias(speakerId, speakerAliases);
      const detectedLanguage = tagLooksUncertain
        ? undefined
        : normalizeDetectedLanguage(rawTag);

      const { originalText, englishText } = splitOriginalAndEnglishTranslation(
        payload,
        detectedLanguage
      );
      if (!originalText || isSilenceMarker(originalText)) continue;

      utterances.push({
        speaker: resolvedSpeaker,
        speakerId,
        text: originalText,
        originalText,
        ...(englishText ? { englishText } : {}),
        ...(detectedLanguage ? { detectedLanguage } : {}),
        uncertainSpeaker: uncertain,
        speakerConfidence: uncertain ? "low" : norm.confidence,
      });
    } else {
      const { originalText, englishText } = splitOriginalAndEnglishTranslation(line);
      if (!originalText || isSilenceMarker(originalText)) continue;
      // No speaker prefix returned: mark speaker attribution as uncertain rather than guessing Speaker 1
      utterances.push({
        speaker: "Uncertain Speaker",
        speakerId: "Uncertain Speaker",
        text: originalText,
        originalText,
        ...(englishText ? { englishText } : {}),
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
  utterances: Array<{ speaker: string; speakerId: string; uncertainSpeaker: boolean }>,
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
  localSpeakerName?: string;
  participantRoster?: string[];
  activeVisualSpeaker?: string;
}): string {
  const mergedKnown = Array.from(
    new Set([
      ...(params.participantRoster || []),
      ...params.knownSpeakers,
      ...(params.localSpeakerName ? [params.localSpeakerName] : []),
    ])
  ).filter((s) => s && s !== "Uncertain Speaker");

  const known =
    mergedKnown.length > 0
      ? mergedKnown.join(", ")
      : "None established yet (start with Speaker 1, Speaker 2, etc.)";

  const channelLine =
    params.acousticFeatures?.channelSource === "mic"
      ? params.localSpeakerName
        ? `Audio source channel: LOCAL MICROPHONE (this is the host/local user "${params.localSpeakerName}" speaking directly into their mic).`
        : "Audio source channel: LOCAL MICROPHONE (local participant)."
      : params.acousticFeatures?.channelSource === "tab"
      ? `Audio source channel: REMOTE BROWSER TAB (remote call participants speaking on Google Meet/Zoom${
          params.activeVisualSpeaker
            ? `; active speaker currently highlighted on screen: "${params.activeVisualSpeaker}"`
            : ""
        }).`
      : params.acousticFeatures?.channelSource === "mixed"
      ? "Audio source channel: MIXED (both local mic and remote browser tab had activity)."
      : "";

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

  const hasNamedContext =
    Boolean(params.localSpeakerName) ||
    Boolean(params.activeVisualSpeaker) ||
    Boolean(params.participantRoster && params.participantRoster.length > 0);

  return `Transcribe ONLY clear spoken words from this audio segment verbatim in ANY spoken language, perform careful speaker diarization, and simultaneously provide an accurate English translation.

Rules:
1. Do NOT invent, guess, or hallucinate speech. If the audio contains only silence, breathing, clicks, music, or unintelligible noise, output [SILENCE] and nothing else.
2. Multilingual All-Language Support: Automatically detect EVERY spoken language in the audio (English, Hindi, Spanish, French, German, Arabic, Japanese, Mandarin, Portuguese, Tamil, Telugu, Bengali, Marathi, Urdu, Korean, Russian, Italian, or code-switched/mixed speech). Always transcribe non-English speech verbatim in its original language and native script (e.g. Devanagari for Hindi, Arabic script, Kanji/Kana, etc.) — never skip or only translate without preserving the original language.
3. Simultaneous English Translation Format: Output plain lines only, one speaker turn per line using this exact format:
   - For non-English or mixed-language speech:
     Speaker Label [Language]: <verbatim original words> || EN: <accurate English translation>
   - For English speech:
     Speaker Label [English]: <verbatim spoken words>
4. ${
    hasNamedContext
      ? `ALWAYS USE REAL PARTICIPANT NAMES when identifiable from the active channel, on-screen highlighted speaker, vocal signature, or spoken self-introduction/address (e.g., "${
          params.activeVisualSpeaker || params.localSpeakerName || mergedKnown[0]
        }"). Only fall back to "Speaker 1", "Speaker 2", "Speaker 3", ... when a voice cannot yet be matched to a known participant name, keeping those IDs consistent across turns by vocal timbre and pitch.`
      : `Keep speaker IDs ("Speaker 1", "Speaker 2", "Speaker 3", ...) consistent across turns and across audio chunks based on vocal timbre and pitch. Do NOT assign every voice to Speaker 1. If a speaker clearly introduces themselves by name (or matches an established name), use their real name.`
  }
5. When a second distinct voice speaks, assign their real name (if known/matching) or "Speaker 2" (and "Speaker 3", etc.). If two voices overlap or speaker identity is genuinely ambiguous/uncertain, use:
   Uncertain Speaker [Language]: <verbatim words> || EN: <English translation if non-English>
6. Known participants / speaker roster: ${known}
${channelLine ? `${channelLine}\n` : ""}${
    params.voiceProfileSummary
      ? `Speaker acoustic voiceprints from earlier in this meeting:\n${params.voiceProfileSummary}\n`
      : ""
  }${chunkAcousticHint ? `Current chunk acoustic cues: ${chunkAcousticHint}\n` : ""}${
    params.recentLines.length > 0
      ? `Recent conversation context:\n${params.recentLines.slice(-6).join("\n")}\n`
      : ""
  }`;
}

function nextAutoId(prefix: string, seq: number, index: number): string {
  return `${prefix}-${seq}-${index}-${Date.now()}`;
}

export async function identifyTabParticipantsFromImage(params: {
  imageBase64: string;
  mimeType?: string;
}): Promise<TabVisualParticipantSnapshot> {
  const ai = getServerGenAIClient();
  const prompt = `Inspect this screenshot from a shared browser tab (Google Meet, Zoom, Microsoft Teams, or similar video call).
Extract ONLY what is visibly shown in the UI:
1. platform: "Google Meet", "Zoom", "Microsoft Teams", or "Other".
2. participantCount: total number of call participants visible (check participant count badge like "3" / "Participants (4)" or count visible people tiles). Return 0 if unknown.
3. participants: list of clean human participant names shown on video tiles or the participants list. Strip tags like "(You)", "(Host)", "(Presenting)", "(Muted)" and exclude UI buttons/labels ("Mute", "Leave call", "You", "Presentation").
4. activeSpeaker: the exact participant name who currently has the active-speaker highlight ring, blue/green/glowing border, speaking waveform bars, or enlarged active speaker focus. Return "" if none is clearly active.
5. selfName: if your own local tile has "(You)" alongside a real name, return that real name; otherwise "".`;

  const response = await withGeminiRetry(
    (model) => {
      const thinkingConfig = buildThinkingConfig(model);
      return withReasoningTimeout(
        ai.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: params.mimeType || "image/jpeg",
                  data: params.imageBase64,
                },
              },
              { text: prompt },
            ],
          },
          config: {
            systemInstruction:
              "You extract participant names and active speaker indicators accurately from video meeting UI screenshots. Never hallucinate names not visible in the image.",
            maxOutputTokens: 512,
            ...(thinkingConfig ? { thinkingConfig } : {}),
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                platform: { type: Type.STRING },
                participantCount: { type: Type.NUMBER },
                participants: { type: Type.ARRAY, items: { type: Type.STRING } },
                activeSpeaker: { type: Type.STRING },
                selfName: { type: Type.STRING },
              },
              required: [
                "platform",
                "participantCount",
                "participants",
                "activeSpeaker",
                "selfName",
              ],
            },
          },
        }),
        9000
      );
    },
    PRIMARY_REASONING_MODEL,
    FALLBACK_REASONING_MODEL,
    1
  );

  const parsed = parseJsonObject(response.text || "{}");
  const rawPlatform = String(parsed.platform || "").trim();
  const platform: TabVisualParticipantSnapshot["platform"] =
    rawPlatform === "Google Meet" ||
    rawPlatform === "Zoom" ||
    rawPlatform === "Microsoft Teams"
      ? rawPlatform
      : "Other";

  const participants: string[] = Array.isArray(parsed.participants)
    ? Array.from<string>(
        new Set<string>(
          parsed.participants
            .map((p: any) => sanitizeDetectedParticipantName(String(p || "")))
            .filter((name: string) => Boolean(name))
        )
      )
    : [];

  const activeSpeaker = sanitizeDetectedParticipantName(
    String(parsed.activeSpeaker || "")
  );
  const selfName = sanitizeDetectedParticipantName(String(parsed.selfName || ""));
  const participantCount = Math.max(
    participants.length,
    Math.max(0, Math.round(Number(parsed.participantCount) || 0))
  );

  return {
    platform,
    participantCount,
    participants,
    activeSpeaker,
    selfName,
    capturedAt: Date.now(),
  };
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
  localSpeakerName?: string;
  participantRoster?: string[];
  activeVisualSpeaker?: string;
}): Promise<{
  utterances: TranscriptItem[];
  speakers: string[];
  text: string;
  roster?: DetectedParticipant[];
  retroactiveRenames?: Array<{ oldName: string; newName: string }>;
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
    const tracker = new SpeakerIdentityTracker({
      localSpeakerName: params.localSpeakerName,
      initialAliases: params.speakerAliases,
      initialSpeakers: params.knownSpeakers,
    });
    httpState = {
      speakers: [...(params.knownSpeakers || [])],
      voiceProfiles: new Map(),
      speakerAliases: new Map(Object.entries(params.speakerAliases || {})),
      identityTracker: tracker,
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
    if (params.localSpeakerName) {
      httpState.identityTracker.setLocalSpeakerName(params.localSpeakerName);
    }
    if (params.speakerAliases) {
      for (const [k, v] of Object.entries(params.speakerAliases)) {
        httpState.speakerAliases.set(k, v);
      }
      httpState.identityTracker.mergeAliases(params.speakerAliases);
    }
    if (Array.isArray(params.knownSpeakers)) {
      for (const s of params.knownSpeakers) {
        if (s && s !== "Uncertain Speaker" && !httpState.speakers.includes(s)) {
          httpState.speakers.push(s);
        }
      }
    }
  }

  if (
    (params.participantRoster && params.participantRoster.length > 0) ||
    params.activeVisualSpeaker
  ) {
    httpState.identityTracker.applyVisualSnapshot({
      participants: params.participantRoster,
      activeSpeaker: params.activeVisualSpeaker,
      capturedAt: Date.now(),
    });
  }

  const knownIdList = Array.from(
    new Set([
      ...httpState.speakers,
      ...httpState.identityTracker.getRosterNames(),
      ...Array.from(httpState.voiceProfiles.keys()),
    ])
  ).filter((s) => s !== "Uncertain Speaker");

  const recentLines = (params.recentTranscript || [])
    .slice(-6)
    .map((t) => `${t.speaker}: ${t.text}`);

  const trackerProfileSummary = httpState.identityTracker.formatVoiceProfilePromptLines();
  const prompt = buildDiarizationPrompt({
    knownSpeakers: knownIdList,
    recentLines,
    voiceProfileSummary:
      trackerProfileSummary ||
      formatVoiceProfileSummary(httpState.voiceProfiles, httpState.speakerAliases),
    acousticFeatures: params.acousticFeatures,
    localSpeakerName:
      params.localSpeakerName || httpState.identityTracker.getLocalSpeakerName(),
    participantRoster: httpState.identityTracker.getRosterNames(),
    activeVisualSpeaker:
      params.activeVisualSpeaker || httpState.identityTracker.getActiveVisualSpeaker(),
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
    return {
      utterances: [],
      speakers: [...httpState.speakers],
      text: "",
      roster: httpState.identityTracker.getRoster(),
    };
  }

  const parsed = parseDiarizedTranscriptionOutput(rawText, httpState.speakerAliases);
  if (parsed.length === 0) {
    return {
      utterances: [],
      speakers: [...httpState.speakers],
      text: "",
      roster: httpState.identityTracker.getRoster(),
    };
  }

  const resolved = httpState.identityTracker.resolveUtterances(
    parsed,
    params.acousticFeatures
  );
  for (const r of resolved.retroactiveRenames) {
    httpState.speakerAliases.set(r.oldName, r.newName);
    httpState.speakers = Array.from(
      new Set(httpState.speakers.map((s) => (s === r.oldName ? r.newName : s)))
    ).filter((s) => s !== "Uncertain Speaker");
  }

  updateVoiceProfiles(
    httpState.voiceProfiles,
    resolved.utterances,
    params.acousticFeatures
  );

  const utterances: TranscriptItem[] = [];
  const seq = Date.now();
  for (let i = 0; i < resolved.utterances.length; i++) {
    const u = resolved.utterances[i];
    if (!u.uncertainSpeaker && !httpState.speakers.includes(u.speaker)) {
      httpState.speakers.push(u.speaker);
    }
    utterances.push({
      id: nextAutoId("utt-http", seq, i),
      speaker: u.speaker,
      speakerId: u.speakerId,
      identificationSource: u.identificationSource,
      ...(u.channelSource ? { channelSource: u.channelSource } : {}),
      text: u.text,
      originalText: u.originalText,
      ...(u.englishText ? { englishText: u.englishText } : {}),
      ...(u.detectedLanguage ? { detectedLanguage: u.detectedLanguage } : {}),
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
    roster: httpState.identityTracker.getRoster(),
    ...(resolved.retroactiveRenames.length > 0
      ? { retroactiveRenames: resolved.retroactiveRenames }
      : {}),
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
      ...session.identityTracker.getRosterNames(),
      ...session.speakers,
    ])
  ).filter((s) => s !== "Uncertain Speaker");

  const recentLines = session.transcript
    .filter((t) => !t.isSystemNote)
    .slice(-6)
    .map((t) => `${t.speaker}: ${t.text}`);

  const trackerProfileSummary = session.identityTracker.formatVoiceProfilePromptLines();
  const prompt = buildDiarizationPrompt({
    knownSpeakers: knownIdList,
    recentLines,
    voiceProfileSummary:
      trackerProfileSummary ||
      formatVoiceProfileSummary(session.voiceProfiles, session.speakerAliases),
    acousticFeatures,
    localSpeakerName: session.identityTracker.getLocalSpeakerName(),
    participantRoster: session.identityTracker.getRosterNames(),
    activeVisualSpeaker: session.identityTracker.getActiveVisualSpeaker(),
  });

  const combinedAliases: Record<string, string> = {
    ...Object.fromEntries(session.speakerAliases.entries()),
    ...session.identityTracker.getAliases(),
  };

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
        combinedAliases
      );
      if (parsedSoFar.length > 0) {
        const latest = parsedSoFar[parsedSoFar.length - 1];
        const previewKey = `${latest.speaker}:${latest.detectedLanguage || ""}:${latest.originalText}:${latest.englishText || ""}`;
        if (previewKey !== lastInterimSent && latest.text.length >= 2) {
          lastInterimSent = previewKey;
          sendWs(ws, {
            type: "transcript:interim",
            seq,
            speaker: latest.speaker,
            text: latest.text,
            originalText: latest.originalText,
            ...(latest.englishText ? { englishText: latest.englishText } : {}),
            ...(latest.detectedLanguage ? { detectedLanguage: latest.detectedLanguage } : {}),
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
    combinedAliases
  );
  if (parsedUtterances.length === 0) {
    return [];
  }

  const resolved = session.identityTracker.resolveUtterances(
    parsedUtterances,
    acousticFeatures
  );

  if (resolved.retroactiveRenames.length > 0) {
    for (const r of resolved.retroactiveRenames) {
      session.speakerAliases.set(r.oldName, r.newName);
      session.transcript = session.transcript.map((item) =>
        item.speaker === r.oldName
          ? { ...item, speaker: r.newName, uncertainSpeaker: false }
          : item
      );
      session.speakers = Array.from(
        new Set(session.speakers.map((s) => (s === r.oldName ? r.newName : s)))
      ).filter((s) => s !== "Uncertain Speaker");
      session.intelligence = applySpeakerRenameToLiveIntelligence(
        session.intelligence,
        r.oldName,
        r.newName
      );
    }
    sendWs(ws, {
      type: "speakers:updated",
      speakers: [...session.speakers],
      transcript: [...session.transcript],
    });
    sendWs(ws, {
      type: "intelligence:update",
      intelligence: session.intelligence,
    });
  }

  updateVoiceProfiles(
    session.voiceProfiles,
    resolved.utterances,
    acousticFeatures
  );

  const results: TranscriptItem[] = [];
  for (let i = 0; i < resolved.utterances.length; i++) {
    const u = resolved.utterances[i];
    if (!u.uncertainSpeaker && !session.speakers.includes(u.speaker)) {
      session.speakers.push(u.speaker);
    }

    results.push({
      id: nextAutoId("utt", seq, i),
      speaker: u.speaker,
      speakerId: u.speakerId,
      identificationSource: u.identificationSource,
      ...(u.channelSource ? { channelSource: u.channelSource } : {}),
      text: u.text,
      originalText: u.originalText,
      ...(u.englishText ? { englishText: u.englishText } : {}),
      ...(u.detectedLanguage ? { detectedLanguage: u.detectedLanguage } : {}),
      timestamp,
      chunkSeq: seq,
      isFinal: true,
      highlighted: false,
      uncertainSpeaker: u.uncertainSpeaker,
      speakerConfidence: u.speakerConfidence,
    });
  }

  sendWs(ws, {
    type: "participants:roster",
    roster: session.identityTracker.getRoster(),
    participantCount: session.identityTracker.getParticipantCount(),
    platform: session.identityTracker.getPlatform(),
    activeVisualSpeaker: session.identityTracker.getActiveVisualSpeaker(),
    speakers: [...session.speakers],
  });

  return results;
}

export async function generateLiveIntelligenceForTranscript(params: {
  title: string;
  transcript: Array<{
    speaker: string;
    text: string;
    originalText?: string;
    englishText?: string;
    detectedLanguage?: string;
    timestamp: string;
    highlighted?: boolean;
    uncertainSpeaker?: boolean;
    isSystemNote?: boolean;
  }>;
  speakers: string[];
}): Promise<LiveIntelligence> {
  const spokenLines = (params.transcript || []).filter(
    (t) => !t.isSystemNote && (t.text || t.originalText || "").trim()
  );
  if (spokenLines.length === 0) {
    return createEmptyIntelligence();
  }

  const ai = getServerGenAIClient();
  const transcriptText = spokenLines
    .slice(-45)
    .map((t) => formatTranscriptEntryForAi(t))
    .join("\n");

  const prompt = `Analyze this live meeting transcript excerpt and extract real-time structured intelligence.

Meeting Title: ${params.title || "Live Meeting"}
Detected Speakers: ${(params.speakers || []).join(", ") || "Speaker 1"}

Transcript:
${transcriptText}

Strict Grounding Rules:
- Extract ONLY information explicitly supported by the transcript above, using the exact real speaker names when referring to people.
- Always populate "topics" (1-4 concise topic phrases) and "keyPoints" (1-6 crisp grounded takeaways of what speakers said/discussed so far, even early in the meeting).
- Do NOT invent decisions, task owners, or deadlines.
- Only include a decision if speakers clearly agreed or decided on it.
- For emergingActionItems: extract any assigned roles, works, tasks, or commitments. If no owner is clearly stated, set assignee to "Unassigned (uncertain)" and uncertain=true. If no role is stated, set role to "Not specified". If no assigner is clear, set assignedBy to "Meeting Host". If no deadline is stated, set deadline to "Not specified" and uncertain=true.`;

  const response = await withGeminiRetry(
    (model) => {
      const thinkingConfig = buildThinkingConfig(model);
      return withReasoningTimeout(
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction:
              "You are a precision real-time meeting intelligence engine. Never fabricate facts, owners, roles, deadlines, or decisions not grounded in the transcript.",
            maxOutputTokens: 1024,
            ...(thinkingConfig ? { thinkingConfig } : {}),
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
                      role: { type: Type.STRING },
                      assignee: { type: Type.STRING },
                      assignedBy: { type: Type.STRING },
                      deadline: { type: Type.STRING },
                      uncertain: { type: Type.BOOLEAN },
                    },
                    required: ["task", "role", "assignee", "assignedBy", "deadline", "uncertain"],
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
        10000
      );
    },
    PRIMARY_REASONING_MODEL,
    FALLBACK_REASONING_MODEL,
    1
  );

  const parsed = parseJsonObject(response.text || "{}");
  const nowIso = new Date().toISOString();
  return {
    keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints.slice(0, 8) : [],
    topics: Array.isArray(parsed.topics) ? parsed.topics.slice(0, 6) : [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions.slice(0, 8) : [],
    unresolvedQuestions: Array.isArray(parsed.unresolvedQuestions)
      ? parsed.unresolvedQuestions.slice(0, 8)
      : [],
    emergingActionItems: Array.isArray(parsed.emergingActionItems)
      ? parsed.emergingActionItems.slice(0, 8).map((a: any) => {
          const deadline = String(a?.deadline || "Not specified").trim();
          return {
            task: String(a?.task || "").trim(),
            role: String(a?.role || "Not specified").trim(),
            assignee: String(a?.assignee || "Unassigned (uncertain)").trim(),
            assignedBy: String(a?.assignedBy || "Meeting Host").trim(),
            deadline,
            deadlineAt: resolveDeadlineIsoFromText(deadline, nowIso),
            uncertain: Boolean(a?.uncertain),
          };
        })
      : [],
    updatedAt: new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
  };
}

async function generateLiveIntelligence(
  session: CaptureSessionState
): Promise<LiveIntelligence> {
  const result = await generateLiveIntelligenceForTranscript({
    title: session.title,
    transcript: session.transcript,
    speakers: session.speakers,
  });
  return result.updatedAt ? result : session.intelligence;
}

export async function generateFinalMeetingReport(params: {
  title: string;
  transcript: TranscriptItem[];
  participants: string[];
  meetingEndedAtIso?: string;
  timeZone?: string;
}): Promise<MeetingSummaryReport> {
  const assignedAtIso =
    params.meetingEndedAtIso && !Number.isNaN(Date.parse(params.meetingEndedAtIso))
      ? new Date(params.meetingEndedAtIso).toISOString()
      : new Date().toISOString();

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
  const compactSpoken =
    spoken.length > 260
      ? [
          ...spoken.slice(0, 40),
          ...spoken.slice(40, -220).filter((item) => item.highlighted),
          ...spoken.slice(-220),
        ]
      : spoken;

  const transcriptText = compactSpoken
    .map((item) => formatTranscriptEntryForAi(item))
    .join("\n");

  const prompt = `You are Vinxa Live Meeting Intelligence Analyst. Analyze the finalized meeting transcript below (which may contain multiple spoken languages with simultaneous English translations) and produce a strictly grounded meeting report in clear English.

Meeting Title: ${params.title || "Untitled Meeting"}
Meeting Ended At (Assignment Timestamp): ${assignedAtIso}${params.timeZone ? ` (${params.timeZone})` : ""}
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
5. Action Items (Roles, Works & Jobs): Extract EVERY role, work responsibility, or job assigned to each person in the meeting. Split separate people or separate jobs into individual action items so every person receives their exact assigned role/work.
   - task: Exact work, deliverable, or job assigned in the meeting.
   - role: Specific role or job function assigned to the person in the meeting (e.g., "Release Coordinator", "Frontend Owner", "QA Reviewer"), or "Not specified" if only a task was stated without a distinct role title.
   - assignee: Name of the speaker/person to whom the role/work is given, ONLY if clearly supported by the transcript; otherwise set "Unassigned (not specified)" and mark uncertain=true.
   - assignedBy: Name of the speaker/person who assigned the role/work in the transcript, ONLY if clearly supported; otherwise set "Meeting Host".
   - deadline: Exact deadline phrase mentioned ONLY if explicitly stated in the transcript; otherwise set "Not specified" and mark uncertain=true.
   - deadlineAt: ISO 8601 date-time string (e.g., "2026-12-04T17:00:00.000Z") resolved relative to Meeting Ended At (${assignedAtIso}) ONLY when a deadline/date/time was explicitly stated; otherwise empty string "".
6. Uncertainties: Explicitly note any unclear task ownership, unmentioned deadlines, tentative proposals, [UNCERTAIN SPEAKER] segments, or ambiguous details so readers know what needs confirmation.
7. Sentiment: One word such as Productive, Strategic, Technical, Collaborative, Exploratory, or Urgent.`;

  const response = await withGeminiRetry(
    (model) => {
      const thinkingConfig = buildThinkingConfig(model);
      return withReasoningTimeout(
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction:
              "You are an expert meeting analyst. Never invent decisions, task owners, roles, or deadlines that are not supported by the transcript. Mark uncertain information explicitly.",
            maxOutputTokens: 2048,
            ...(thinkingConfig ? { thinkingConfig } : {}),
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
                      role: { type: Type.STRING },
                      assignee: { type: Type.STRING },
                      assignedBy: { type: Type.STRING },
                      deadline: { type: Type.STRING },
                      deadlineAt: { type: Type.STRING },
                      uncertain: { type: Type.BOOLEAN },
                    },
                    required: [
                      "task",
                      "role",
                      "assignee",
                      "assignedBy",
                      "deadline",
                      "deadlineAt",
                      "uncertain",
                    ],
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
        })
      );
    },
    PRIMARY_REASONING_MODEL,
    FALLBACK_REASONING_MODEL,
    1
  );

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
      ? parsed.actionItems.map((a: any) => {
          const deadline = String(a?.deadline || "Not specified").trim();
          const rawDeadlineAt = String(a?.deadlineAt || "").trim();
          const parsedIsoMs = rawDeadlineAt ? Date.parse(rawDeadlineAt) : NaN;
          const normalizedDeadlineAt =
            !Number.isNaN(parsedIsoMs) && parsedIsoMs > 0
              ? new Date(parsedIsoMs).toISOString()
              : resolveDeadlineIsoFromText(deadline, assignedAtIso);
          return {
            task: String(a?.task || "").trim(),
            role: String(a?.role || "Not specified").trim(),
            assignee: String(a?.assignee || "Unassigned (not specified)").trim(),
            assignedBy: String(a?.assignedBy || "Meeting Host").trim(),
            assignedAt: assignedAtIso,
            deadline,
            deadlineAt: normalizedDeadlineAt,
            uncertain: Boolean(a?.uncertain),
          };
        })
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
      voiceProfiles: new Map(),
      identityTracker: new SpeakerIdentityTracker(),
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
  if (
    session.lastIntelligenceAt > 0 &&
    session.utterancesSinceIntelligence < 2 &&
    timeSinceLast < 5500
  ) {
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

export function attachMeetingCaptureWebSocket(
  wss: WebSocketServer,
  verifyToken: (
    authHeader: string | undefined
  ) => Promise<{ uid: string; email: string } | null> = verifyFirebaseBearerToken
) {
  wss.on("connection", (ws, req) => {
    let authenticatedUid: string | null = null;
    const authRequired = Boolean(getFirebaseAuthApiKey());

    const initialAuthPromise = (async () => {
      try {
        const reqUrl = new URL(req.url || "/", "http://localhost");
        const queryToken = reqUrl.searchParams.get("token");
        if (queryToken) {
          const identity = await verifyToken(`Bearer ${queryToken}`);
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
        const identity = await verifyToken(`Bearer ${authToken}`);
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
          session.identityTracker.mergeAliases(msg.speakerAliases);
        }
        if (msg.localSpeakerName) {
          session.identityTracker.setLocalSpeakerName(msg.localSpeakerName);
        }
        if (Array.isArray(msg.participantRoster) && msg.participantRoster.length > 0) {
          session.identityTracker.applyVisualSnapshot({
            participants: msg.participantRoster,
            capturedAt: Date.now(),
          });
        }
        const apiConfigured = Boolean(
          (process.env.API_KEY || process.env.GEMINI_API_KEY || "").trim()
        );
        sendWs(ws, {
          type: "session:started",
          sessionId: session.sessionId,
          apiConfigured,
        });
        if (session.identityTracker.getRoster().length > 0) {
          sendWs(ws, {
            type: "participants:roster",
            roster: session.identityTracker.getRoster(),
            participantCount: session.identityTracker.getParticipantCount(),
            platform: session.identityTracker.getPlatform(),
            activeVisualSpeaker: session.identityTracker.getActiveVisualSpeaker(),
          });
        }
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
          session.identityTracker.mergeAliases(msg.speakerAliases);
        }
        if (msg.localSpeakerName) {
          session.identityTracker.setLocalSpeakerName(msg.localSpeakerName);
        }
        if (Array.isArray(msg.participantRoster) && msg.participantRoster.length > 0) {
          session.identityTracker.applyVisualSnapshot({
            participants: msg.participantRoster,
            capturedAt: Date.now(),
          });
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

      if (msg.type === "session:visual_context") {
        const session = sessions.get(msg.sessionId);
        if (!session) return;
        if (msg.localSpeakerName) {
          session.identityTracker.setLocalSpeakerName(msg.localSpeakerName);
        }
        const applied = session.identityTracker.applyVisualSnapshot({
          platform: msg.platform as any,
          participantCount: msg.participantCount,
          participants: msg.participants,
          activeSpeaker: msg.activeSpeaker,
          selfName: msg.selfName,
          capturedAt: Date.now(),
        });
        sendWs(ws, {
          type: "participants:roster",
          roster: applied.roster,
          participantCount: applied.participantCount,
          platform: applied.platform,
          activeVisualSpeaker: applied.activeSpeaker,
          speakers: [...session.speakers],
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
          session.identityTracker.registerRename(msg.oldName, cleanNew);
          session.speakers = Array.from(
            new Set(session.speakers.map((s) => (s === msg.oldName ? cleanNew : s)))
          ).filter((s) => s !== "Uncertain Speaker");
          session.intelligence = applySpeakerRenameToLiveIntelligence(
            session.intelligence,
            msg.oldName,
            cleanNew
          );
        } else if (
          cleanNew !== "Uncertain Speaker" &&
          !session.speakers.includes(cleanNew)
        ) {
          session.speakers.push(cleanNew);
          session.identityTracker.ensureRosterEntry(cleanNew, "manual");
        }

        sendWs(ws, {
          type: "speakers:updated",
          speakers: session.speakers,
          transcript: session.transcript,
        });
        sendWs(ws, {
          type: "participants:roster",
          roster: session.identityTracker.getRoster(),
          participantCount: session.identityTracker.getParticipantCount(),
          platform: session.identityTracker.getPlatform(),
          activeVisualSpeaker: session.identityTracker.getActiveVisualSpeaker(),
          speakers: session.speakers,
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
          if (session.stopped) {
            session.inFlightChunks = Math.max(0, session.inFlightChunks - 1);
            return;
          }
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
              if (!session.stopped) {
                maybeTriggerIntelligence(session, ws);
              }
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
        await Promise.race([
          session.queue,
          new Promise<void>((resolve) =>
            setTimeout(resolve, STOP_QUEUE_FLUSH_TIMEOUT_MS)
          ),
        ]);

        let report: MeetingSummaryReport;
        let reportError: string | undefined;

        const meetingEndedAtIso = new Date().toISOString();
        const mapEmergingAction = (a: any) => ({
          task: String(a?.task || "").trim(),
          role: String(a?.role || "Not specified").trim(),
          assignee: String(a?.assignee || "Unassigned (not specified)").trim(),
          assignedBy: String(a?.assignedBy || "Meeting Host").trim(),
          assignedAt: meetingEndedAtIso,
          deadline: String(a?.deadline || "Not specified").trim(),
          deadlineAt:
            String(a?.deadlineAt || "").trim() ||
            resolveDeadlineIsoFromText(String(a?.deadline || ""), meetingEndedAtIso),
          uncertain: Boolean(a?.uncertain),
        });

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
            actionItems: session.intelligence.emergingActionItems.map(mapEmergingAction),
            uncertainties: [],
            sentiment: "Informational",
          };
        } else {
          try {
            report = await generateFinalMeetingReport({
              title: session.title,
              transcript: session.transcript,
              participants: session.speakers,
              meetingEndedAtIso,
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
              actionItems: session.intelligence.emergingActionItems.map(mapEmergingAction),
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
