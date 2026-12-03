import { getFirebaseAuthHeaders, postGeminiApi } from "./meetingsApi";

export interface SavedMeeting {
  id: string;
  title: string;
  date: string;
  duration?: string;
  participants?: string[];
  summary: string;
  decisions: string[];
  actionItems: {
    id: string;
    task: string;
    assignee: string;
    deadline: string;
    completed: boolean;
  }[];
  transcript: {
    id: string;
    speaker: string;
    text: string;
    timestamp: string;
    isSystemNote?: boolean;
  }[];
}

export interface ReferencedMeeting {
  id: string;
  title: string;
  date: string;
}

export interface AskAcrossMeetingsResponse {
  answer: string;
  referencedMeetings: ReferencedMeeting[];
}

export interface AskMeetingsTurn {
  role: "user" | "assistant";
  text: string;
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
    participants: m.participants,
    summary: m.summary,
    decisions: m.decisions,
    actionItems: m.actionItems,
    transcript: (m.transcript || [])
      .filter((t) => !t.isSystemNote && t.text?.trim())
      .slice(0, 250)
      .map((t) => ({
        id: t.id,
        speaker: t.speaker,
        text: t.text,
        timestamp: t.timestamp,
      })),
  }));

  const data = await postGeminiApi<{
    answer?: string;
    referencedMeetings?: ReferencedMeeting[];
  }>(
    "/api/gemini/ask-meetings",
    headers,
    { question, meetings: compactMeetings, history },
    "Unable to query saved meetings."
  );

  return {
    answer: data.answer || "No answer returned.",
    referencedMeetings: Array.isArray(data.referencedMeetings)
      ? data.referencedMeetings
      : [],
  };
}
