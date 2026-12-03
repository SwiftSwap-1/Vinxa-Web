import crypto from "crypto";
import fs from "fs";
import path from "path";
import type {
  MeetingRecord,
  SearchResultItem,
  SearchSnippetMatch,
} from "../src/types/meeting";
import { VINXA_WEB_FIREBASE_CONFIG } from "../src/lib/firebaseWebConfig";

interface StoredMeetingEntry {
  ownerId: string;
  meeting: MeetingRecord;
  updatedAtMs: number;
}

interface StoreFileShape {
  meetings: Record<string, StoredMeetingEntry>; // key: `${ownerId}::${meetingId}`
  shareTokens: Record<string, { ownerId: string; meetingId: string; createdAt: string }>;
  roomRedirects?: Record<string, string>; // key: `${ownerId}::${roomId}` -> finalMeetingId
}

const DATA_DIR = path.resolve(process.cwd(), ".data");
const STORE_PATH = path.join(DATA_DIR, "meetings-store.json");

export function getFirebaseAuthApiKey(): string {
  return (
    process.env.FIREBASE_WEB_API_KEY ||
    process.env.VITE_FIREBASE_API_KEY ||
    VINXA_WEB_FIREBASE_CONFIG.apiKey
  ).trim();
}

const verifiedTokenCache = new Map<
  string,
  { uid: string; email: string; expiresAtMs: number }
>();

let store: StoreFileShape = {
  meetings: {},
  shareTokens: {},
  roomRedirects: {},
};

function loadStoreFromDisk() {
  try {
    if (!fs.existsSync(STORE_PATH)) return;
    const raw = fs.readFileSync(STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<StoreFileShape>;
    if (parsed && typeof parsed === "object") {
      store = {
        meetings: parsed.meetings && typeof parsed.meetings === "object" ? parsed.meetings : {},
        shareTokens:
          parsed.shareTokens && typeof parsed.shareTokens === "object" ? parsed.shareTokens : {},
        roomRedirects:
          parsed.roomRedirects && typeof parsed.roomRedirects === "object"
            ? parsed.roomRedirects
            : {},
      };
    }
  } catch (err) {
    console.warn("Unable to load meetings store, starting clean:", err);
  }
}

function saveStoreToDisk() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), "utf-8");
  } catch (err) {
    console.warn("Unable to persist meetings store:", err);
  }
}

loadStoreFromDisk();

function makeKey(uid: string, meetingId: string): string {
  return `${uid}::${meetingId}`;
}

export async function verifyFirebaseBearerToken(
  authHeader: string | undefined
): Promise<{ uid: string; email: string } | null> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return null;

  const cached = verifiedTokenCache.get(idToken);
  if (cached && cached.expiresAtMs > Date.now()) {
    return { uid: cached.uid, email: cached.email };
  }

  const apiKey = getFirebaseAuthApiKey();
  if (!apiKey) {
    return null;
  }

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string }>;
    };
    const user = data?.users?.[0];
    if (!user?.localId) return null;

    const identity = {
      uid: user.localId,
      email: user.email || "",
      expiresAtMs: Date.now() + 5 * 60 * 1000,
    };
    verifiedTokenCache.set(idToken, identity);
    // Prune cache occasionally
    if (verifiedTokenCache.size > 200) {
      const now = Date.now();
      for (const [k, v] of verifiedTokenCache.entries()) {
        if (v.expiresAtMs <= now) verifiedTokenCache.delete(k);
      }
    }
    return { uid: identity.uid, email: identity.email };
  } catch {
    return null;
  }
}

export function syncMeetingsForUser(uid: string, meetings: MeetingRecord[]) {
  if (!Array.isArray(meetings)) return;

  for (const incoming of meetings) {
    if (!incoming?.id) continue;
    const key = makeKey(uid, incoming.id);
    const existing = store.meetings[key];

    // Preserve authoritative server share state unless explicitly provided
    const shareToken = existing?.meeting.shareToken || incoming.shareToken;
    const shareEnabled =
      typeof existing?.meeting.shareEnabled === "boolean"
        ? existing.meeting.shareEnabled
        : Boolean(incoming.shareEnabled && shareToken);
    const sharedAt = existing?.meeting.sharedAt || incoming.sharedAt;

    store.meetings[key] = {
      ownerId: uid,
      meeting: {
        ...incoming,
        shareEnabled,
        shareToken,
        sharedAt,
      },
      updatedAtMs: Date.now(),
    };
  }
  saveStoreToDisk();
}

export function upsertMeetingForUser(uid: string, meeting: MeetingRecord): MeetingRecord {
  syncMeetingsForUser(uid, [meeting]);
  return store.meetings[makeKey(uid, meeting.id)]?.meeting || meeting;
}

export function listMeetingsForUser(uid: string): MeetingRecord[] {
  return Object.values(store.meetings)
    .filter((entry) => entry.ownerId === uid)
    .map((entry) => entry.meeting)
    .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}

export function getMeetingForUser(
  uid: string,
  meetingId: string
): { meeting: MeetingRecord | null; redirectedMeetingId?: string } {
  const key = makeKey(uid, meetingId);
  const direct = store.meetings[key];
  if (direct && direct.ownerId === uid) {
    return { meeting: direct.meeting };
  }
  const redirectedId = store.roomRedirects?.[key];
  if (redirectedId) {
    const target = store.meetings[makeKey(uid, redirectedId)];
    if (target && target.ownerId === uid) {
      return { meeting: target.meeting, redirectedMeetingId: redirectedId };
    }
  }
  return { meeting: null };
}

export function finalizeRoomRedirectForUser(
  uid: string,
  roomId: string,
  meeting: MeetingRecord
): void {
  syncMeetingsForUser(uid, [meeting]);
  if (roomId && roomId !== meeting.id) {
    const roomKey = makeKey(uid, roomId);
    delete store.meetings[roomKey];
    if (!store.roomRedirects) {
      store.roomRedirects = {};
    }
    store.roomRedirects[roomKey] = meeting.id;
    saveStoreToDisk();
  }
}

function buildExcerpt(text: string, qLower: string): string {
  const clean = text.trim();
  const idx = clean.toLowerCase().indexOf(qLower);
  if (idx === -1 || clean.length <= 160) {
    return clean.length > 160 ? `${clean.slice(0, 157)}...` : clean;
  }
  const start = Math.max(0, idx - 55);
  const end = Math.min(clean.length, idx + qLower.length + 85);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < clean.length ? "..." : "";
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

export function searchMeetingsForUser(
  uid: string,
  queryText: string,
  sentimentFilter = "All"
): SearchResultItem[] {
  const qLower = queryText.trim().toLowerCase();
  const entries = Object.values(store.meetings)
    .filter((entry) => entry.ownerId === uid)
    .map((entry) => entry.meeting)
    .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  const results: SearchResultItem[] = [];

  for (const meeting of entries) {
    if (
      sentimentFilter !== "All" &&
      (meeting.sentiment || "").toLowerCase() !== sentimentFilter.toLowerCase()
    ) {
      continue;
    }

    if (!qLower) {
      results.push({
        meeting,
        matchCount: 0,
        matches: [],
      });
      continue;
    }

    const matches: SearchSnippetMatch[] = [];

    if ((meeting.title || "").toLowerCase().includes(qLower)) {
      matches.push({
        field: "title",
        excerpt: meeting.title,
      });
    }

    if ((meeting.summary || "").toLowerCase().includes(qLower)) {
      matches.push({
        field: "summary",
        excerpt: buildExcerpt(meeting.summary, qLower),
      });
    }

    for (const topic of meeting.keyTopics || []) {
      if (topic.toLowerCase().includes(qLower)) {
        matches.push({
          field: "topic",
          excerpt: topic,
        });
      }
    }

    for (const dec of meeting.decisions || []) {
      if (dec.toLowerCase().includes(qLower)) {
        matches.push({
          field: "decision",
          excerpt: buildExcerpt(dec, qLower),
        });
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
      const spkMatch = (utt.speaker || "").toLowerCase().includes(qLower);
      const txtMatch = (utt.text || "").toLowerCase().includes(qLower);
      if (spkMatch || txtMatch) {
        matches.push({
          field: "transcript",
          speaker: utt.speaker,
          timestamp: utt.timestamp,
          excerpt: buildExcerpt(utt.text || "", qLower),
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

export function enableShareForMeeting(
  uid: string,
  meetingId: string,
  meetingSnapshot?: MeetingRecord
): { token: string; sharedAt: string; meeting: MeetingRecord } | null {
  const key = makeKey(uid, meetingId);
  if (!store.meetings[key]) {
    upsertMeetingForUser(
      uid,
      meetingSnapshot || {
        id: meetingId,
        title: "Meeting Notes",
        date: new Date().toLocaleDateString(),
        duration: "0m 00s",
        captureSource: "microphone",
        participants: [],
        transcript: [],
        summary: "",
        keyTopics: [],
        keyPoints: [],
        decisions: [],
        unresolvedQuestions: [],
        actionItems: [],
        uncertainties: [],
        sentiment: "Informational",
        shareEnabled: false,
        shareToken: "",
        sharedAt: "",
      }
    );
  }
  const entry = store.meetings[key];
  if (!entry) {
    return null;
  }

  // Reuse existing active token or mint a cryptographically strong one
  let token = entry.meeting.shareToken;
  if (!token || !store.shareTokens[token]) {
    token = crypto.randomBytes(18).toString("base64url");
  }
  const sharedAt = entry.meeting.sharedAt || new Date().toISOString();

  store.shareTokens[token] = {
    ownerId: uid,
    meetingId,
    createdAt: sharedAt,
  };
  entry.meeting = {
    ...entry.meeting,
    shareEnabled: true,
    shareToken: token,
    sharedAt,
  };
  entry.updatedAtMs = Date.now();
  saveStoreToDisk();

  return { token, sharedAt, meeting: entry.meeting };
}

export function revokeShareForMeeting(uid: string, meetingId: string): MeetingRecord | null {
  const key = makeKey(uid, meetingId);
  const entry = store.meetings[key];
  if (!entry || entry.ownerId !== uid) {
    return null;
  }

  if (entry.meeting.shareToken) {
    delete store.shareTokens[entry.meeting.shareToken];
  }
  // Remove any stale token pointers to this meeting
  for (const [tok, ref] of Object.entries(store.shareTokens)) {
    if (ref.ownerId === uid && ref.meetingId === meetingId) {
      delete store.shareTokens[tok];
    }
  }

  entry.meeting = {
    ...entry.meeting,
    shareEnabled: false,
    shareToken: undefined,
    sharedAt: undefined,
  };
  entry.updatedAtMs = Date.now();
  saveStoreToDisk();
  return entry.meeting;
}

export function getSharedMeetingByToken(token: string): MeetingRecord | null {
  const cleanToken = (token || "").trim();
  if (!cleanToken) return null;

  const ref = store.shareTokens[cleanToken];
  if (!ref) return null;

  const entry = store.meetings[makeKey(ref.ownerId, ref.meetingId)];
  if (!entry || !entry.meeting.shareEnabled || entry.meeting.shareToken !== cleanToken) {
    return null;
  }

  // Return strictly sanitized read-only snapshot
  const m = entry.meeting;
  return {
    id: m.id,
    title: m.title,
    date: m.date,
    duration: m.duration,
    participants: m.participants || [],
    transcript: m.transcript || [],
    summary: m.summary || "",
    keyTopics: m.keyTopics || [],
    decisions: m.decisions || [],
    actionItems: m.actionItems || [],
    sentiment: m.sentiment || "Productive",
    captureSource: m.captureSource,
    keyPoints: m.keyPoints || [],
    unresolvedQuestions: m.unresolvedQuestions || [],
    uncertainties: m.uncertainties || [],
    shareEnabled: true,
    sharedAt: m.sharedAt,
  };
}

export function listSharedMeetingsForUser(uid: string): MeetingRecord[] {
  return Object.values(store.meetings)
    .filter((entry) => entry.ownerId === uid && entry.meeting.shareEnabled && entry.meeting.shareToken)
    .map((entry) => entry.meeting)
    .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}

export function deleteMeetingPermanently(uid: string, meetingId: string): boolean {
  const key = makeKey(uid, meetingId);
  const entry = store.meetings[key];
  let deleted = false;

  if (entry) {
    if (entry.meeting.shareToken) {
      delete store.shareTokens[entry.meeting.shareToken];
    }
    delete store.meetings[key];
    deleted = true;
  }

  for (const [tok, ref] of Object.entries(store.shareTokens)) {
    if (ref.ownerId === uid && ref.meetingId === meetingId) {
      delete store.shareTokens[tok];
      deleted = true;
    }
  }

  if (deleted) {
    saveStoreToDisk();
  }
  return deleted;
}

export function deleteAllMeetingsForUser(uid: string): number {
  let count = 0;
  for (const [key, entry] of Object.entries(store.meetings)) {
    if (entry.ownerId === uid) {
      delete store.meetings[key];
      count += 1;
    }
  }
  for (const [tok, ref] of Object.entries(store.shareTokens)) {
    if (ref.ownerId === uid) {
      delete store.shareTokens[tok];
    }
  }
  saveStoreToDisk();
  return count;
}
