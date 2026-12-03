import { getFirebaseAuthHeaders, postGeminiApi } from "./meetingsApi";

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
  shareEnabled?: boolean;
  shareToken?: string;
  sharedAt?: string;
  actionItems: {
    id: string;
    task: string;
    assignee: string;
    deadline: string;
    completed: boolean;
    uncertain?: boolean;
  }[];
  transcript: {
    id: string;
    speaker: string;
    text: string;
    timestamp: string;
    isSystemNote?: boolean;
    highlighted?: boolean;
    uncertainSpeaker?: boolean;
  }[];
}

export interface ReferencedMeeting {
  id: string;
  meetingId?: string;
  title: string;
  date: string;
  duration?: string;
  status?: string;
  url?: string;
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

export interface AskAcrossMeetingsResponse {
  answer: string;
  referencedMeetings: ReferencedMeeting[];
  highlights: HighlightedEvidence[];
}

export interface AskMeetingsTurn {
  role: "user" | "assistant";
  text: string;
}

function getClientTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function selectTranscriptForContext(transcript: SavedMeeting["transcript"] = []) {
  const spoken = transcript.filter((t) => !t.isSystemNote && t.text?.trim());
  if (spoken.length <= 400) {
    return spoken.map((t) => ({
      id: t.id,
      speaker: t.speaker,
      text: t.text,
      timestamp: t.timestamp,
      highlighted: Boolean(t.highlighted),
      uncertainSpeaker: Boolean(t.uncertainSpeaker),
    }));
  }

  // Always preserve starred highlights plus head & tail context when transcripts are very long
  const head = spoken.slice(0, 140);
  const tail = spoken.slice(-140);
  const headTailIds = new Set([...head.map((t) => t.id), ...tail.map((t) => t.id)]);
  const middleHighlighted = spoken
    .slice(140, -140)
    .filter((t) => t.highlighted && !headTailIds.has(t.id))
    .slice(0, 120);

  return [...head, ...middleHighlighted, ...tail].map((t) => ({
    id: t.id,
    speaker: t.speaker,
    text: t.text,
    timestamp: t.timestamp,
    highlighted: Boolean(t.highlighted),
    uncertainSpeaker: Boolean(t.uncertainSpeaker),
  }));
}

export async function askAcrossMeetingsClient(
  question: string,
  meetings: SavedMeeting[],
  history: AskMeetingsTurn[] = []
): Promise<AskAcrossMeetingsResponse> {
  const headers = await getFirebaseAuthHeaders();
  const compactMeetings = meetings.map((m) => ({
    id: m.id,
    title: m.title,
    date: m.date,
    duration: m.duration,
    captureSource: m.captureSource,
    status: m.status,
    sentiment: m.sentiment,
    createdAtMs: m.createdAtMs,
    participants: m.participants,
    summary: m.summary,
    keyTopics: m.keyTopics,
    keyPoints: m.keyPoints,
    decisions: m.decisions,
    unresolvedQuestions: m.unresolvedQuestions,
    uncertainties: m.uncertainties,
    shareEnabled: m.shareEnabled,
    shareToken: m.shareToken,
    sharedAt: m.sharedAt,
    actionItems: m.actionItems,
    transcript: selectTranscriptForContext(m.transcript || []),
  }));

  const data = await postGeminiApi<{
    answer?: string;
    referencedMeetings?: ReferencedMeeting[];
    highlights?: HighlightedEvidence[];
  }>(
    "/api/gemini/ask-meetings",
    headers,
    {
      question,
      meetings: compactMeetings,
      history,
      currentDateTimeIso: new Date().toISOString(),
      timeZone: getClientTimeZone(),
    },
    "Unable to query saved meetings."
  );

  return {
    answer: data.answer || "No answer returned.",
    referencedMeetings: Array.isArray(data.referencedMeetings)
      ? data.referencedMeetings
      : [],
    highlights: Array.isArray(data.highlights) ? data.highlights : [],
  };
}
