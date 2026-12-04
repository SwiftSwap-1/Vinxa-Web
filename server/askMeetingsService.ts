import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export interface SavedMeetingTranscriptItem {
  id: string;
  speaker: string;
  text: string;
  originalText?: string;
  englishText?: string;
  detectedLanguage?: string;
  timestamp: string;
  isSystemNote?: boolean;
  highlighted?: boolean;
  uncertainSpeaker?: boolean;
}

function formatSavedUtteranceText(t: SavedMeetingTranscriptItem): string {
  const orig = (t.originalText || t.text || "").trim();
  const eng = (t.englishText || "").trim();
  const lang = t.detectedLanguage ? ` [${t.detectedLanguage}]` : "";
  if (eng && orig && eng.toLowerCase() !== orig.toLowerCase()) {
    return `${lang ? `${lang.trim()} ` : ""}${orig} (EN: ${eng})`;
  }
  return `${lang ? `${lang.trim()} ` : ""}${orig}`;
}

export interface SavedMeetingActionItem {
  id: string;
  task: string;
  assignee: string;
  role?: string;
  assignedBy?: string;
  assignedAt?: string;
  deadline: string;
  deadlineAt?: string;
  completed: boolean;
  completedAt?: string;
  uncertain?: boolean;
}

export interface SavedMeeting {
  id: string;
  title: string;
  date: string;
  duration?: string;
  captureSource?: string;
  status?: string;
  sentiment?: string;
  createdAtMs?: number;
  participants?: string[];
  summary: string;
  keyTopics?: string[];
  keyPoints?: string[];
  decisions: string[];
  unresolvedQuestions?: string[];
  uncertainties?: string[];
  actionItems: SavedMeetingActionItem[];
  transcript: SavedMeetingTranscriptItem[];
  shareEnabled?: boolean;
  shareToken?: string;
  sharedAt?: string;
}

export interface ReferencedMeeting {
  id: string;
  meetingId: string;
  title: string;
  date: string;
  duration?: string;
  status?: string;
  url: string;
  shareUrl?: string;
  isLiveRoom?: boolean;
}

export type HighlightCategory =
  | "highlight"
  | "decision"
  | "action_item"
  | "key_point"
  | "question"
  | "transcript"
  | "summary";

export interface HighlightedEvidence {
  meetingId: string;
  meetingTitle: string;
  date: string;
  timestamp?: string;
  speaker?: string;
  category: HighlightCategory;
  quote: string;
  explanation?: string;
  url: string;
  shareUrl?: string;
  isLiveRoom?: boolean;
}

export interface AskAcrossMeetingsResult {
  answer: string;
  referencedMeetings: ReferencedMeeting[];
  highlights: HighlightedEvidence[];
}

export interface ConversationTurn {
  role: "user" | "assistant";
  text: string;
}

export interface AskAcrossMeetingsOptions {
  currentDateTimeIso?: string;
  timeZone?: string;
  origin?: string;
}

function extractReadableError(err: any): string {
  const raw = String(err?.message || "").trim();
  if (!raw) {
    return "Unable to reach the meeting intelligence service right now. Please try again.";
  }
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

function resolveSafeTimeZone(tz?: string): string {
  const candidate = (tz || "").trim();
  if (candidate) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date());
      return candidate;
    } catch {
      // Invalid IANA timezone string; fallback below
    }
  }
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function getIsoDateInTimeZone(ms: number, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(ms));
    const y = parts.find((p) => p.type === "year")?.value || "1970";
    const m = parts.find((p) => p.type === "month")?.value || "01";
    const d = parts.find((p) => p.type === "day")?.value || "01";
    return `${y}-${m}-${d}`;
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

function formatReadableDateTime(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

function parseMeetingTimestampMs(m: SavedMeeting): number | null {
  if (typeof m.createdAtMs === "number" && Number.isFinite(m.createdAtMs) && m.createdAtMs > 0) {
    return m.createdAtMs;
  }
  if (m.date) {
    const parsed = Date.parse(m.date);
    if (!Number.isNaN(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

function computeRelativeDayLabel(meetingMs: number, nowMs: number, timeZone: string): string {
  const meetingIso = getIsoDateInTimeZone(meetingMs, timeZone);
  const nowIso = getIsoDateInTimeZone(nowMs, timeZone);
  if (meetingIso === nowIso) return "Today";

  const dayMs = 24 * 60 * 60 * 1000;
  const meetingUtc = Date.parse(`${meetingIso}T00:00:00Z`);
  const nowUtc = Date.parse(`${nowIso}T00:00:00Z`);
  const diffDays = Math.round((nowUtc - meetingUtc) / dayMs);
  if (diffDays === 1) return "Yesterday";
  if (diffDays > 1 && diffDays <= 30) return `${diffDays} days ago`;
  return meetingIso;
}

export function buildMeetingLinks(
  m: Pick<SavedMeeting, "id" | "status" | "shareEnabled" | "shareToken">,
  origin?: string,
  timestamp?: string
): { url: string; shareUrl?: string; isLiveRoom: boolean } {
  const isLiveRoom = Boolean(m.status === "processing" && m.id.startsWith("room-"));
  const basePath = isLiveRoom
    ? `/room/${encodeURIComponent(m.id)}`
    : `/review/${encodeURIComponent(m.id)}`;
  const cleanTs = (timestamp || "").trim();
  const pathWithTs =
    !isLiveRoom && cleanTs ? `${basePath}?ts=${encodeURIComponent(cleanTs)}` : basePath;
  const cleanOrigin = (origin || "").trim().replace(/\/+$/, "");
  const url = cleanOrigin ? `${cleanOrigin}${pathWithTs}` : pathWithTs;

  const sharePath =
    m.shareEnabled && m.shareToken ? `/shared/${encodeURIComponent(m.shareToken)}` : undefined;
  const shareUrl = sharePath ? (cleanOrigin ? `${cleanOrigin}${sharePath}` : sharePath) : undefined;

  return { url, shareUrl, isLiveRoom };
}

export function mergeMeetingArchives(
  clientMeetings: SavedMeeting[],
  serverMeetings: SavedMeeting[]
): SavedMeeting[] {
  const map = new Map<string, SavedMeeting>();

  for (const srv of serverMeetings || []) {
    if (srv?.id) map.set(srv.id, srv);
  }

  for (const cli of clientMeetings || []) {
    if (!cli?.id) continue;
    const prev = map.get(cli.id);
    if (!prev) {
      map.set(cli.id, cli);
      continue;
    }

    const cliTranscript = Array.isArray(cli.transcript) ? cli.transcript : [];
    const srvTranscript = Array.isArray(prev.transcript) ? prev.transcript : [];
    const bestTranscript = cliTranscript.length >= srvTranscript.length ? cliTranscript : srvTranscript;

    const pickNonEmptyArray = <T,>(a?: T[], b?: T[]): T[] =>
      Array.isArray(a) && a.length > 0 ? a : Array.isArray(b) ? b : [];

    map.set(cli.id, {
      ...prev,
      ...cli,
      title: cli.title || prev.title,
      date: cli.date || prev.date,
      duration: cli.duration || prev.duration,
      createdAtMs: cli.createdAtMs || prev.createdAtMs,
      participants: pickNonEmptyArray(cli.participants, prev.participants),
      summary: (cli.summary || "").trim().length >= (prev.summary || "").trim().length
        ? cli.summary
        : prev.summary,
      keyTopics: pickNonEmptyArray(cli.keyTopics, prev.keyTopics),
      keyPoints: pickNonEmptyArray(cli.keyPoints, prev.keyPoints),
      decisions: pickNonEmptyArray(cli.decisions, prev.decisions),
      unresolvedQuestions: pickNonEmptyArray(cli.unresolvedQuestions, prev.unresolvedQuestions),
      uncertainties: pickNonEmptyArray(cli.uncertainties, prev.uncertainties),
      actionItems: pickNonEmptyArray(cli.actionItems, prev.actionItems),
      transcript: bestTranscript,
      shareEnabled: typeof prev.shareEnabled === "boolean" ? prev.shareEnabled : cli.shareEnabled,
      shareToken: prev.shareToken || cli.shareToken,
      sharedAt: prev.sharedAt || cli.sharedAt,
    });
  }

  return Array.from(map.values()).sort(
    (a, b) => (parseMeetingTimestampMs(b) || 0) - (parseMeetingTimestampMs(a) || 0)
  );
}

const STOP_WORDS = new Set([
  "what", "when", "where", "which", "who", "whom", "whose", "why", "how",
  "the", "and", "for", "with", "that", "this", "from", "into", "about",
  "have", "has", "had", "was", "were", "are", "been", "being", "will",
  "would", "could", "should", "can", "did", "does", "all", "any", "some",
  "kya", "hua", "hui", "hue", "hai", "hain", "tha", "the", "thi", "aur",
  "mein", "me", "ko", "ka", "ki", "ke", "se", "par", "pe", "bhi", "jo",
  "kisi", "kis", "kaun", "kab", "kaha", "kyu", "kyun", "kaise", "uska",
  "uske", "uski", "wale", "wala", "wali", "batao", "bata", "samjhao",
  "meeting", "meetings", "notes", "note", "link", "highlight", "karo", "do",
]);

function extractSearchTerms(question: string): string[] {
  return Array.from(
    new Set(
      question
        .toLowerCase()
        .replace(/[^a-z0-9\u0900-\u097f:\-/\s]/gi, " ")
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && !STOP_WORDS.has(t))
    )
  );
}

function scoreMeetingRelevance(
  m: SavedMeeting,
  terms: string[],
  questionLower: string,
  nowMs: number,
  timeZone: string,
  indexFromNewest: number
): number {
  let score = Math.max(0, 20 - indexFromNewest * 1.5);
  const tsMs = parseMeetingTimestampMs(m);

  // Boost today / yesterday / live / weekday matches
  if (m.status === "processing" && m.id.startsWith("room-")) {
    score += 18;
  }

  if (tsMs) {
    const rel = computeRelativeDayLabel(tsMs, nowMs, timeZone).toLowerCase();
    const readable = formatReadableDateTime(tsMs, timeZone).toLowerCase();
    const iso = getIsoDateInTimeZone(tsMs, timeZone).toLowerCase();

    if (
      (questionLower.includes("today") || questionLower.includes("aaj") || questionLower.includes("abhi")) &&
      rel === "today"
    ) {
      score += 80;
    }
    if (
      (questionLower.includes("yesterday") || questionLower.includes("kal")) &&
      rel === "yesterday"
    ) {
      score += 75;
    }
    for (const term of terms) {
      if (readable.includes(term) || iso.includes(term) || (m.date || "").toLowerCase().includes(term)) {
        score += 30;
      }
    }
  }

  const metaHaystack = [
    m.title,
    m.date,
    m.summary,
    m.sentiment,
    ...(m.participants || []),
    ...(m.keyTopics || []),
    ...(m.keyPoints || []),
    ...(m.decisions || []),
    ...(m.unresolvedQuestions || []),
    ...(m.uncertainties || []),
    ...(m.actionItems || []).map((a) => `${a.task} ${a.assignee} ${a.deadline}`),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  for (const term of terms) {
    if (metaHaystack.includes(term)) score += 16;
  }

  for (const utt of m.transcript || []) {
    if (utt.isSystemNote || !utt.text) continue;
    if (utt.highlighted) score += 2;
    const line = `${utt.timestamp} ${utt.speaker} ${utt.originalText || utt.text} ${utt.englishText || ""} ${utt.detectedLanguage || ""}`.toLowerCase();
    for (const term of terms) {
      if (line.includes(term)) score += 10;
    }
  }

  return score;
}

function formatMeetingContextBlocks(
  meetings: SavedMeeting[],
  question: string,
  nowMs: number,
  timeZone: string,
  origin?: string
): string {
  const terms = extractSearchTerms(question);
  const qLower = question.toLowerCase();

  const ranked = meetings
    .map((m, idx) => ({
      meeting: m,
      originalIndex: idx,
      score: scoreMeetingRelevance(m, terms, qLower, nowMs, timeZone, idx),
    }))
    .sort((a, b) => b.score - a.score || a.originalIndex - b.originalIndex);

  // Full transcripts for top 20 most relevant/recent meetings; highlighted & matched excerpts for older/remaining ones
  const fullTranscriptSet = new Set(ranked.slice(0, 20).map((r) => r.meeting.id));

  return ranked
    .map(({ meeting: m }, idx) => {
      const links = buildMeetingLinks(m, origin);
      const tsMs = parseMeetingTimestampMs(m);
      const isoDate = tsMs ? getIsoDateInTimeZone(tsMs, timeZone) : m.date || "Unknown";
      const readableDateTime = tsMs ? formatReadableDateTime(tsMs, timeZone) : m.date || "Unknown";
      const relativeDay = tsMs ? computeRelativeDayLabel(tsMs, nowMs, timeZone) : "";

      const keyTopicsText =
        m.keyTopics && m.keyTopics.length > 0 ? m.keyTopics.join(", ") : "None recorded";

      const keyPointsText =
        m.keyPoints && m.keyPoints.length > 0
          ? m.keyPoints.map((p, i) => `  ${i + 1}. ${p}`).join("\n")
          : "  None recorded";

      const decisionsText =
        m.decisions && m.decisions.length > 0
          ? m.decisions.map((d, i) => `  ${i + 1}. ${d}`).join("\n")
          : "  None recorded";

      const questionsText =
        m.unresolvedQuestions && m.unresolvedQuestions.length > 0
          ? m.unresolvedQuestions.map((q, i) => `  ${i + 1}. ${q}`).join("\n")
          : "  None recorded";

      const uncertaintiesText =
        m.uncertainties && m.uncertainties.length > 0
          ? m.uncertainties.map((u, i) => `  ${i + 1}. ${u}`).join("\n")
          : "  None recorded";

      const actionItemsText =
        m.actionItems && m.actionItems.length > 0
          ? m.actionItems
              .map(
                (a) =>
                  `  - [${a.completed ? "Completed" : "Open"}${a.uncertain ? ", Uncertain details" : ""}] ${a.task} (Role: ${a.role || "Not specified"}, Assignee: ${a.assignee}, Assigned by: ${a.assignedBy || "Meeting Host"}${a.assignedAt ? `, Assigned at: ${a.assignedAt}` : ""}, Due: ${a.deadline}${a.deadlineAt ? ` [${a.deadlineAt}]` : ""})`
              )
              .join("\n")
          : "  None recorded";

      const spokenEntries = (m.transcript || []).filter((t) => !t.isSystemNote && t.text?.trim());
      const highlightedEntries = spokenEntries.filter((t) => t.highlighted);

      let transcriptBlock = "  No spoken entries recorded.";
      if (spokenEntries.length > 0) {
        if (fullTranscriptSet.has(m.id)) {
          const capped =
            spokenEntries.length <= 400
              ? spokenEntries
              : [
                  ...spokenEntries.slice(0, 120),
                  ...spokenEntries
                    .slice(120, -120)
                    .filter((t) => {
                      if (t.highlighted) return true;
                      const hay = `${t.timestamp} ${t.speaker} ${t.originalText || t.text} ${t.englishText || ""}`.toLowerCase();
                      return terms.some((term) => hay.includes(term));
                    })
                    .slice(0, 160),
                  ...spokenEntries.slice(-120),
                ];
          transcriptBlock = capped
            .map(
              (t) =>
                `  [${t.timestamp}]${t.highlighted ? " [HIGHLIGHTED ★]" : ""}${
                  t.uncertainSpeaker ? " [UNCERTAIN SPEAKER]" : ""
                } ${t.speaker}: ${formatSavedUtteranceText(t)}`
            )
            .join("\n");
        } else {
          // For distant meetings beyond top-20 full transcript budget, still include highlighted & term-matched lines
          const salient = spokenEntries.filter((t) => {
            if (t.highlighted) return true;
            const hay = `${t.timestamp} ${t.speaker} ${t.originalText || t.text} ${t.englishText || ""}`.toLowerCase();
            return terms.some((term) => hay.includes(term));
          });
          transcriptBlock =
            salient.length > 0
              ? salient
                  .slice(0, 40)
                  .map(
                    (t) =>
                      `  [${t.timestamp}]${t.highlighted ? " [HIGHLIGHTED ★]" : ""} ${t.speaker}: ${formatSavedUtteranceText(t)}`
                  )
                  .join("\n")
              : `  (${spokenEntries.length} transcript turns archived; summarized above)`;
        }
      }

      const highlightedSummaryLines =
        highlightedEntries.length > 0
          ? highlightedEntries
              .map((t) => `  - ★ [${t.timestamp}] ${t.speaker}: "${formatSavedUtteranceText(t)}"`)
              .join("\n")
          : "  None starred";

      return `[MEETING #${idx + 1}${links.isLiveRoom ? " — LIVE ACTIVE ROOM" : ""}]
ID: ${m.id}
Title: ${m.title}
Status: ${links.isLiveRoom ? "Live / In Progress" : m.status || "Completed"}
Display Date: ${m.date}
ISO Date: ${isoDate}
Full Day & Local Time: ${readableDateTime}${relativeDay ? ` (${relativeDay})` : ""}
Duration: ${m.duration || "N/A"}
Capture Source: ${m.captureSource === "tab" ? "Browser Tab Audio" : m.captureSource === "microphone" ? "Microphone" : m.captureSource || "N/A"}
Tone / Sentiment: ${m.sentiment || "N/A"}
Workspace Link: ${links.url}${links.shareUrl ? `\nPublic Shared Link: ${links.shareUrl}` : ""}
Participants: ${m.participants && m.participants.length > 0 ? m.participants.join(", ") : "N/A"}
Key Topics: ${keyTopicsText}
Summary: ${m.summary || "No summary recorded."}
Key Points:
${keyPointsText}
Confirmed Decisions:
${decisionsText}
Action Items:
${actionItemsText}
Unresolved Questions:
${questionsText}
Uncertainties & Risks:
${uncertaintiesText}
Starred / Highlighted Transcript Moments:
${highlightedSummaryLines}
Transcript:
${transcriptBlock}
[/MEETING #${idx + 1}]`;
    })
    .join("\n\n");
}

const VALID_CATEGORIES = new Set<HighlightCategory>([
  "highlight",
  "decision",
  "action_item",
  "key_point",
  "question",
  "transcript",
  "summary",
]);

export async function askAcrossMeetings(
  question: string,
  meetings: SavedMeeting[],
  history: ConversationTurn[] = [],
  options: AskAcrossMeetingsOptions = {}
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
        "You don't have any saved meetings yet. Start or save a meeting first, then ask anything across your archive.",
      referencedMeetings: [],
      highlights: [],
    };
  }

  const ai = getGenAIClient();
  const timeZone = resolveSafeTimeZone(options.timeZone);
  const parsedNow = options.currentDateTimeIso ? Date.parse(options.currentDateTimeIso) : NaN;
  const nowMs = !Number.isNaN(parsedNow) ? parsedNow : Date.now();
  const nowReadable = formatReadableDateTime(nowMs, timeZone);
  const nowIso = getIsoDateInTimeZone(nowMs, timeZone);

  const contextBlocks = formatMeetingContextBlocks(
    meetings,
    cleanQuestion,
    nowMs,
    timeZone,
    options.origin
  );

  const historyBlock =
    Array.isArray(history) && history.length > 0
      ? `Prior Conversation:\n${history
          .slice(-8)
          .map((turn) => `${turn.role === "assistant" ? "Assistant" : "User"}: ${turn.text}`)
          .join("\n")}\n\n`
      : "";

  const prompt = `Current Local Date & Time: ${nowReadable} (ISO: ${nowIso}, Timezone: ${timeZone})
Total Accessible Meetings & Live Rooms: ${meetings.length}

Saved Meeting Records:

${contextBlocks}

${historyBlock}User Question: ${cleanQuestion}`;

  const systemInstruction = `You are Vinxa AI with full read access across the user's saved meetings, live active meeting rooms, transcripts, starred highlights, decisions, key topics, open questions, uncertainties, tasks, timestamps, and meeting links.

Follow these strict rules without exception:
1. Grounding & Accuracy: Answer ONLY using facts explicitly present in the provided Saved Meeting Records above. Never invent facts, speakers, dates, decisions, or tasks.
2. Language & Clarity: Understand English, Hindi, and Hinglish seamlessly. Reply in the SAME language/style the user used (e.g., if the user asks in Hinglish, explain clearly in natural Hinglish; if English, reply in English; if Hindi, reply in Hindi), while keeping exact English meeting titles, timestamps, and verbatim quotes accurate.
3. Date, Day & Time Awareness: Always resolve relative and specific time queries accurately using "Current Local Date & Time" and each meeting's "ISO Date", "Full Day & Local Time", "(Today / Yesterday)", "Duration", and transcript "[MM:SS]" timestamps. If the user asks about a day/date/time (e.g., "aaj", "kal", "Monday", "Dec 3", "1:30 PM", or "at 02:15"), filter to matching meetings/timestamps and list what happened cleanly.
4. Visual Highlighting & Detailed Explanation:
   - Wrap the most important takeaways, decisions, deadlines, dates, and matched phrases inside your "answer" using ==double equals== (for example: ==Pricing tier locked at $29/mo==) and **bold** section labels so key points stand out cleanly.
   - Explain clearly: give context, who said what, why it matters, and exact time/timestamp details.
   - Include the meeting's title, date/time, and exact Workspace Link (and Public Shared Link if available) inline when helpful.
5. Missing Info: If nothing matches that date, time, or topic across the accessible meetings, clearly tell the user what dates/meetings ARE available instead of guessing.
6. Return JSON matching the schema:
   - "answer": structured, well-explained response with ==highlighted key points==, citations, and links.
   - "referencedMeetingIds": array of exact IDs of all meetings referenced or relevant to the answer.
   - "highlights": up to 6 key evidence items from those meetings (prioritizing [HIGHLIGHTED ★] moments, exact transcript timestamps, decisions, and action items) with { meetingId, category, timestamp, speaker, quote, explanation }.`;

  const requestConfig = {
    systemInstruction,
    responseMimeType: "application/json",
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        answer: {
          type: Type.STRING,
          description:
            "Detailed, grounded explanation in the user's language using ==highlight== markers for key takeaways and citing meeting titles, dates, timestamps, and links.",
        },
        referencedMeetingIds: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Exact IDs of the meetings cited or matched in the answer.",
        },
        highlights: {
          type: Type.ARRAY,
          description:
            "Key verbatim quotes, highlighted transcript moments, decisions, or action items supporting the answer.",
          items: {
            type: Type.OBJECT,
            properties: {
              meetingId: { type: Type.STRING },
              category: {
                type: Type.STRING,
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
              timestamp: {
                type: Type.STRING,
                description: "Transcript timestamp like 01:24 if available, otherwise empty string.",
              },
              speaker: {
                type: Type.STRING,
                description: "Speaker or assignee name if known, otherwise empty string.",
              },
              quote: {
                type: Type.STRING,
                description: "Verbatim quote, decision, or task text from the meeting record.",
              },
              explanation: {
                type: Type.STRING,
                description: "Brief explanation of why this moment matters in the user's language.",
              },
            },
            required: ["meetingId", "category", "quote"],
          },
        },
      },
      required: ["answer", "referencedMeetingIds", "highlights"],
    },
  };

  const reasoningModels = [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-4-hydrogen",
  ];

  let response: any;
  let lastErr: any;
  for (let i = 0; i < reasoningModels.length; i++) {
    const model = reasoningModels[i];
    try {
      response = await ai.models.generateContent({
        model,
        contents: prompt,
        config:
          model === "gemini-4-hydrogen"
            ? {
                ...requestConfig,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              }
            : requestConfig,
      });
      lastErr = null;
      break;
    } catch (err: any) {
      lastErr = err;
      const status = err?.status || err?.code;
      const message = String(err?.message || "");
      const shouldFallback =
        status === 404 ||
        status === 429 ||
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        message.includes("NOT_FOUND") ||
        message.includes("not found") ||
        message.includes("UNAVAILABLE") ||
        message.includes("high demand");
      if (!shouldFallback || i === reasoningModels.length - 1) {
        const cleanMsg = extractReadableError(err);
        const wrapped = new Error(cleanMsg) as Error & { status?: number };
        wrapped.status = err?.status || 503;
        throw wrapped;
      }
    }
  }

  if (!response && lastErr) {
    const cleanMsg = extractReadableError(lastErr);
    const wrapped = new Error(cleanMsg) as Error & { status?: number };
    wrapped.status = lastErr?.status || 503;
    throw wrapped;
  }

  const rawText = (response.text || "{}").trim();
  let parsed: {
    answer?: string;
    referencedMeetingIds?: string[];
    highlights?: Array<{
      meetingId?: string;
      category?: string;
      timestamp?: string;
      speaker?: string;
      quote?: string;
      explanation?: string;
    }>;
  } = {};
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const cleaned = rawText.replace(/```json/gi, "").replace(/```/g, "").trim();
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      parsed = { answer: rawText, referencedMeetingIds: [], highlights: [] };
    }
  }

  const answerText =
    (typeof parsed.answer === "string" && parsed.answer.trim()) ||
    "I could not find that information in the saved meeting notes.";

  const meetingMap = new Map<string, SavedMeeting>();
  for (const m of meetings) {
    meetingMap.set(m.id, m);
  }

  const highlights: HighlightedEvidence[] = [];
  const rawHighlights = Array.isArray(parsed.highlights) ? parsed.highlights : [];
  for (const item of rawHighlights.slice(0, 8)) {
    const mid = String(item?.meetingId || "").trim();
    const match = meetingMap.get(mid);
    const quote = String(item?.quote || "").trim();
    if (!match || !quote) continue;

    const rawCat = String(item?.category || "transcript").trim() as HighlightCategory;
    const category: HighlightCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : "transcript";
    const ts = String(item?.timestamp || "").trim() || undefined;
    const speaker = String(item?.speaker || "").trim() || undefined;
    const explanation = String(item?.explanation || "").trim() || undefined;
    const links = buildMeetingLinks(match, options.origin, ts);

    highlights.push({
      meetingId: match.id,
      meetingTitle: match.title,
      date: match.date,
      timestamp: ts,
      speaker,
      category,
      quote,
      explanation,
      url: links.url,
      shareUrl: links.shareUrl,
      isLiveRoom: links.isLiveRoom,
    });
  }

  const rawIds = [
    ...(Array.isArray(parsed.referencedMeetingIds) ? parsed.referencedMeetingIds : []),
    ...highlights.map((h) => h.meetingId),
  ];

  const seen = new Set<string>();
  const referencedMeetings: ReferencedMeeting[] = [];
  for (const id of rawIds) {
    const match = meetingMap.get(String(id));
    if (match && !seen.has(match.id)) {
      seen.add(match.id);
      const links = buildMeetingLinks(match, options.origin);
      referencedMeetings.push({
        id: match.id,
        meetingId: match.id,
        title: match.title,
        date: match.date,
        duration: match.duration,
        status: match.status,
        url: links.url,
        shareUrl: links.shareUrl,
        isLiveRoom: links.isLiveRoom,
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
          const links = buildMeetingLinks(m, options.origin);
          referencedMeetings.push({
            id: m.id,
            meetingId: m.id,
            title: m.title,
            date: m.date,
            duration: m.duration,
            status: m.status,
            url: links.url,
            shareUrl: links.shareUrl,
            isLiveRoom: links.isLiveRoom,
          });
        }
      }
    }
  }

  return {
    answer: answerText,
    referencedMeetings,
    highlights,
  };
}
