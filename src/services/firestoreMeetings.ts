import type { User as FirebaseUser } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { deleteObject, getDownloadURL, ref, uploadBytes } from "firebase/storage";
import {
  handleFirestoreError,
  OperationType,
  requireFirestoreInstance,
  storage,
} from "../lib/firebase";
import type {
  ActionItem,
  CaptureSource,
  MeetingProcessingStatus,
  MeetingRecord,
  TranscriptItem,
} from "../types/meeting";
import { isMeetingTombstoned } from "../utils/meetingDeletionStore";

const INLINE_TRANSCRIPT_LIMIT = 80;

function normalizeMeetingStatus(raw: unknown): MeetingProcessingStatus {
  if (
    raw === "processing" ||
    raw === "partial" ||
    raw === "failed" ||
    raw === "completed"
  ) {
    return raw;
  }
  return "completed";
}

export function buildSearchKeywords(meeting: {
  title: string;
  participants?: string[];
  keyTopics?: string[];
  decisions?: string[];
  summary?: string;
}): string[] {
  const combined = [
    meeting.title || "",
    ...(meeting.participants || []),
    ...(meeting.keyTopics || []),
    ...(meeting.decisions || []),
    (meeting.summary || "").slice(0, 600),
  ]
    .join(" ")
    .toLowerCase();

  const words = combined
    .replace(/[^a-z0-9\s_-]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && w.length <= 40);

  return Array.from(new Set(words)).slice(0, 100);
}

const userProfileSyncLocks = new Map<string, Promise<void>>();

function isPermissionDeniedError(err: unknown): boolean {
  const code = String((err as any)?.code || "").toLowerCase();
  const msg = String((err as any)?.message || err || "").toLowerCase();
  return (
    code.includes("permission-denied") ||
    msg.includes("missing or insufficient permissions") ||
    msg.includes("permission_denied")
  );
}

export async function syncUserProfileToFirestore(
  fbUser: FirebaseUser,
  prefs?: {
    username?: string;
    autoSummarize?: boolean;
    defaultCaptureSource?: CaptureSource;
    meetingsCount?: number;
    storageUsedBytes?: number;
    markLogin?: boolean;
  }
): Promise<void> {
  const prev = userProfileSyncLocks.get(fbUser.uid) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      const db = requireFirestoreInstance();
      const userRef = doc(db, "users", fbUser.uid);
      const path = `users/${fbUser.uid}`;
      const username = (
        prefs?.username?.trim() ||
        fbUser.displayName?.trim() ||
        fbUser.email?.split("@")[0]?.trim() ||
        "User"
      ).slice(0, 120);
      const cleanEmail = (fbUser.email || "").toLowerCase().trim().slice(0, 254);
      const todayUtc = new Date().toISOString().slice(0, 10);

      try {
        const existingSnap = await getDoc(userRef);
        if (!existingSnap.exists()) {
          const fullCreatePayload = {
            uid: fbUser.uid,
            username,
            email: cleanEmail,
            autoSummarize: prefs?.autoSummarize ?? true,
            defaultCaptureSource: prefs?.defaultCaptureSource ?? "microphone",
            meetingsCount:
              typeof prefs?.meetingsCount === "number"
                ? Math.max(0, Math.floor(prefs.meetingsCount))
                : 0,
            storageUsedBytes:
              typeof prefs?.storageUsedBytes === "number"
                ? Math.max(0, Math.floor(prefs.storageUsedBytes))
                : 0,
            lastLoginAt: "Just now",
            lastLoginAtMs: Date.now(),
            isBanned: false,
            aiTokensUsedToday: 0,
            lastTokenResetDate: todayUtc,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          try {
            await setDoc(userRef, fullCreatePayload);
          } catch (createErr) {
            if (!isPermissionDeniedError(createErr)) throw createErr;
            // Fallback to core profile fields if Firestore Console still runs legacy rules
            await setDoc(userRef, {
              uid: fbUser.uid,
              username,
              email: cleanEmail,
              autoSummarize: prefs?.autoSummarize ?? true,
              defaultCaptureSource: prefs?.defaultCaptureSource ?? "microphone",
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } else {
          const existingData = existingSnap.data();
          const resolvedEmail = (
            cleanEmail ||
            String(existingData?.email || "").toLowerCase().trim()
          ).slice(0, 254);
          const shouldResetDaily =
            typeof existingData?.lastTokenResetDate === "string" &&
            existingData.lastTokenResetDate !== todayUtc;
          const legacyEmail =
            typeof existingData?.email === "string" && existingData.email.trim()
              ? existingData.email.trim().slice(0, 254)
              : resolvedEmail;

          const coreUpdatePayload = {
            username,
            email: resolvedEmail,
            ...(typeof prefs?.autoSummarize === "boolean"
              ? { autoSummarize: prefs.autoSummarize }
              : {}),
            ...(prefs?.defaultCaptureSource
              ? { defaultCaptureSource: prefs.defaultCaptureSource }
              : {}),
            updatedAt: serverTimestamp(),
          };

          const legacyFallbackUpdatePayload = {
            username,
            email: legacyEmail,
            ...(typeof prefs?.autoSummarize === "boolean"
              ? { autoSummarize: prefs.autoSummarize }
              : typeof existingData?.autoSummarize !== "boolean"
              ? { autoSummarize: true }
              : {}),
            ...(prefs?.defaultCaptureSource
              ? { defaultCaptureSource: prefs.defaultCaptureSource }
              : !existingData?.defaultCaptureSource
              ? { defaultCaptureSource: "microphone" as CaptureSource }
              : {}),
            updatedAt: serverTimestamp(),
          };

          const fullUpdatePayload = {
            ...coreUpdatePayload,
            ...(typeof prefs?.meetingsCount === "number"
              ? { meetingsCount: Math.max(0, Math.floor(prefs.meetingsCount)) }
              : {}),
            ...(typeof prefs?.storageUsedBytes === "number"
              ? { storageUsedBytes: Math.max(0, Math.floor(prefs.storageUsedBytes)) }
              : {}),
            ...(prefs?.markLogin
              ? {
                  lastLoginAt: "Just now",
                  lastLoginAtMs: Date.now(),
                }
              : {}),
            ...(shouldResetDaily
              ? {
                  aiTokensUsedToday: 0,
                  lastTokenResetDate: todayUtc,
                }
              : {}),
          };

          try {
            await updateDoc(userRef, fullUpdatePayload);
          } catch (updateErr) {
            if (!isPermissionDeniedError(updateErr)) throw updateErr;
            // Fallback to core profile fields if Firestore Console still runs legacy rules
            await updateDoc(userRef, legacyFallbackUpdatePayload);
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    });

  userProfileSyncLocks.set(fbUser.uid, next);
  try {
    await next;
  } finally {
    if (userProfileSyncLocks.get(fbUser.uid) === next) {
      userProfileSyncLocks.delete(fbUser.uid);
    }
  }
}

export function mapFirestoreDocToMeeting(
  id: string,
  data: DocumentData
): MeetingRecord {
  const source: CaptureSource | undefined =
    data.recordingSource === "tab" || data.captureSource === "tab"
      ? "tab"
      : data.recordingSource === "microphone" || data.captureSource === "microphone"
      ? "microphone"
      : undefined;

  return {
    id,
    title: data.title || "Untitled Meeting",
    date: data.date || "",
    duration: data.duration || "00:00",
    participants: Array.isArray(data.participants) ? data.participants : [],
    transcript: Array.isArray(data.transcript) ? data.transcript : [],
    summary: data.summary || "",
    keyTopics: Array.isArray(data.keyTopics) ? data.keyTopics : [],
    decisions: Array.isArray(data.decisions) ? data.decisions : [],
    actionItems: Array.isArray(data.actionItems) ? data.actionItems : [],
    sentiment: data.sentiment || "Productive",
    captureSource: source,
    keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints : [],
    unresolvedQuestions: Array.isArray(data.unresolvedQuestions)
      ? data.unresolvedQuestions
      : [],
    uncertainties: Array.isArray(data.uncertainties) ? data.uncertainties : [],
    status: normalizeMeetingStatus(data.status),
    processingError:
      typeof data.processingError === "string" && data.processingError.length > 0
        ? data.processingError
        : undefined,
    speakerMappings:
      data.speakerMappings && typeof data.speakerMappings === "object"
        ? (data.speakerMappings as Record<string, string>)
        : undefined,
    shareEnabled: Boolean(data.shareEnabled),
    shareToken: data.shareToken || undefined,
    sharedAt: data.sharedAt || undefined,
    recordingPath: data.recordingPath || undefined,
    recordingMimeType: data.recordingMimeType || undefined,
    recordingSizeBytes:
      typeof data.recordingSizeBytes === "number" ? data.recordingSizeBytes : undefined,
    transcriptInSubcollection: Boolean(data.transcriptInSubcollection),
    transcriptSegmentCount:
      typeof data.transcriptSegmentCount === "number"
        ? data.transcriptSegmentCount
        : undefined,
    searchKeywords: Array.isArray(data.searchKeywords) ? data.searchKeywords : undefined,
    createdAtMs: typeof data.createdAtMs === "number" ? data.createdAtMs : 0,
  };
}

async function writeTranscriptSegmentsSubcollection(
  uid: string,
  meetingId: string,
  fullTranscript: TranscriptItem[]
): Promise<void> {
  const db = requireFirestoreInstance();
  const meetingPath = `users/${uid}/meetings/${meetingId}`;
  const segPath = `${meetingPath}/transcriptSegments`;
  try {
    const BATCH_SIZE = 400;
    for (let i = 0; i < fullTranscript.length; i += BATCH_SIZE) {
      const batch = writeBatch(db);
      const slice = fullTranscript.slice(i, i + BATCH_SIZE);
      slice.forEach((seg, offset) => {
        const orderIndex = i + offset;
        const safeSegId = seg.id?.startsWith("seg-")
          ? seg.id
          : `seg-${orderIndex}-${(seg.id || "item").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)}`;
        const segRef = doc(
          db,
          "users",
          uid,
          "meetings",
          meetingId,
          "transcriptSegments",
          safeSegId
        );
        batch.set(segRef, {
          segmentId: safeSegId,
          meetingId,
          ownerId: uid,
          speakerId: (seg.speaker || "Speaker 1").slice(0, 100),
          text: (seg.text || " ").slice(0, 8000),
          timestamp: (seg.timestamp || "00:00").slice(0, 32),
          status: seg.isSystemNote ? "system" : "final",
          highlighted: Boolean(seg.highlighted),
          orderIndex,
          createdAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, segPath);
  }
}

export async function saveMeetingToFirestore(
  uid: string,
  meeting: MeetingRecord
): Promise<void> {
  if (isMeetingTombstoned(meeting.id)) {
    return;
  }
  const db = requireFirestoreInstance();
  const meetingPath = `users/${uid}/meetings/${meeting.id}`;
  const meetingRef = doc(db, "users", uid, "meetings", meeting.id);

  const fullTranscript = meeting.transcript || [];
  const storeInSubcollection = fullTranscript.length > INLINE_TRANSCRIPT_LIMIT;
  const inlineTranscript = storeInSubcollection
    ? fullTranscript.slice(0, 40)
    : fullTranscript;
  const recordingSource: CaptureSource = meeting.captureSource || "microphone";

  const payload: Record<string, unknown> = {
    meetingId: meeting.id,
    ownerId: uid,
    title: (meeting.title || "Untitled Meeting").slice(0, 200),
    date: (meeting.date || "").slice(0, 80),
    duration: (meeting.duration || "00:00").slice(0, 32),
    recordingSource,
    captureSource: recordingSource,
    status: normalizeMeetingStatus(meeting.status),
    participants: (meeting.participants || []).slice(0, 50),
    summary: (meeting.summary || "").slice(0, 25000),
    keyTopics: (meeting.keyTopics || []).slice(0, 40),
    keyPoints: (meeting.keyPoints || []).slice(0, 60),
    decisions: (meeting.decisions || []).slice(0, 60),
    unresolvedQuestions: (meeting.unresolvedQuestions || []).slice(0, 40),
    uncertainties: (meeting.uncertainties || []).slice(0, 40),
    actionItems: (meeting.actionItems || []).slice(0, 100),
    transcript: inlineTranscript,
    transcriptInSubcollection: storeInSubcollection,
    transcriptSegmentCount: fullTranscript.length,
    sentiment: (meeting.sentiment || "Productive").slice(0, 64),
    shareEnabled: Boolean(meeting.shareEnabled),
    searchKeywords: buildSearchKeywords(meeting),
    createdAtMs: meeting.createdAtMs || Date.now(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (typeof meeting.processingError === "string") {
    payload.processingError = meeting.processingError.slice(0, 1000);
  }
  if (meeting.speakerMappings && typeof meeting.speakerMappings === "object") {
    payload.speakerMappings = meeting.speakerMappings;
  }
  if (meeting.shareToken) payload.shareToken = meeting.shareToken;
  if (meeting.sharedAt) payload.sharedAt = meeting.sharedAt;
  if (meeting.recordingPath) payload.recordingPath = meeting.recordingPath;
  if (meeting.recordingMimeType) payload.recordingMimeType = meeting.recordingMimeType;
  if (typeof meeting.recordingSizeBytes === "number") {
    payload.recordingSizeBytes = meeting.recordingSizeBytes;
  }

  try {
    await setDoc(meetingRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, meetingPath);
  }

  if (storeInSubcollection) {
    await writeTranscriptSegmentsSubcollection(uid, meeting.id, fullTranscript);
  }
}

export async function updateMeetingReportInFirestore(
  uid: string,
  meeting: MeetingRecord
): Promise<void> {
  if (isMeetingTombstoned(meeting.id)) {
    return;
  }
  const db = requireFirestoreInstance();
  const path = `users/${uid}/meetings/${meeting.id}`;
  const meetingRef = doc(db, "users", uid, "meetings", meeting.id);
  const fullTranscript = meeting.transcript || [];
  const storeInSubcollection = fullTranscript.length > INLINE_TRANSCRIPT_LIMIT;
  const inlineTranscript = storeInSubcollection
    ? fullTranscript.slice(0, 40)
    : fullTranscript;

  try {
    const existingSnap = await getDoc(meetingRef).catch(() => null);
    if (isMeetingTombstoned(meeting.id)) {
      return;
    }
    if (existingSnap && !existingSnap.exists()) {
      await saveMeetingToFirestore(uid, meeting);
      return;
    }

    await updateDoc(meetingRef, {
      status: normalizeMeetingStatus(meeting.status),
      processingError: (meeting.processingError || "").slice(0, 1000),
      summary: (meeting.summary || "").slice(0, 25000),
      keyTopics: (meeting.keyTopics || []).slice(0, 40),
      keyPoints: (meeting.keyPoints || []).slice(0, 60),
      decisions: (meeting.decisions || []).slice(0, 60),
      unresolvedQuestions: (meeting.unresolvedQuestions || []).slice(0, 40),
      uncertainties: (meeting.uncertainties || []).slice(0, 40),
      actionItems: (meeting.actionItems || []).slice(0, 100),
      sentiment: (meeting.sentiment || "Productive").slice(0, 64),
      participants: (meeting.participants || []).slice(0, 50),
      transcript: inlineTranscript,
      transcriptInSubcollection: storeInSubcollection,
      transcriptSegmentCount: fullTranscript.length,
      searchKeywords: buildSearchKeywords(meeting),
      updatedAt: serverTimestamp(),
    });
  } catch (err: any) {
    if (isMeetingTombstoned(meeting.id)) {
      return;
    }
    if (err?.code === "not-found") {
      await saveMeetingToFirestore(uid, meeting);
      return;
    }
    if (err?.code === "permission-denied") {
      const verifySnap = await getDoc(meetingRef).catch(() => null);
      if (verifySnap && !verifySnap.exists()) {
        if (!isMeetingTombstoned(meeting.id)) {
          await saveMeetingToFirestore(uid, meeting);
        }
        return;
      }
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMeetingTitleInFirestore(
  uid: string,
  meeting: MeetingRecord
): Promise<void> {
  if (isMeetingTombstoned(meeting.id)) {
    return;
  }
  const db = requireFirestoreInstance();
  const path = `users/${uid}/meetings/${meeting.id}`;
  const meetingRef = doc(db, "users", uid, "meetings", meeting.id);
  try {
    const existingSnap = await getDoc(meetingRef).catch(() => null);
    if (isMeetingTombstoned(meeting.id)) {
      return;
    }
    if (existingSnap && !existingSnap.exists()) {
      await saveMeetingToFirestore(uid, meeting);
      return;
    }

    await updateDoc(meetingRef, {
      title: (meeting.title || "Untitled Meeting").slice(0, 200),
      searchKeywords: buildSearchKeywords(meeting),
      updatedAt: serverTimestamp(),
    });
  } catch (err: any) {
    if (isMeetingTombstoned(meeting.id)) {
      return;
    }
    if (err?.code === "not-found") {
      await saveMeetingToFirestore(uid, meeting);
      return;
    }
    if (err?.code === "permission-denied") {
      const verifySnap = await getDoc(meetingRef).catch(() => null);
      if (verifySnap && !verifySnap.exists()) {
        if (!isMeetingTombstoned(meeting.id)) {
          await saveMeetingToFirestore(uid, meeting);
        }
        return;
      }
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchMeetingByIdFromFirestore(
  uid: string,
  meetingId: string
): Promise<MeetingRecord | null> {
  const db = requireFirestoreInstance();
  const path = `users/${uid}/meetings/${meetingId}`;
  try {
    const snap = await getDoc(doc(db, "users", uid, "meetings", meetingId));
    if (!snap.exists()) return null;
    const mapped = mapFirestoreDocToMeeting(snap.id, snap.data());
    if (mapped.transcriptInSubcollection) {
      const fullTranscript = await loadFullMeetingTranscript(uid, mapped).catch(
        () => mapped.transcript
      );
      return { ...mapped, transcript: fullTranscript };
    }
    return mapped;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function loadFullMeetingTranscript(
  uid: string,
  meeting: MeetingRecord
): Promise<TranscriptItem[]> {
  if (!meeting.transcriptInSubcollection) {
    return meeting.transcript;
  }
  const db = requireFirestoreInstance();
  const segPath = `users/${uid}/meetings/${meeting.id}/transcriptSegments`;
  try {
    const q = query(
      collection(db, "users", uid, "meetings", meeting.id, "transcriptSegments"),
      orderBy("orderIndex", "asc")
    );
    const snap = await getDocs(q);
    if (snap.empty) return meeting.transcript;
    return snap.docs.map((d) => {
      const data = d.data();
      const speaker = data.speakerId || "Speaker 1";
      return {
        id: data.segmentId || d.id,
        speaker,
        speakerId: speaker,
        text: data.text || "",
        timestamp: data.timestamp || "00:00",
        isSystemNote: data.status === "system",
        isFinal: true,
        highlighted: Boolean(data.highlighted),
        uncertainSpeaker: speaker === "Uncertain Speaker",
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, segPath);
  }
}

export async function fetchMeetingsPageFromFirestore(
  uid: string,
  cursorDoc: QueryDocumentSnapshot<DocumentData> | null,
  pageSize = 10
): Promise<{
  meetings: MeetingRecord[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const db = requireFirestoreInstance();
  const path = `users/${uid}/meetings`;
  try {
    const baseRef = collection(db, "users", uid, "meetings");
    const q = cursorDoc
      ? query(baseRef, orderBy("createdAtMs", "desc"), startAfter(cursorDoc), limit(pageSize + 1))
      : query(baseRef, orderBy("createdAtMs", "desc"), limit(pageSize + 1));
    const snap = await getDocs(q);
    const hasMore = snap.docs.length > pageSize;
    const docsSlice = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      meetings: docsSlice.map((d) => mapFirestoreDocToMeeting(d.id, d.data())),
      lastDoc: docsSlice.length > 0 ? docsSlice[docsSlice.length - 1] : null,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateMeetingActionItemsInFirestore(
  uid: string,
  meetingId: string,
  actionItems: ActionItem[]
): Promise<void> {
  if (isMeetingTombstoned(meetingId)) {
    return;
  }
  const db = requireFirestoreInstance();
  const path = `users/${uid}/meetings/${meetingId}`;
  const meetingRef = doc(db, "users", uid, "meetings", meetingId);
  try {
    const existingSnap = await getDoc(meetingRef).catch(() => null);
    if ((existingSnap && !existingSnap.exists()) || isMeetingTombstoned(meetingId)) {
      return;
    }
    await updateDoc(meetingRef, {
      actionItems: actionItems.slice(0, 100),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isMeetingTombstoned(meetingId)) {
      return;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMeetingTranscriptAndSpeakersInFirestore(
  uid: string,
  meeting: MeetingRecord,
  transcript: TranscriptItem[],
  participants: string[]
): Promise<void> {
  if (isMeetingTombstoned(meeting.id)) {
    return;
  }
  const db = requireFirestoreInstance();
  const path = `users/${uid}/meetings/${meeting.id}`;
  const meetingRef = doc(db, "users", uid, "meetings", meeting.id);
  try {
    const existingSnap = await getDoc(meetingRef).catch(() => null);
    if (isMeetingTombstoned(meeting.id)) {
      return;
    }
    if (existingSnap && !existingSnap.exists()) {
      await saveMeetingToFirestore(uid, {
        ...meeting,
        transcript,
        participants,
      });
      return;
    }

    const updatePayload: Record<string, unknown> = {
      transcript: transcript.slice(0, INLINE_TRANSCRIPT_LIMIT),
      participants: participants.slice(0, 50),
      actionItems: (meeting.actionItems || []).slice(0, 100),
      summary: (meeting.summary || "").slice(0, 25000),
      decisions: (meeting.decisions || []).slice(0, 60),
      keyPoints: (meeting.keyPoints || []).slice(0, 60),
      unresolvedQuestions: (meeting.unresolvedQuestions || []).slice(0, 40),
      uncertainties: (meeting.uncertainties || []).slice(0, 40),
      searchKeywords: buildSearchKeywords({ ...meeting, participants }),
      updatedAt: serverTimestamp(),
    };
    if (meeting.speakerMappings && typeof meeting.speakerMappings === "object") {
      updatePayload.speakerMappings = meeting.speakerMappings;
    }

    await updateDoc(meetingRef, updatePayload);

    if (meeting.transcriptInSubcollection) {
      const segSnap = await getDocs(
        query(
          collection(db, "users", uid, "meetings", meeting.id, "transcriptSegments"),
          orderBy("orderIndex", "asc")
        )
      ).catch(() => null);

      if (segSnap && !segSnap.empty) {
        const BATCH_SIZE = 400;
        const docsList = segSnap.docs;
        for (let i = 0; i < docsList.length; i += BATCH_SIZE) {
          const batch = writeBatch(db);
          const slice = docsList.slice(i, i + BATCH_SIZE);
          let hasOps = false;
          slice.forEach((docSnap) => {
            const data = docSnap.data();
            const orderIdx =
              typeof data.orderIndex === "number" ? data.orderIndex : -1;
            const matching =
              transcript.find((t) => t.id === docSnap.id || t.id === data.segmentId) ||
              (orderIdx >= 0 ? transcript[orderIdx] : undefined);
            if (matching) {
              hasOps = true;
              batch.update(docSnap.ref, {
                speakerId: (matching.speaker || "Speaker 1").slice(0, 100),
                highlighted: Boolean(matching.highlighted),
              });
            }
          });
          if (hasOps) {
            await batch.commit().catch(() => {});
          }
        }
      }
    }
  } catch (err: any) {
    if (isMeetingTombstoned(meeting.id)) {
      return;
    }
    if (err?.code === "not-found") {
      await saveMeetingToFirestore(uid, {
        ...meeting,
        transcript,
        participants,
      });
      return;
    }
    if (err?.code === "permission-denied") {
      const verifySnap = await getDoc(meetingRef).catch(() => null);
      if (verifySnap && !verifySnap.exists()) {
        if (!isMeetingTombstoned(meeting.id)) {
          await saveMeetingToFirestore(uid, {
            ...meeting,
            transcript,
            participants,
          });
        }
        return;
      }
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMeetingShareInFirestore(
  uid: string,
  meetingId: string,
  shareEnabled: boolean,
  shareToken: string,
  sharedAt: string,
  fallbackMeeting?: MeetingRecord
): Promise<void> {
  if (isMeetingTombstoned(meetingId)) {
    return;
  }
  const db = requireFirestoreInstance();
  const path = `users/${uid}/meetings/${meetingId}`;
  const meetingRef = doc(db, "users", uid, "meetings", meetingId);
  try {
    const existingSnap = await getDoc(meetingRef).catch(() => null);
    if (isMeetingTombstoned(meetingId)) {
      return;
    }
    if (existingSnap && !existingSnap.exists()) {
      if (fallbackMeeting) {
        await saveMeetingToFirestore(uid, {
          ...fallbackMeeting,
          shareEnabled,
          shareToken,
          sharedAt,
        });
      }
      return;
    }

    await updateDoc(meetingRef, {
      shareEnabled,
      shareToken,
      sharedAt,
      updatedAt: serverTimestamp(),
    });
  } catch (err: any) {
    if (isMeetingTombstoned(meetingId)) {
      return;
    }
    if (err?.code === "not-found" && fallbackMeeting) {
      await saveMeetingToFirestore(uid, {
        ...fallbackMeeting,
        shareEnabled,
        shareToken,
        sharedAt,
      });
      return;
    }
    if (err?.code === "permission-denied" && fallbackMeeting) {
      const verifySnap = await getDoc(meetingRef).catch(() => null);
      if (verifySnap && !verifySnap.exists()) {
        if (!isMeetingTombstoned(meetingId)) {
          await saveMeetingToFirestore(uid, {
            ...fallbackMeeting,
            shareEnabled,
            shareToken,
            sharedAt,
          });
        }
        return;
      }
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function publishSharedMeetingSnapshot(
  uid: string,
  shareToken: string,
  sharedAt: string,
  meeting: MeetingRecord
): Promise<void> {
  const db = requireFirestoreInstance();
  const path = `sharedMeetings/${shareToken}`;
  const shareRef = doc(db, "sharedMeetings", shareToken);
  const snapshotBody: Record<string, unknown> = {
    shareToken,
    meetingId: meeting.id,
    ownerId: uid,
    shareEnabled: true,
    sharedAt,
    title: (meeting.title || "Untitled Meeting").slice(0, 200),
    date: (meeting.date || "").slice(0, 80),
    duration: (meeting.duration || "00:00").slice(0, 32),
    recordingSource: meeting.captureSource || "microphone",
    participants: (meeting.participants || []).slice(0, 50),
    summary: (meeting.summary || "").slice(0, 25000),
    keyTopics: (meeting.keyTopics || []).slice(0, 40),
    keyPoints: (meeting.keyPoints || []).slice(0, 60),
    decisions: (meeting.decisions || []).slice(0, 60),
    unresolvedQuestions: (meeting.unresolvedQuestions || []).slice(0, 40),
    uncertainties: (meeting.uncertainties || []).slice(0, 40),
    actionItems: (meeting.actionItems || []).slice(0, 100),
    transcript: (meeting.transcript || []).slice(0, 500),
    sentiment: (meeting.sentiment || "Productive").slice(0, 64),
  };

  try {
    const existingSnap = await getDoc(shareRef).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      await updateDoc(shareRef, snapshotBody);
    } else {
      try {
        await setDoc(shareRef, {
          ...snapshotBody,
          createdAt: serverTimestamp(),
        });
      } catch (createErr: any) {
        if (createErr?.code === "permission-denied") {
          await updateDoc(shareRef, snapshotBody);
        } else {
          throw createErr;
        }
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function revokeSharedMeetingSnapshot(shareToken: string): Promise<void> {
  if (!shareToken) return;
  const db = requireFirestoreInstance();
  const path = `sharedMeetings/${shareToken}`;
  const shareRef = doc(db, "sharedMeetings", shareToken);
  try {
    const existingSnap = await getDoc(shareRef).catch(() => null);
    if (!existingSnap || !existingSnap.exists()) {
      return;
    }
    await deleteDoc(shareRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchSharedMeetingFromFirestore(
  shareToken: string
): Promise<MeetingRecord | null> {
  try {
    const db = requireFirestoreInstance();
    const snap = await getDoc(doc(db, "sharedMeetings", shareToken));
    if (!snap.exists()) return null;
    const data = snap.data();
    if (!data?.shareEnabled) return null;
    return mapFirestoreDocToMeeting(data.meetingId || snap.id, data);
  } catch {
    return null;
  }
}

export async function uploadMeetingRecordingToStorage(
  uid: string,
  meetingId: string,
  blob: Blob,
  mimeType: string
): Promise<{
  recordingPath: string;
  recordingMimeType: string;
  recordingSizeBytes: number;
} | null> {
  if (!storage || !blob || blob.size === 0 || isMeetingTombstoned(meetingId)) return null;
  const cleanMime = (mimeType || blob.type || "audio/webm").split(";")[0].trim();
  const ext = cleanMime.includes("mp4")
    ? "m4a"
    : cleanMime.includes("wav")
    ? "wav"
    : cleanMime.includes("ogg")
    ? "ogg"
    : "webm";
  const recordingPath = `recordings/${uid}/${meetingId}/recording.${ext}`;
  try {
    const storageRef = ref(storage, recordingPath);
    await uploadBytes(storageRef, blob, {
      contentType: cleanMime || "audio/webm",
      customMetadata: {
        ownerId: uid,
        meetingId,
      },
    });

    const db = requireFirestoreInstance();
    await updateDoc(doc(db, "users", uid, "meetings", meetingId), {
      recordingPath,
      recordingMimeType: cleanMime,
      recordingSizeBytes: blob.size,
      updatedAt: serverTimestamp(),
    }).catch(() => {});

    return {
      recordingPath,
      recordingMimeType: cleanMime,
      recordingSizeBytes: blob.size,
    };
  } catch (err) {
    // Gracefully handle Firebase Storage CORS / network preflight blocks on custom domains
    return null;
  }
}

export async function getMeetingRecordingDownloadUrl(
  recordingPath: string
): Promise<string> {
  if (!storage) {
    throw new Error("Firebase Storage is not configured.");
  }
  const storageRef = ref(storage, recordingPath);
  return getDownloadURL(storageRef);
}

export async function deleteMeetingRecordingFromStorage(
  recordingPath?: string
): Promise<void> {
  if (!storage || !recordingPath) return;
  try {
    await deleteObject(ref(storage, recordingPath));
  } catch {
    // Ignore already-deleted or missing storage object
  }
}

export async function deleteMeetingFromFirestore(
  uid: string,
  meeting: Pick<MeetingRecord, "id" | "shareToken" | "recordingPath" | "transcriptInSubcollection">
): Promise<void> {
  const db = requireFirestoreInstance();

  if (meeting.recordingPath) {
    await deleteMeetingRecordingFromStorage(meeting.recordingPath);
  }

  if (meeting.shareToken) {
    await revokeSharedMeetingSnapshot(meeting.shareToken).catch(() => {});
  }

  try {
    const segsSnap = await getDocs(
      collection(db, "users", uid, "meetings", meeting.id, "transcriptSegments")
    );
    if (!segsSnap.empty) {
      for (let i = 0; i < segsSnap.docs.length; i += 450) {
        const batch = writeBatch(db);
        segsSnap.docs.slice(i, i + 450).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }
  } catch {
    // Continue deleting parent document
  }

  const path = `users/${uid}/meetings/${meeting.id}`;
  try {
    await deleteDoc(doc(db, "users", uid, "meetings", meeting.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
