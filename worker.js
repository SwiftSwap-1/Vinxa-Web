/**
 * Vinxa Live — Cloudflare Worker Backend (Zero External NPM Dependencies)
 * Calls Gemini REST API directly using fetch with supported models,
 * diarized transcription, Firebase Bearer auth verification, rate limiting, and CORS.
 */

const PRIMARY_TRANSCRIBE_MODEL = "gemini-3.5-transcribe";
const PRIMARY_REASONING_MODEL = "gemini-2.5-flash";
const FALLBACK_REASONING_MODELS = [
  "gemini-2.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
];
const TRANSCRIBE_MODELS = [
  PRIMARY_TRANSCRIBE_MODEL,
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
];
const MAX_REQUEST_BYTES = 15 * 1024 * 1024;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 90;

const UI_CHROME_LABELS = new Set([
  "you",
  "me",
  "host",
  "co-host",
  "cohost",
  "presenting",
  "presentation",
  "mute",
  "unmute",
  "leave",
  "leave call",
  "end call",
  "participants",
  "people",
  "everyone",
  "chat",
  "google meet",
  "zoom",
  "microsoft teams",
  "unknown",
  "unknown speaker",
  "uncertain speaker",
  "system",
]);

function isGenericSpeakerWorker(label) {
  const clean = String(label || "").trim().toLowerCase();
  if (!clean) return true;
  return (
    clean === "unknown" ||
    clean === "unknown speaker" ||
    clean === "uncertain" ||
    clean === "uncertain speaker" ||
    /^speaker[\s_-]*\d+$/i.test(clean)
  );
}

function sanitizeParticipantNameWorker(raw) {
  const clean = String(raw || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s*\((?:you|me|host|co-host|cohost|presenting|muted|unmuted|guest|external)\)\s*/gi, " ")
    .replace(/^[@"'`\[\(\{]+|["'`\]\)\}.,:;!?]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!clean || clean.length < 2 || clean.length > 42) return "";
  if (/^\d+$/.test(clean) || /^\+\d+/.test(clean)) return "";
  if (/^[a-z]{3,4}-[a-z]{3,4}-[a-z]{3,4}$/i.test(clean)) return "";
  if (UI_CHROME_LABELS.has(clean.toLowerCase()) || isGenericSpeakerWorker(clean)) return "";
  return clean;
}

const NON_NAME_STOPWORDS = new Set([
  "fine", "good", "great", "well", "okay", "ok", "ready", "here", "there", "back",
  "sorry", "late", "early", "sure", "not", "just", "really", "very", "so",
  "actually", "going", "working", "trying", "looking", "talking", "speaking",
  "listening", "calling", "sharing", "waiting", "done", "busy", "free",
  "happy", "glad", "tired", "confused", "able", "right", "wrong", "testing",
  "theek", "thik", "acha", "accha", "bol",
]);

function extractSelfIntroducedNameWorker(text, roster) {
  const cleanText = String(text || "").trim();
  if (!cleanText || cleanText.length < 4) return null;
  const patterns = [
    /\bmy name is\s+([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+){0,2})/i,
    /\bmera naam\s+([A-Za-z'.-]+(?:\s+[A-Za-z'.-]+){0,1})\s+(?:hai|h)\b/i,
    /\b(?:[Hh]i|[Hh]ello|[Hh]ey)(?:\s+(?:everyone|all|team|guys|folks))?[\s,]+(?:[Ii]['’]?m|[Ii]\s+am|[Tt]his\s+is)\s+([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+){0,2})(?=$|[\s,.!?])/,
    /(?:^|[.!?,]\s+)(?:[Ii]['’]?m|[Ii]\s+am)\s+([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+){0,1})(?=$|[\s,.!?])/,
    /(?:^|[.!?,]\s+)(?:main|mai|me)\s+([A-Za-z'.-]+)\s+bol\s+(?:raha|rahi)\s+(?:hoon|hu|hun)\b/i,
    /(?:^|[,.!?]\s*)([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+){0,1})\s+(?:speaking|this side)\b/,
  ];
  for (const regex of patterns) {
    const m = cleanText.match(regex);
    if (m && m[1]) {
      const cap = m[1].charAt(0).toUpperCase() + m[1].slice(1);
      const clean = sanitizeParticipantNameWorker(cap);
      if (!clean) continue;
      const words = clean.split(/\s+/);
      if (words.some((w) => NON_NAME_STOPWORDS.has(w.toLowerCase()))) continue;
      if (Array.isArray(roster)) {
        const hit = roster.find(
          (r) =>
            r.toLowerCase() === clean.toLowerCase() ||
            r.toLowerCase().split(/\s+/)[0] === clean.toLowerCase()
        );
        if (hit) return hit;
      }
      if (words.every((w) => /^[A-Z][A-Za-z'.-]{1,20}$/.test(w))) {
        return clean;
      }
    }
  }
  return null;
}

const rateBuckets = new Map();

function checkRateLimit(key) {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    if (rateBuckets.size > 1000) {
      for (const [k, v] of rateBuckets.entries()) {
        if (v.resetAt <= now) rateBuckets.delete(k);
      }
    }
    return true;
  }
  if (bucket.count >= RATE_LIMIT_MAX) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function isSilenceMarker(text) {
  const norm = String(text || "").trim().toLowerCase();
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
    "none",
  ].includes(norm);
}

function isUncertainSpeakerLabel(label) {
  const lower = String(label || "").trim().toLowerCase();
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

function normalizeDetectedLanguage(rawLang) {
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

function splitOriginalAndEnglishTranslation(payload, detectedLanguage) {
  const cleanPayload = String(payload || "").trim();
  if (!cleanPayload) return { originalText: "" };
  const sepMatch = cleanPayload.match(/^([\s\S]*?)\s*\|\|?\s*(?:EN|English)\s*:\s*([\s\S]*)$/i);
  if (sepMatch) {
    const orig = sepMatch[1].trim();
    const eng = sepMatch[2].trim();
    const effectiveOrig = orig || eng;
    if (!effectiveOrig) return { originalText: "" };
    return {
      originalText: effectiveOrig,
      englishText: eng || (detectedLanguage === "English" ? effectiveOrig : undefined),
    };
  }
  if (detectedLanguage === "English") {
    return { originalText: cleanPayload, englishText: cleanPayload };
  }
  return { originalText: cleanPayload };
}

function formatTranscriptEntryForAi(item) {
  const orig = String(item?.originalText || item?.text || "").trim();
  const eng = String(item?.englishText || "").trim();
  const langTag = item?.detectedLanguage ? ` [${item.detectedLanguage}]` : "";
  const hasTranslation = Boolean(eng && orig && eng.toLowerCase() !== orig.toLowerCase());
  const content = hasTranslation ? `${orig} (English translation: ${eng})` : orig;
  return `[${item?.timestamp || ""}]${item?.highlighted ? " [HIGHLIGHTED]" : ""}${
    item?.uncertainSpeaker ? " [UNCERTAIN SPEAKER]" : ""
  } ${item?.speaker || "Speaker"}${langTag}: ${content}`;
}

function parseDiarizedLines(rawText, speakerAliases) {
  const utterances = [];
  const trimmed = String(rawText || "").trim();
  if (!trimmed || isSilenceMarker(trimmed)) return utterances;

  const aliases = speakerAliases && typeof speakerAliases === "object" ? speakerAliases : {};
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const rawLine of lines) {
    const line = rawLine.replace(/^\[\d{1,2}:\d{2}(?::\d{2})?\]\s*/, "").trim();
    if (!line || isSilenceMarker(line)) continue;
    const match = line.match(
      /^(\[?Uncertain(?:\s+Speaker)?\]?|\[?Overlapping(?:\s+Speech)?\]?|Speaker\s+\d+|Speaker\s+\?|[A-Za-z][A-Za-z0-9 .'-]{1,28})(?:\s*[\[(]([^\]\)]{2,40})[\])])?:\s+(.+)$/i
    );
    if (match) {
      const rawSpeaker = match[1].replace(/^[\[\(]+|[\]\)]+$/g, "").trim();
      const rawTag = match[2] ? match[2].trim() : undefined;
      const payload = match[3].trim();
      if (!payload || isSilenceMarker(payload)) continue;

      const tagUncertain = Boolean(rawTag && isUncertainSpeakerLabel(rawTag));
      const uncertain = isUncertainSpeakerLabel(rawSpeaker) || tagUncertain;
      const detectedLanguage = tagUncertain ? undefined : normalizeDetectedLanguage(rawTag);
      const { originalText, englishText } = splitOriginalAndEnglishTranslation(
        payload,
        detectedLanguage
      );
      if (!originalText || isSilenceMarker(originalText)) continue;

      if (uncertain) {
        utterances.push({
          speaker: "Uncertain Speaker",
          speakerId: "Uncertain Speaker",
          text: originalText,
          originalText,
          ...(englishText ? { englishText } : {}),
          ...(detectedLanguage ? { detectedLanguage } : {}),
          uncertainSpeaker: true,
          speakerConfidence: "low",
        });
      } else {
        const num = rawSpeaker.match(/^speaker[\s_-]*(\d+)$/i);
        const speakerId = num ? `Speaker ${num[1]}` : rawSpeaker;
        const resolved = aliases[speakerId] || speakerId;
        utterances.push({
          speaker: resolved,
          speakerId,
          text: originalText,
          originalText,
          ...(englishText ? { englishText } : {}),
          ...(detectedLanguage ? { detectedLanguage } : {}),
          uncertainSpeaker: false,
          speakerConfidence: num ? "high" : "medium",
        });
      }
    } else {
      const { originalText, englishText } = splitOriginalAndEnglishTranslation(line);
      if (!originalText || isSilenceMarker(originalText)) continue;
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

function safeParseJsonObject(raw) {
  const text = String(raw || "").trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const cleaned = text.replace(/```json/gi, "").replace(/```/g, "").trim();
    try {
      return JSON.parse(cleaned);
    } catch {
      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");
      if (start !== -1 && end > start) {
        try {
          return JSON.parse(cleaned.slice(start, end + 1));
        } catch {
          return {};
        }
      }
      return {};
    }
  }
}

async function verifyFirebaseAuth(request, env) {
  const firebaseKey = String(env.FIREBASE_WEB_API_KEY || env.VITE_FIREBASE_API_KEY || "").trim();
  if (!firebaseKey) {
    return { ok: true, uid: "anonymous" };
  }
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return { ok: false, error: "Authentication required." };
  }
  const verifyRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: token }),
    }
  );
  if (!verifyRes.ok) {
    return { ok: false, error: "Invalid or expired authentication token." };
  }
  const verifyData = await verifyRes.json().catch(() => ({}));
  const uid = verifyData?.users?.[0]?.localId;
  if (!uid) {
    return { ok: false, error: "Authentication account not found." };
  }
  return { ok: true, uid };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const origin = request.headers.get("Origin") || "";
    const configuredOrigin = String(env.ALLOWED_ORIGIN || "").trim();
    const allowedOrigin =
      configuredOrigin === "*" || !configuredOrigin
        ? origin || "*"
        : configuredOrigin.includes("vinxa-web.pages.dev")
        ? origin && origin.includes("vinxa-web.pages.dev")
          ? origin
          : configuredOrigin
        : origin || configuredOrigin;

    const corsHeaders = {
      "Access-Control-Allow-Origin": allowedOrigin,
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin",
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
      if (path === "/api/health") {
        return jsonResponse({
          status: "ok",
          service: "Vinxa Live Cloudflare Worker",
          version: "2026-12-03-r3",
          models: {
            transcribe: TRANSCRIBE_MODELS,
            reasoning: [PRIMARY_REASONING_MODEL, ...FALLBACK_REASONING_MODELS],
          },
        });
      }

      const contentLen = Number(request.headers.get("content-length") || 0);
      if (contentLen > MAX_REQUEST_BYTES) {
        return jsonResponse({ error: "Payload exceeds 15MB limit." }, 413);
      }

      const authCheck = await verifyFirebaseAuth(request, env);
      if (!authCheck.ok) {
        return jsonResponse({ error: authCheck.error }, 401);
      }

      const rateKey =
        authCheck.uid !== "anonymous"
          ? authCheck.uid
          : request.headers.get("CF-Connecting-IP") || "anonymous";
      if (!checkRateLimit(rateKey)) {
        return jsonResponse(
          { error: "AI request rate limit reached. Please wait a minute before trying again." },
          429
        );
      }

      const apiKey = String(env.GEMINI_API_KEY || env.API_KEY || "").trim();
      if (!apiKey) {
        return jsonResponse(
          { error: "Gemini API key is not configured on the Cloudflare worker environment." },
          503
        );
      }

      const callGeminiRest = async (
        modelChainInput,
        fallbackModel,
        contents,
        systemInstruction,
        responseSchema,
        maxOutputTokens
      ) => {
        const rawChain = Array.isArray(modelChainInput)
          ? modelChainInput
          : [modelChainInput, ...(Array.isArray(fallbackModel) ? fallbackModel : fallbackModel ? [fallbackModel] : [])];
        const models = Array.from(new Set(rawChain.filter(Boolean)));
        let lastError = "Gemini API error";
        let lastStatus = 502;

        for (let idx = 0; idx < models.length; idx++) {
          const model = models[idx];
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
            apiKey
          )}`;
          const thinkingCfg =
            model === "gemini-4-hydrogen"
              ? { thinkingConfig: { thinkingLevel: "LOW" } }
              : model.startsWith("gemini-2.5-flash")
              ? { thinkingConfig: { thinkingBudget: 0 } }
              : {};
          const genConfig = {
            ...thinkingCfg,
            ...(typeof maxOutputTokens === "number" ? { maxOutputTokens } : {}),
            ...(responseSchema
              ? { responseMimeType: "application/json", responseSchema }
              : {}),
          };
          const payload = {
            contents:
              typeof contents === "string"
                ? [{ role: "user", parts: [{ text: contents }] }]
                : contents,
            ...(systemInstruction
              ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
              : {}),
            ...(Object.keys(genConfig).length > 0 ? { generationConfig: genConfig } : {}),
          };

          let res;
          try {
            const fetchInit = {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "User-Agent": "aistudio-build",
              },
              body: JSON.stringify(payload),
              ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
                ? { signal: AbortSignal.timeout(24000) }
                : {}),
            };
            res = await fetch(endpoint, fetchInit);
          } catch (fetchErr) {
            lastStatus = 504;
            lastError =
              fetchErr?.name === "TimeoutError" || fetchErr?.name === "AbortError"
                ? `Upstream model ${model} timed out.`
                : fetchErr?.message || "Failed to reach Gemini API.";
            if (idx < models.length - 1) {
              continue;
            }
            const err = new Error(lastError);
            err.status = lastStatus;
            throw err;
          }

          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            return data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
          }

          lastStatus = res.status;
          lastError = data?.error?.message || `Gemini API error (${res.status})`;
          const isTransient =
            res.status === 404 ||
            res.status === 429 ||
            res.status === 500 ||
            res.status === 502 ||
            res.status === 503 ||
            res.status === 504 ||
            res.status === 524;

          if (idx < models.length - 1 && isTransient) {
            continue;
          }
          const err = new Error(lastError);
          err.status = lastStatus;
          throw err;
        }
        const err = new Error(lastError);
        err.status = lastStatus;
        throw err;
      };

      // --- 1. Meeting Summarization & Intelligence ---
      if (path === "/api/gemini/summarize" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const { title, transcript, participants, meetingEndedAtIso, timeZone } = body;
        if (!transcript || !Array.isArray(transcript) || transcript.length === 0) {
          return jsonResponse({ error: "Transcript is empty or missing." }, 400);
        }

        const assignedAtIso =
          typeof meetingEndedAtIso === "string" && !Number.isNaN(Date.parse(meetingEndedAtIso))
            ? new Date(meetingEndedAtIso).toISOString()
            : new Date().toISOString();

        const cleanUtterances = transcript.filter((item) => !item?.isSystemNote && item?.text);
        const condensedUtterances =
          cleanUtterances.length > 260
            ? [...cleanUtterances.slice(0, 100), ...cleanUtterances.slice(-160)]
            : cleanUtterances;
        const transcriptText = condensedUtterances
          .map((item) => formatTranscriptEntryForAi(item))
          .join("\n");

        const prompt = `You are Vinxa Live Meeting Intelligence Analyst. Analyze the finalized meeting transcript below (which may include multiple spoken languages with simultaneous English translations) and produce a strictly grounded meeting report in clear English.
Meeting Title: ${title || "Untitled Meeting"}
Meeting Ended At (Assignment Timestamp): ${assignedAtIso}${timeZone ? ` (${timeZone})` : ""}
Participants: ${(participants || []).join(", ") || "Unknown Speakers"}

Transcript:
${transcriptText}

Extract:
1. summary: 2-5 sentence executive summary grounded strictly in the transcript.
2. keyTopics: Array of topics discussed.
3. keyPoints: Array of discussion points (prioritize highlighted moments).
4. decisions: Array of confirmed decisions (empty array if none).
5. unresolvedQuestions: Open questions.
6. actionItems: Array of { task, role, assignee, assignedBy, deadline, deadlineAt, uncertain } capturing EVERY assigned role, work, or job mentioned in the meeting. Split separate people or jobs into separate entries. Set role="Not specified", assignee="Unassigned (not specified)", assignedBy="Meeting Host", deadline="Not specified", deadlineAt="" (ISO 8601 resolved against ${assignedAtIso} only when deadline was stated), and uncertain=true if omitted.
7. uncertainties: Explicitly note any unclear task ownership, unmentioned deadlines, or [UNCERTAIN SPEAKER] segments.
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
                  role: { type: "STRING" },
                  assignee: { type: "STRING" },
                  assignedBy: { type: "STRING" },
                  deadline: { type: "STRING" },
                  deadlineAt: { type: "STRING" },
                  uncertain: { type: "BOOLEAN" },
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
          PRIMARY_REASONING_MODEL,
          FALLBACK_REASONING_MODELS,
          prompt,
          "You are Vinxa Live, an expert meeting analyst. Never fabricate facts.",
          schema,
          2048
        );

        const parsed = safeParseJsonObject(rawText);
        return jsonResponse({
          summary: String(parsed.summary || "").trim() || "Summary unavailable.",
          keyTopics: Array.isArray(parsed.keyTopics) ? parsed.keyTopics : [],
          keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
          decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
          unresolvedQuestions: Array.isArray(parsed.unresolvedQuestions)
            ? parsed.unresolvedQuestions
            : [],
          actionItems: Array.isArray(parsed.actionItems)
            ? parsed.actionItems.map((a) => ({
                task: String(a?.task || "").trim(),
                role: String(a?.role || "Not specified").trim(),
                assignee: String(a?.assignee || "Unassigned (not specified)").trim(),
                assignedBy: String(a?.assignedBy || "Meeting Host").trim(),
                assignedAt: assignedAtIso,
                deadline: String(a?.deadline || "Not specified").trim(),
                deadlineAt: String(a?.deadlineAt || "").trim(),
                uncertain: Boolean(a?.uncertain),
              }))
            : [],
          uncertainties: Array.isArray(parsed.uncertainties) ? parsed.uncertainties : [],
          sentiment: String(parsed.sentiment || "Productive").trim(),
        });
      }

      // --- 2. Diarized Speech-to-Text Transcription ---
      if (path === "/api/gemini/transcribe" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const {
          audioBase64,
          mimeType,
          timestamp,
          knownSpeakers,
          speakerAliases,
          recentTranscript,
          acousticFeatures,
          localSpeakerName,
          participantRoster,
          activeVisualSpeaker,
          voiceProfileSummary,
        } = body;
        if (!audioBase64 || typeof audioBase64 !== "string") {
          return jsonResponse({ error: "Audio payload is required." }, 400);
        }

        const cleanLocalName = sanitizeParticipantNameWorker(localSpeakerName || "");
        const cleanRoster = Array.isArray(participantRoster)
          ? participantRoster.map((p) => sanitizeParticipantNameWorker(p)).filter(Boolean)
          : [];
        const cleanActiveVisual = sanitizeParticipantNameWorker(activeVisualSpeaker || "");

        const mergedRoster = Array.from(
          new Set([
            ...cleanRoster,
            ...(Array.isArray(knownSpeakers) ? knownSpeakers : []),
            ...(cleanLocalName ? [cleanLocalName] : []),
          ])
        ).filter((s) => s && s !== "Uncertain Speaker");

        const knownList =
          mergedRoster.length > 0
            ? mergedRoster.join(", ")
            : "None established yet (start with Speaker 1, Speaker 2, etc.)";

        const channelSource = acousticFeatures?.channelSource;
        const channelLine =
          channelSource === "mic"
            ? cleanLocalName
              ? `Audio source channel: LOCAL MICROPHONE (host/local user "${cleanLocalName}" speaking directly into their mic).`
              : "Audio source channel: LOCAL MICROPHONE (local participant)."
            : channelSource === "tab"
            ? `Audio source channel: REMOTE BROWSER TAB (remote call participants speaking on Google Meet/Zoom${
                cleanActiveVisual
                  ? `; active speaker currently highlighted on screen: "${cleanActiveVisual}"`
                  : ""
              }).`
            : "";

        const recentLines = Array.isArray(recentTranscript)
          ? recentTranscript
              .slice(-6)
              .map((t) => `${t.speaker}: ${t.text}`)
              .join("\n")
          : "";
        const acousticHint = acousticFeatures
          ? [
              acousticFeatures.estimatedPitchHz
                ? `pitch ~${Math.round(acousticFeatures.estimatedPitchHz)} Hz`
                : null,
              acousticFeatures.spectralCentroidHz
                ? `brightness ~${Math.round(acousticFeatures.spectralCentroidHz)} Hz`
                : null,
            ]
              .filter(Boolean)
              .join(", ")
          : "";

        const hasNamedContext =
          Boolean(cleanLocalName) ||
          Boolean(cleanActiveVisual) ||
          cleanRoster.length > 0;

        const prompt = `Transcribe ONLY clear spoken words verbatim in ANY spoken language, perform speaker diarization, and simultaneously translate non-English speech into English.
1. If silence, breathing, clicks, or noise only, output [SILENCE] and nothing else.
2. Multilingual All-Language Support: Automatically detect the spoken language(s) and transcribe speech verbatim in its original language and native script (e.g. Hindi Devanagari, Arabic, Japanese, Spanish, French, Tamil, Bengali, etc.). Never skip or omit non-English speech.
3. Simultaneous English Translation Format: Output plain lines only, one turn per line:
   - Non-English or mixed language: Speaker Label [Language]: <verbatim original words> || EN: <accurate English translation>
   - English: Speaker Label [English]: <verbatim spoken words>
4. ${
          hasNamedContext
            ? `ALWAYS USE REAL PARTICIPANT NAMES when identifiable from the active channel, on-screen highlighted speaker, vocal signature, or spoken self-introduction (e.g., "${
                cleanActiveVisual || cleanLocalName || mergedRoster[0]
              }"). Only fall back to "Speaker 1", "Speaker 2", "Speaker 3" when a voice cannot yet be matched to a known participant.`
            : `Keep speaker IDs consistent across chunks; use Speaker 2, Speaker 3 for distinct voices (or real names if a speaker introduces themselves), or "Uncertain Speaker [Language]: <original> || EN: <english>" if overlapping/ambiguous.`
        }
Known participants / speakers: ${knownList}
${channelLine ? `${channelLine}\n` : ""}${
          voiceProfileSummary ? `Voice profiles:\n${String(voiceProfileSummary)}\n` : ""
        }${acousticHint ? `Acoustic cues: ${acousticHint}\n` : ""}${
          recentLines ? `Recent context:\n${recentLines}\n` : ""
        }`;

        const contents = [
          {
            role: "user",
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
        ];

        const rawText = await callGeminiRest(
          TRANSCRIBE_MODELS,
          null,
          contents,
          null,
          null
        );

        const parsed = parseDiarizedLines(rawText, speakerAliases);
        if (parsed.length === 0) {
          return jsonResponse({
            utterances: [],
            speakers: Array.isArray(knownSpeakers) ? knownSpeakers : [],
            text: "",
          });
        }

        const ts =
          timestamp ||
          new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          });
        const now = Date.now();
        const speakers = Array.isArray(knownSpeakers) ? [...knownSpeakers] : [];
        const retroactiveRenames = [];

        const utterances = parsed.map((u, idx) => {
          let resolvedSpeaker = u.speaker;
          let identificationSource = "detected";
          let uncertain = u.uncertainSpeaker;
          let confidence = u.speakerConfidence;

          const introName =
            extractSelfIntroducedNameWorker(u.text, mergedRoster) ||
            (u.englishText ? extractSelfIntroducedNameWorker(u.englishText, mergedRoster) : null);

          if (introName) {
            if (resolvedSpeaker !== introName && isGenericSpeakerWorker(resolvedSpeaker) && resolvedSpeaker !== "Uncertain Speaker") {
              retroactiveRenames.push({ oldName: resolvedSpeaker, newName: introName });
            }
            resolvedSpeaker = introName;
            identificationSource = "self_intro";
            uncertain = false;
            confidence = "high";
          } else if (channelSource === "mic" && cleanLocalName && (isGenericSpeakerWorker(resolvedSpeaker) || uncertain)) {
            if (resolvedSpeaker !== cleanLocalName && isGenericSpeakerWorker(resolvedSpeaker) && resolvedSpeaker !== "Uncertain Speaker") {
              retroactiveRenames.push({ oldName: resolvedSpeaker, newName: cleanLocalName });
            }
            resolvedSpeaker = cleanLocalName;
            identificationSource = "mic";
            uncertain = false;
            confidence = "high";
          } else if (
            (channelSource === "tab" || (!channelSource && Boolean(cleanActiveVisual))) &&
            (isGenericSpeakerWorker(resolvedSpeaker) || uncertain)
          ) {
            const remoteCandidates = cleanRoster.filter(
              (n) => !cleanLocalName || n.toLowerCase() !== cleanLocalName.toLowerCase()
            );
            const visualPick =
              cleanActiveVisual && (!cleanLocalName || cleanActiveVisual.toLowerCase() !== cleanLocalName.toLowerCase())
                ? cleanActiveVisual
                : remoteCandidates.length === 1
                ? remoteCandidates[0]
                : "";
            if (visualPick) {
              if (resolvedSpeaker !== "Uncertain Speaker" && isGenericSpeakerWorker(resolvedSpeaker)) {
                retroactiveRenames.push({ oldName: resolvedSpeaker, newName: visualPick });
              }
              resolvedSpeaker = visualPick;
              identificationSource = "tab_visual";
              uncertain = false;
              confidence = cleanActiveVisual ? "high" : "medium";
            }
          }

          if (!uncertain && !speakers.includes(resolvedSpeaker)) {
            speakers.push(resolvedSpeaker);
          }

          return {
            id: `utt-cf-${now}-${idx}`,
            speaker: resolvedSpeaker,
            speakerId: u.speakerId,
            identificationSource,
            ...(channelSource ? { channelSource } : {}),
            text: u.text,
            originalText: u.originalText,
            ...(u.englishText ? { englishText: u.englishText } : {}),
            ...(u.detectedLanguage ? { detectedLanguage: u.detectedLanguage } : {}),
            timestamp: ts,
            isFinal: true,
            highlighted: false,
            uncertainSpeaker: uncertain,
            speakerConfidence: confidence,
          };
        });

        return jsonResponse({
          utterances,
          speakers,
          text: utterances.map((u) => u.text).join(" "),
          ...(retroactiveRenames.length > 0 ? { retroactiveRenames } : {}),
        });
      }

      // --- 2b. Tab Visual Participant Identification (Google Meet / Zoom / Teams) ---
      if (path === "/api/gemini/identify-tab-participants" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const { imageBase64, mimeType } = body;
        if (!imageBase64 || typeof imageBase64 !== "string") {
          return jsonResponse({ error: "Tab frame imageBase64 is required." }, 400);
        }

        const prompt = `Inspect this screenshot from a shared browser tab (Google Meet, Zoom, Microsoft Teams, or similar video call).
Extract ONLY what is visibly shown in the UI:
1. platform: "Google Meet", "Zoom", "Microsoft Teams", or "Other".
2. participantCount: total number of call participants visible (check count badge or visible tiles). Return 0 if unknown.
3. participants: clean human participant names shown on video tiles or attendee list (strip "(You)", "(Host)", "(Presenting)", "(Muted)" and exclude UI buttons).
4. activeSpeaker: exact name of whoever currently has the active speaker highlight border, ring, speaking bars, or enlarged active speaker focus. Return "" if unclear.
5. selfName: if "(You)" has a real name next to it, return that name; otherwise "".`;

        const schema = {
          type: "OBJECT",
          properties: {
            platform: { type: "STRING" },
            participantCount: { type: "NUMBER" },
            participants: { type: "ARRAY", items: { type: "STRING" } },
            activeSpeaker: { type: "STRING" },
            selfName: { type: "STRING" },
          },
          required: ["platform", "participantCount", "participants", "activeSpeaker", "selfName"],
        };

        const contents = [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  mimeType: mimeType || "image/jpeg",
                  data: imageBase64,
                },
              },
              { text: prompt },
            ],
          },
        ];

        const rawText = await callGeminiRest(
          PRIMARY_REASONING_MODEL,
          FALLBACK_REASONING_MODELS,
          contents,
          "You extract participant names and active speaker indicators accurately from video meeting screenshots. Never fabricate names.",
          schema,
          512
        );

        const parsed = safeParseJsonObject(rawText);
        const rawPlatform = String(parsed.platform || "").trim();
        const platform =
          rawPlatform === "Google Meet" ||
          rawPlatform === "Zoom" ||
          rawPlatform === "Microsoft Teams"
            ? rawPlatform
            : "Other";
        const participants = Array.isArray(parsed.participants)
          ? Array.from(
              new Set(
                parsed.participants
                  .map((p) => sanitizeParticipantNameWorker(p))
                  .filter(Boolean)
              )
            )
          : [];
        const activeSpeaker = sanitizeParticipantNameWorker(parsed.activeSpeaker || "");
        const selfName = sanitizeParticipantNameWorker(parsed.selfName || "");
        const participantCount = Math.max(
          participants.length,
          Math.max(0, Math.round(Number(parsed.participantCount) || 0))
        );

        return jsonResponse({
          platform,
          participantCount,
          participants,
          activeSpeaker,
          selfName,
          capturedAt: Date.now(),
        });
      }

      // --- 2c. Live Meeting Intelligence (Streaming Insights for HTTP / Static Mode) ---
      if (path === "/api/gemini/live-intelligence" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const { title, transcript, speakers } = body;
        const spokenLines = Array.isArray(transcript)
          ? transcript.filter((t) => !t?.isSystemNote && (t?.text || t?.originalText))
          : [];
        if (spokenLines.length === 0) {
          return jsonResponse({
            keyPoints: [],
            topics: [],
            decisions: [],
            unresolvedQuestions: [],
            emergingActionItems: [],
            updatedAt: "",
          });
        }

        const transcriptText = spokenLines
          .slice(-45)
          .map((t) => formatTranscriptEntryForAi(t))
          .join("\n");

        const prompt = `Analyze this live meeting transcript excerpt and extract real-time structured intelligence.

Meeting Title: ${title || "Live Meeting"}
Detected Speakers: ${Array.isArray(speakers) && speakers.length > 0 ? speakers.join(", ") : "Speaker 1"}

Transcript:
${transcriptText}

Strict Grounding Rules:
- Extract ONLY information explicitly supported by the transcript above, using the exact real speaker names when referring to people.
- Always populate "topics" (1-4 concise topic phrases) and "keyPoints" (1-6 crisp grounded takeaways of what was discussed so far).
- Do NOT invent decisions, task owners, or deadlines. Only include a decision if speakers clearly agreed or decided on it.
- For emergingActionItems: extract any assigned roles, works, tasks, or commitments. Set assignee="Unassigned (uncertain)" and uncertain=true if unclear; role="Not specified" if omitted; assignedBy="Meeting Host" if unclear; deadline="Not specified" and uncertain=true if omitted.`;

        const schema = {
          type: "OBJECT",
          properties: {
            keyPoints: { type: "ARRAY", items: { type: "STRING" } },
            topics: { type: "ARRAY", items: { type: "STRING" } },
            decisions: { type: "ARRAY", items: { type: "STRING" } },
            unresolvedQuestions: { type: "ARRAY", items: { type: "STRING" } },
            emergingActionItems: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  task: { type: "STRING" },
                  role: { type: "STRING" },
                  assignee: { type: "STRING" },
                  assignedBy: { type: "STRING" },
                  deadline: { type: "STRING" },
                  uncertain: { type: "BOOLEAN" },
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
        };

        const rawText = await callGeminiRest(
          PRIMARY_REASONING_MODEL,
          FALLBACK_REASONING_MODELS,
          prompt,
          "You are a precision real-time meeting intelligence engine. Never fabricate facts, owners, roles, deadlines, or decisions not grounded in the transcript.",
          schema,
          1024
        );

        const parsed = safeParseJsonObject(rawText);
        return jsonResponse({
          keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints.slice(0, 8) : [],
          topics: Array.isArray(parsed.topics) ? parsed.topics.slice(0, 6) : [],
          decisions: Array.isArray(parsed.decisions) ? parsed.decisions.slice(0, 8) : [],
          unresolvedQuestions: Array.isArray(parsed.unresolvedQuestions)
            ? parsed.unresolvedQuestions.slice(0, 8)
            : [],
          emergingActionItems: Array.isArray(parsed.emergingActionItems)
            ? parsed.emergingActionItems.slice(0, 8).map((a) => ({
                task: String(a?.task || "").trim(),
                role: String(a?.role || "Not specified").trim(),
                assignee: String(a?.assignee || "Unassigned (uncertain)").trim(),
                assignedBy: String(a?.assignedBy || "Meeting Host").trim(),
                deadline: String(a?.deadline || "Not specified").trim(),
                uncertain: Boolean(a?.uncertain),
              }))
            : [],
          updatedAt: new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          }),
        });
      }

      // --- 3. Single Meeting Q&A ---
      if (path === "/api/gemini/qa" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const { question, transcript, summary } = body;
        if (!question || typeof question !== "string" || !question.trim()) {
          return jsonResponse({ error: "Question is required." }, 400);
        }

        const transcriptText = Array.isArray(transcript)
          ? transcript.map((t) => formatTranscriptEntryForAi(t)).join("\n")
          : "";

        const prompt = `Based strictly on the meeting summary and transcript below, answer the user's question accurately. If the answer is not in the transcript, clearly say so.\nSummary: ${summary || "N/A"}\nTranscript:\n${transcriptText}\nQuestion: ${question.trim()}`;

        const answer = await callGeminiRest(
          PRIMARY_REASONING_MODEL,
          FALLBACK_REASONING_MODELS,
          prompt,
          "You are a grounded meeting analyst. Never invent facts.",
          null
        );

        return jsonResponse({
          answer: answer || "I couldn't find an answer in the meeting transcript.",
        });
      }

      // --- 4. Cross-Meeting Intelligence (Ask Across Meetings) ---
      if (path === "/api/gemini/ask-meetings" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const { question, meetings, history, currentDateTimeIso, timeZone } = body;
        if (!question || typeof question !== "string" || !question.trim()) {
          return jsonResponse({ error: "Question is required." }, 400);
        }

        const meetingsList = Array.isArray(meetings) ? meetings : [];
        if (meetingsList.length === 0) {
          return jsonResponse({
            answer:
              "You do not have any saved meetings yet. Capture a meeting first to query insights across your archive.",
            referencedMeetings: [],
            highlights: [],
          });
        }

        const nowDate = currentDateTimeIso ? new Date(currentDateTimeIso) : new Date();
        const nowStr = Number.isNaN(nowDate.getTime())
          ? new Date().toISOString()
          : nowDate.toISOString();
        const reqOrigin = origin || url.origin || "";

        const buildLinks = (m, ts) => {
          const isLiveRoom = Boolean(m?.status === "processing" && String(m?.id || "").startsWith("room-"));
          const basePath = isLiveRoom
            ? `/room/${encodeURIComponent(m.id)}`
            : `/review/${encodeURIComponent(m.id)}`;
          const pathWithTs = !isLiveRoom && ts ? `${basePath}?ts=${encodeURIComponent(ts)}` : basePath;
          const fullUrl = reqOrigin ? `${reqOrigin.replace(/\/+$/, "")}${pathWithTs}` : pathWithTs;
          const shareUrl =
            m?.shareEnabled && m?.shareToken
              ? `${reqOrigin ? reqOrigin.replace(/\/+$/, "") : ""}/shared/${encodeURIComponent(m.shareToken)}`
              : undefined;
          return { url: fullUrl, shareUrl, isLiveRoom };
        };

        const meetingsContext = meetingsList
          .slice(0, 30)
          .map((m) => {
            const links = buildLinks(m);
            const createdIso = m.createdAtMs ? new Date(m.createdAtMs).toISOString() : m.date || "";
            const transcriptLines = Array.isArray(m.transcript)
              ? m.transcript
                  .filter((t) => !t?.isSystemNote && t?.text)
                  .slice(0, 150)
                  .map(
                    (t) =>
                      `  [${t.timestamp}]${t.highlighted ? " [HIGHLIGHTED ★]" : ""} ${t.speaker}: ${t.text}`
                  )
                  .join("\n")
              : "";
            const actionText = Array.isArray(m.actionItems)
              ? m.actionItems
                  .map(
                    (a) =>
                      `[${a.completed ? "Done" : "Open"}] ${a.task} (@${a.assignee}, Due: ${a.deadline})`
                  )
                  .join("; ")
              : "";
            return [
              `Meeting ID: ${m.id}`,
              `Title: ${m.title}`,
              `Status: ${links.isLiveRoom ? "Live / In Progress" : m.status || "Completed"}`,
              `Date: ${m.date} (Timestamp: ${createdIso})`,
              `Duration: ${m.duration || "N/A"}`,
              `Workspace Link: ${links.url}${links.shareUrl ? ` | Shared Link: ${links.shareUrl}` : ""}`,
              `Speakers: ${(m.participants || []).join(", ")}`,
              `Key Topics: ${(m.keyTopics || []).join(", ") || "N/A"}`,
              `Summary: ${m.summary || "N/A"}`,
              `Key Points: ${(m.keyPoints || []).join("; ") || "N/A"}`,
              `Decisions: ${(m.decisions || []).join("; ") || "None"}`,
              `Open Questions: ${(m.unresolvedQuestions || []).join("; ") || "None"}`,
              `Action Items: ${actionText || "None"}`,
              transcriptLines ? `Transcript:\n${transcriptLines}` : "",
            ]
              .filter(Boolean)
              .join("\n");
          })
          .join("\n\n---\n\n");

        const historyBlock = Array.isArray(history) && history.length > 0
          ? `Previous turns:\n${history
              .slice(-8)
              .map((h) => `${h.role === "assistant" ? "Assistant" : "User"}: ${h.text ?? h.content ?? ""}`)
              .join("\n")}\n\n`
          : "";

        const prompt = `Current Date/Time: ${nowStr}${timeZone ? ` (${timeZone})` : ""}\nAnswer the user's question strictly across their saved meetings archive below. Understand English, Hindi, or Hinglish and reply in the same language. Highlight key takeaways using ==highlight== markers, resolve any day/date/time references, cite exact links, and extract structured highlights.\n${historyBlock}Saved Meetings Archive:\n${meetingsContext}\n\nUser Question: ${question.trim()}`;

        const schema = {
          type: "OBJECT",
          properties: {
            answer: { type: "STRING" },
            referencedMeetingIds: { type: "ARRAY", items: { type: "STRING" } },
            highlights: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  meetingId: { type: "STRING" },
                  category: {
                    type: "STRING",
                    enum: [
                      "highlight",
                      "decision",
                      "action_item",
                      "key_point",
                      "question",
                      "transcript",
                      "summary",
                    ],
                  },
                  timestamp: { type: "STRING" },
                  speaker: { type: "STRING" },
                  quote: { type: "STRING" },
                  explanation: { type: "STRING" },
                },
                required: ["meetingId", "category", "quote"],
              },
            },
          },
          required: ["answer", "referencedMeetingIds", "highlights"],
        };

        const raw = await callGeminiRest(
          PRIMARY_REASONING_MODEL,
          FALLBACK_REASONING_MODELS,
          prompt,
          "You are Vinxa AI with full access to all meeting summaries, dates, timestamps, highlights, decisions, tasks, and links. Only state facts explicitly present in the provided meetings.",
          schema
        );

        const parsed = safeParseJsonObject(raw);
        const byId = new Map(meetingsList.map((m) => [m.id, m]));
        const highlights = [];
        for (const h of Array.isArray(parsed.highlights) ? parsed.highlights.slice(0, 8) : []) {
          const m = byId.get(String(h?.meetingId || ""));
          const quote = String(h?.quote || "").trim();
          if (!m || !quote) continue;
          const ts = String(h?.timestamp || "").trim() || undefined;
          const links = buildLinks(m, ts);
          highlights.push({
            meetingId: m.id,
            meetingTitle: m.title,
            date: m.date,
            timestamp: ts,
            speaker: String(h?.speaker || "").trim() || undefined,
            category: String(h?.category || "transcript").trim() || "transcript",
            quote,
            explanation: String(h?.explanation || "").trim() || undefined,
            url: links.url,
            shareUrl: links.shareUrl,
            isLiveRoom: links.isLiveRoom,
          });
        }

        const refIds = new Set([
          ...(Array.isArray(parsed.referencedMeetingIds) ? parsed.referencedMeetingIds : []),
          ...highlights.map((h) => h.meetingId),
        ]);
        const referencedMeetings = meetingsList
          .filter((m) => refIds.has(m.id))
          .map((m) => {
            const links = buildLinks(m);
            return {
              id: m.id,
              meetingId: m.id,
              title: m.title,
              date: m.date,
              duration: m.duration,
              status: m.status,
              url: links.url,
              shareUrl: links.shareUrl,
              isLiveRoom: links.isLiveRoom,
            };
          });

        return jsonResponse({
          answer:
            parsed.answer ||
            "No relevant information found across your saved meetings.",
          referencedMeetings,
          highlights,
        });
      }

      return jsonResponse({ error: "Not found" }, 404);
    } catch (err) {
      return jsonResponse(
        { error: err?.message || "Internal server error" },
        Number(err?.status) || 500
      );
    }
  },
};
