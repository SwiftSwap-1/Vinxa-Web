import { getFirebaseAuthHeaders } from "./meetingsApi";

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
  const res = await fetch("/api/gemini/ask-meetings", {
    method: "POST",
    headers,
    body: JSON.stringify({ question, meetings, history }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "Unable to query saved meetings.");
  }

  return {
    answer: data.answer || "No answer returned.",
    referencedMeetings: Array.isArray(data.referencedMeetings)
      ? data.referencedMeetings
      : [],
  };
}
