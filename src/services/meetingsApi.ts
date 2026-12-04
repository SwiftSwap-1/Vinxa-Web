import { auth, db } from "../lib/firebase";
import { fetchSharedMeetingFromFirestore } from "./firestoreMeetings";
import {
  ensureBackendMode,
  isStaticBackendHost,
  isStaticHostResponse,
  markStaticBackendHost,
  parseJsonResponse,
  postGeminiApi,
} from "../utils/httpUtils";
import type {
  MeetingRecord,
  SearchResultItem,
  SearchSnippetMatch,
} from "../types/meeting";

export { parseJsonResponse, postGeminiApi };

function generateClientShareToken(): string {
  const bytes = new Uint8Array(18);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function buildLocalExcerpt(text: string, qLower: string): string {
  const idx = text.toLowerCase().indexOf(qLower);
  if (idx === -1) return text.slice(0, 140);
  const start = Math.max(0, idx - 45);
  const end = Math.min(text.length, idx + qLower.length + 75);
  return `${start > 0 ? "..." : ""}${text.slice(start, end)}${end < text.length ? "..." : ""}`;
}

export function searchMeetingsLocally(
  meetings: MeetingRecord[],
  query: string,
  sentiment = "All"
): SearchResultItem[] {
  const qLower = query.trim().toLowerCase();
  const sentimentFilter = sentiment.trim().toLowerCase();
  const results: SearchResultItem[] = [];

  for (const meeting of meetings) {
    if (
      sentimentFilter &&
      sentimentFilter !== "all" &&
      (meeting.sentiment || "").toLowerCase() !== sentimentFilter
    ) {
      continue;
    }

    if (!qLower) {
      results.push({ meeting, matchCount: 0, matches: [] });
      continue;
    }

    const matches: SearchSnippetMatch[] = [];
    if ((meeting.title || "").toLowerCase().includes(qLower)) {
      matches.push({ field: "title", excerpt: meeting.title });
    }
    if ((meeting.summary || "").toLowerCase().includes(qLower)) {
      matches.push({ field: "summary", excerpt: buildLocalExcerpt(meeting.summary, qLower) });
    }
    for (const topic of meeting.keyTopics || []) {
      if (topic.toLowerCase().includes(qLower)) {
        matches.push({ field: "topic", excerpt: topic });
      }
    }
    for (const dec of meeting.decisions || []) {
      if (dec.toLowerCase().includes(qLower)) {
        matches.push({ field: "decision", excerpt: buildLocalExcerpt(dec, qLower) });
      }
    }
    for (const act of meeting.actionItems || []) {
      const combined = `${act.task} ${act.assignee} ${act.deadline}`.toLowerCase();
      if (combined.includes(qLower)) {
        matches.push({
          field: "action_item",
          excerpt: `${act.task} (@${act.assignee}, due ${act.deadline})`,
        });
      }
    }
    for (const utt of meeting.transcript || []) {
      if (
        (utt.speaker || "").toLowerCase().includes(qLower) ||
        (utt.text || "").toLowerCase().includes(qLower)
      ) {
        matches.push({
          field: "transcript",
          speaker: utt.speaker,
          timestamp: utt.timestamp,
          excerpt: buildLocalExcerpt(utt.text || "", qLower),
        });
      }
    }
    if (matches.length > 0) {
      results.push({
        meeting,
        matchCount: matches.length,
        matches: matches.slice(0, 8),
      });
    }
  }
  return results;
}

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
  if ((await ensureBackendMode()) === "static" || isStaticBackendHost()) return;
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await fetch("/api/meetings/sync", {
      method: "POST",
      headers,
      body: JSON.stringify({ meetings }),
    });
    if (res.status === 405 || res.status === 404) {
      markStaticBackendHost();
    }
  } catch {
    // Non-blocking background index sync
  }
}

export async function fetchMeetingByIdApi(
  meetingId: string
): Promise<{ meeting: MeetingRecord | null; redirectedMeetingId?: string }> {
  if (!auth?.currentUser) {
    return { meeting: null };
  }
  if ((await ensureBackendMode()) === "static" || isStaticBackendHost()) {
    return { meeting: null };
  }
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await fetch(`/api/meetings/${encodeURIComponent(meetingId)}`, {
      method: "GET",
      headers,
    });
    const rawText = await res.text();
    if (res.status === 405 || isStaticHostResponse(res.status, rawText)) {
      if (res.status === 405 || rawText.trim().startsWith("<")) {
        markStaticBackendHost();
      }
      return { meeting: null };
    }
    if (!res.ok) {
      return { meeting: null };
    }
    const data = JSON.parse(rawText) as {
      meeting?: MeetingRecord;
      redirectedMeetingId?: string;
    };
    return {
      meeting: data?.meeting || null,
      redirectedMeetingId: data?.redirectedMeetingId,
    };
  } catch {
    return { meeting: null };
  }
}

export async function finalizeRoomServerApi(
  roomId: string,
  meeting: MeetingRecord
): Promise<void> {
  if (!auth?.currentUser) return;
  if ((await ensureBackendMode()) === "static" || isStaticBackendHost()) return;
  try {
    const headers = await getFirebaseAuthHeaders();
    const res = await fetch("/api/meetings/finalize-room", {
      method: "POST",
      headers,
      body: JSON.stringify({ roomId, meeting }),
    });
    if (res.status === 405 || res.status === 404) {
      markStaticBackendHost();
    }
  } catch {
    // Non-blocking server cleanup
  }
}

export async function searchMeetingsApi(
  query: string,
  sentiment = "All",
  fallbackMeetings: MeetingRecord[] = []
): Promise<SearchResultItem[]> {
  if ((await ensureBackendMode()) === "static" || isStaticBackendHost()) {
    return searchMeetingsLocally(fallbackMeetings, query, sentiment);
  }
  const headers = await getFirebaseAuthHeaders();
  const params = new URLSearchParams({
    q: query,
    sentiment,
  });
  const res = await fetch(`/api/meetings/search?${params.toString()}`, {
    method: "GET",
    headers,
  });
  const rawText = await res.text();
  if (isStaticHostResponse(res.status, rawText)) {
    markStaticBackendHost();
    return searchMeetingsLocally(fallbackMeetings, query, sentiment);
  }
  const data = await parseJsonResponse<{ results?: SearchResultItem[] }>(
    new Response(rawText, { status: res.status }),
    "Search failed."
  );
  return Array.isArray(data.results) ? data.results : [];
}

export async function listSharedMeetingsApi(
  fallbackMeetings: MeetingRecord[] = []
): Promise<MeetingRecord[]> {
  if ((await ensureBackendMode()) === "static" || isStaticBackendHost()) {
    return fallbackMeetings.filter((m) => m.shareEnabled && m.shareToken);
  }
  const headers = await getFirebaseAuthHeaders();
  const res = await fetch("/api/meetings/shared", {
    method: "GET",
    headers,
  });
  const rawText = await res.text();
  if (isStaticHostResponse(res.status, rawText)) {
    markStaticBackendHost();
    return fallbackMeetings.filter((m) => m.shareEnabled && m.shareToken);
  }
  const data = await parseJsonResponse<{ meetings?: MeetingRecord[] }>(
    new Response(rawText, { status: res.status }),
    "Unable to fetch shared notes."
  );
  return Array.isArray(data.meetings) ? data.meetings : [];
}

export async function enableMeetingShareApi(
  meeting: MeetingRecord
): Promise<{
  token: string;
  sharedAt: string;
  meeting: MeetingRecord;
  usedFallback?: boolean;
}> {
  const buildClientShareResult = () => {
    const token = meeting.shareToken || generateClientShareToken();
    const sharedAt = meeting.sharedAt || new Date().toISOString();
    return {
      token,
      sharedAt,
      usedFallback: true,
      meeting: {
        ...meeting,
        shareEnabled: true,
        shareToken: token,
        sharedAt,
      },
    };
  };

  // Database-first when Firestore is configured: never block on /api/* HTTP 405
  if (db && auth?.currentUser) {
    const result = buildClientShareResult();
    if (!isStaticBackendHost()) {
      void getFirebaseAuthHeaders()
        .then((headers) =>
          fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/share`, {
            method: "POST",
            headers,
            body: JSON.stringify({ meeting: result.meeting }),
          }).then((res) => {
            if (res.status === 405 || res.status === 404) {
              markStaticBackendHost();
            }
          })
        )
        .catch(() => {});
    }
    return result;
  }

  if (isStaticBackendHost()) {
    return buildClientShareResult();
  }

  await syncMeetingsToServer([meeting]).catch(() => {});
  if (isStaticBackendHost()) {
    return buildClientShareResult();
  }

  const headers = await getFirebaseAuthHeaders();
  try {
    const res = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/share`, {
      method: "POST",
      headers,
      body: JSON.stringify({ meeting }),
    });
    const rawText = await res.text();
    if (isStaticHostResponse(res.status, rawText)) {
      markStaticBackendHost();
      return buildClientShareResult();
    }
    return parseJsonResponse<{ token: string; sharedAt: string; meeting: MeetingRecord }>(
      new Response(rawText, { status: res.status }),
      "Unable to create share link."
    );
  } catch (err: any) {
    if (err instanceof TypeError || /failed to fetch/i.test(String(err?.message || ""))) {
      return buildClientShareResult();
    }
    throw err;
  }
}

export async function revokeMeetingShareApi(
  meetingId: string,
  existingMeeting?: MeetingRecord
): Promise<{ meeting: MeetingRecord; usedFallback?: boolean }> {
  const buildClientRevokeResult = () => ({
    usedFallback: true,
    meeting: {
      ...(existingMeeting || {
        id: meetingId,
        title: "Meeting Notes",
        date: "",
        duration: "0m 00s",
        participants: [],
        transcript: [],
        summary: "",
        keyTopics: [],
        decisions: [],
        actionItems: [],
        sentiment: "Informational",
      }),
      shareEnabled: false,
      shareToken: "",
      sharedAt: "",
    } as MeetingRecord,
  });

  // Database-first when Firestore is configured: never block on /api/* HTTP 405
  if (db && auth?.currentUser) {
    const result = buildClientRevokeResult();
    if (!isStaticBackendHost()) {
      void getFirebaseAuthHeaders()
        .then((headers) =>
          fetch(`/api/meetings/${encodeURIComponent(meetingId)}/share`, {
            method: "DELETE",
            headers,
          }).then((res) => {
            if (res.status === 405 || res.status === 404) {
              markStaticBackendHost();
            }
          })
        )
        .catch(() => {});
    }
    return result;
  }

  if (isStaticBackendHost()) {
    return buildClientRevokeResult();
  }

  const headers = await getFirebaseAuthHeaders();
  try {
    const res = await fetch(`/api/meetings/${encodeURIComponent(meetingId)}/share`, {
      method: "DELETE",
      headers,
    });
    const rawText = await res.text();
    if (isStaticHostResponse(res.status, rawText)) {
      markStaticBackendHost();
      return buildClientRevokeResult();
    }
    return parseJsonResponse<{ meeting: MeetingRecord }>(
      new Response(rawText, { status: res.status }),
      "Unable to revoke share link."
    );
  } catch (err: any) {
    if (err instanceof TypeError || /failed to fetch/i.test(String(err?.message || ""))) {
      return buildClientRevokeResult();
    }
    throw err;
  }
}

export async function deleteMeetingServerApi(meetingId: string): Promise<void> {
  if (!auth?.currentUser) return;
  if ((await ensureBackendMode()) === "static" || isStaticBackendHost()) return;
  const headers = await getFirebaseAuthHeaders();
  const res = await fetch(`/api/meetings/${encodeURIComponent(meetingId)}`, {
    method: "DELETE",
    headers,
  });
  if (res.status === 405 || res.status === 404) {
    markStaticBackendHost();
  }
}

export async function deleteAllMeetingsServerApi(): Promise<void> {
  if (!auth?.currentUser) return;
  if ((await ensureBackendMode()) === "static" || isStaticBackendHost()) return;
  const headers = await getFirebaseAuthHeaders();
  const res = await fetch("/api/meetings", {
    method: "DELETE",
    headers,
  });
  if (res.status === 405 || res.status === 404) {
    markStaticBackendHost();
  }
}

export async function fetchSharedMeetingByTokenApi(
  token: string
): Promise<MeetingRecord> {
  const fsMeeting = await fetchSharedMeetingFromFirestore(token);
  if (fsMeeting) {
    return fsMeeting;
  }

  if ((await ensureBackendMode()) === "static" || isStaticBackendHost()) {
    throw new Error("This shared meeting note is unavailable or has been revoked.");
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
