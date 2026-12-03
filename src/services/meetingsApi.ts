import { auth } from "../lib/firebase";
import { fetchSharedMeetingFromFirestore } from "./firestoreMeetings";
import { parseJsonResponse, postGeminiApi } from "../utils/httpUtils";
import type { MeetingRecord, SearchResultItem } from "../types/meeting";

export { parseJsonResponse, postGeminiApi };

export async function getFirebaseAuthHeaders(): Promise<Record<string, string>> {
  const user = auth?.currentUser;
  if (!user) {
    throw new Error("Sign in required.");
  }
  const token = await user.getIdToken();
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
}

export async function syncMeetingsToServer(meetings: MeetingRecord[]): Promise<void> {
  if (!auth?.currentUser || meetings.length === 0) return;
  try {
    const headers = await getFirebaseAuthHeaders();
    await fetch("/api/meetings/sync", {
      method: "POST",
      headers,
      body: JSON.stringify({ meetings }),
    });
  } catch {
    // Non-blocking background index sync
  }
}

export async function searchMeetingsApi(
  query: string,
  sentiment = "All"
): Promise<SearchResultItem[]> {
  const headers = await getFirebaseAuthHeaders();
  const params = new URLSearchParams({
    q: query,
    sentiment,
  });
  const res = await fetch(`/api/meetings/search?${params.toString()}`, {
    method: "GET",
    headers,
  });
  const data = await parseJsonResponse<{ results?: SearchResultItem[] }>(
    res,
    "Search failed."
  );
  return Array.isArray(data.results) ? data.results : [];
}

export async function listSharedMeetingsApi(): Promise<MeetingRecord[]> {
  const headers = await getFirebaseAuthHeaders();
  const res = await fetch("/api/meetings/shared", {
    method: "GET",
    headers,
  });
  const data = await parseJsonResponse<{ meetings?: MeetingRecord[] }>(
    res,
    "Unable to fetch shared notes."
  );
  return Array.isArray(data.meetings) ? data.meetings : [];
}

export async function enableMeetingShareApi(
  meeting: MeetingRecord
): Promise<{ token: string; sharedAt: string; meeting: MeetingRecord }> {
  await syncMeetingsToServer([meeting]).catch(() => {});
  const headers = await getFirebaseAuthHeaders();
  const res = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/share`, {
    method: "POST",
    headers,
    body: JSON.stringify({ meeting }),
  });
  return parseJsonResponse<{ token: string; sharedAt: string; meeting: MeetingRecord }>(
    res,
    "Unable to create share link."
  );
}

export async function revokeMeetingShareApi(
  meetingId: string
): Promise<{ meeting: MeetingRecord }> {
  const headers = await getFirebaseAuthHeaders();
  const res = await fetch(`/api/meetings/${encodeURIComponent(meetingId)}/share`, {
    method: "DELETE",
    headers,
  });
  return parseJsonResponse<{ meeting: MeetingRecord }>(
    res,
    "Unable to revoke share link."
  );
}

export async function deleteMeetingServerApi(meetingId: string): Promise<void> {
  if (!auth?.currentUser) return;
  const headers = await getFirebaseAuthHeaders();
  await fetch(`/api/meetings/${encodeURIComponent(meetingId)}`, {
    method: "DELETE",
    headers,
  });
}

export async function deleteAllMeetingsServerApi(): Promise<void> {
  if (!auth?.currentUser) return;
  const headers = await getFirebaseAuthHeaders();
  await fetch("/api/meetings", {
    method: "DELETE",
    headers,
  });
}

export async function fetchSharedMeetingByTokenApi(
  token: string
): Promise<MeetingRecord> {
  const fsMeeting = await fetchSharedMeetingFromFirestore(token);
  if (fsMeeting) {
    return fsMeeting;
  }

  const res = await fetch(`/api/shared/${encodeURIComponent(token)}`);
  const data = await parseJsonResponse<{ meeting?: MeetingRecord }>(
    res,
    "This shared meeting note is unavailable or has been revoked."
  );
  if (!data?.meeting) {
    throw new Error("This shared meeting note is unavailable or has been revoked.");
  }
  return data.meeting;
}
