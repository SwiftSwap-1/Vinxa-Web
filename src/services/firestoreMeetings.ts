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
import { SUPER_ADMIN_EMAILS } from "../types/admin";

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

function normalizeActionItemForStorage(raw: any, index = 0): ActionItem {
  const item: ActionItem = {
    id: typeof raw?.id === "string" && raw.id.trim() ? raw.id.trim() : `act-${index + 1}`,
    task: String(raw?.task || "").slice(0, 2000),
    assignee: String(raw?.assignee || "Unassigned (not specified)").slice(0, 160),
    deadline: String(raw?.deadline || "Not specified").slice(0, 160),
    completed: Boolean(raw?.completed),
  };
  if (typeof raw?.role === "string" && raw.role.trim()) {
    item.role = raw.role.trim().slice(0, 160);
  }
  if (typeof raw?.assignedBy === "string" && raw.assignedBy.trim()) {
    item.assignedBy = raw.assignedBy.trim().slice(0, 160);
  }
  if (typeof raw?.assignedAt === "string" && raw.assignedAt.trim()) {
    item.assignedAt = raw.assignedAt.trim().slice(0, 80);
  }
  if (typeof raw?.deadlineAt === "string" && raw.deadlineAt.trim()) {
    item.deadlineAt = raw.deadlineAt.trim().slice(0, 80);
  }
  if (typeof raw?.completedAt === "string" && raw.completedAt.trim()) {
    item.completedAt = raw.completedAt.trim().slice(0, 80);
  }
  if (typeof raw?.reminderSent === "boolean") {
    item.reminderSent = raw.reminderSent;
  }
  if (typeof raw?.reminderSentToAssignee === "boolean") {
    item.reminderSentToAssignee = raw.reminderSentToAssignee;
  }
  if (typeof raw?.reminderSentToAssigner === "boolean") {
    item.reminderSentToAssigner = raw.reminderSentToAssigner;
  }
  if (typeof raw?.reminderSentAt === "string" && raw.reminderSentAt.trim()) {
    item.reminderSentAt = raw.reminderSentAt.trim().slice(0, 80);
  }
  if (typeof raw?.uncertain === "boolean") {
    item.uncertain = raw.uncertain;
  }
  return item;
}

function normalizeActionItems(rawList: unknown): ActionItem[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.slice(0, 100).map((item, idx) => normalizeActionItemForStorage(item, idx));
}

export function buildSearchKeywords(meeting: {
  title: string;
  participants?: string[];
  keyTopics?: string[];
  decisions?: string[];
  actionItems?: ActionItem[];
  summary?: string;
}): string[] {
  const actionTerms = (meeting.actionItems || []).flatMap((a) => [
    a.assignee || "",
    a.role || "",
    a.assignedBy || "",
  ]);
  const combined = [
    meeting.title || "",
    ...(meeting.participants || []),
    ...(meeting.keyTopics || []),
    ...(meeting.decisions || []),
    ...actionTerms,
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
  const code = String((err as any)?.code || "");
  const message = String((err as any)?.message || err || "");
  return (
    code === "permission-denied" ||
    /permission-denied|Missing or insufficient permissions/i.test(message)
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
  const prior = userProfileSyncLocks.get(fbUser.uid) || Promise.resolve();
  const run = prior
    .catch(() => {})
    .then(async () => {
      const db = requireFirestoreInstance();
      const userRef = doc(db, "users", fbUser.uid);
      const path = `users/${fbUser.uid}`;
      const rawEmail = (fbUser.email || "").trim().slice(0, 254);
      const emailLower = rawEmail.toLowerCase();
      const username = (
        prefs?.username ||
        fbUser.displayName ||
        rawEmail.split("@")[0] ||
        "User"
      )
        .trim()
        .slice(0, 120) || "User";
      const isSuper = SUPER_ADMIN_EMAILS.includes(emailLower);
      const todayKey = new Date().toISOString().slice(0, 10);

      try {
        const existingSnap = await getDoc(userRef);
        if (!existingSnap.exists()) {
          const baseProfile = {
            uid: fbUser.uid,
            username,
            email: rawEmail,
            autoSummarize: prefs?.autoSummarize ?? true,
            defaultCaptureSource: prefs?.defaultCaptureSource ?? "microphone",
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          const extendedProfile = {
            ...baseProfile,
            lastLoginAt: new Date().toISOString(),
            lastLoginAtMs: Date.now(),
            meetingsCount: Math.max(0, Math.round(prefs?.meetingsCount ?? 0)),
            storageUsedBytes: Math.max(0, Math.round(prefs?.storageUsedBytes ?? 0)),
            isBanned: false,
            aiTokenLimitDaily: isSuper ? 100000 : 200,
            aiTokensUsedToday: 0,
            lastTokenResetDate: todayKey,
            hasCustomAiLimit: false,
          };

          try {
            await setDoc(userRef, extendedProfile);
          } catch (createErr) {
            if (isPermissionDeniedError(createErr)) {
              await setDoc(userRef, baseProfile);
            } else {
              throw createErr;
            }
          }
        } else {
          const corePatch: Record<string, unknown> = {
            username,
            email: rawEmail,
            ...(typeof prefs?.autoSummarize === "boolean"
              ? { autoSummarize: prefs.autoSummarize }
              : {}),
            ...(prefs?.defaultCaptureSource
              ? { defaultCaptureSource: prefs.defaultCaptureSource }
              : {}),
            updatedAt: serverTimestamp(),
          };
          const extendedPatch: Record<string, unknown> = {
            ...corePatch,
            ...(prefs?.markLogin !== false
              ? {
                  lastLoginAt: new Date().toISOString(),
                  lastLoginAtMs: Date.now(),
                }
              : {}),
            ...(typeof prefs?.meetingsCount === "number" &&
            Number.isFinite(prefs.meetingsCount)
              ? { meetingsCount: Math.max(0, Math.round(prefs.meetingsCount)) }
              : {}),
            ...(typeof prefs?.storageUsedBytes === "number" &&
            Number.isFinite(prefs.storageUsedBytes)
              ? { storageUsedBytes: Math.max(0, Math.round(prefs.storageUsedBytes)) }
              : {}),
          };

          try {
            await updateDoc(userRef, extendedPatch);
          } catch (updateErr) {
            if (isPermissionDeniedError(updateErr)) {
              await updateDoc(userRef, corePatch);
            } else {
              throw updateErr;
            }
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    });

  userProfileSyncLocks.set(fbUser.uid, run);
  try {
    await run;
  } finally {
    if (userProfileSyncLocks.get(fbUser.uid) === run) {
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
    actionItems: normalizeActionItems(data.actionItems),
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
        const orig = (seg.originalText || seg.text || " ").trim() || " ";
        const eng = (seg.englishText || "").trim();
        const encodedText =
          eng && eng !== orig
            ? `${orig}\n[[VINXA_EN:${(seg.detectedLanguage || "").slice(0, 40)}]]: ${eng}`
            : seg.detectedLanguage && seg.detectedLanguage !== "English"
            ? `${orig}\n[[VINXA_LANG:${seg.detectedLanguage.slice(0, 40)}]]`
            : orig;
        batch.set(segRef, {
          segmentId: safeSegId,
          meetingId,
          ownerId: uid,
          speakerId: (seg.speaker || "Speaker 1").slice(0, 100),
          text: encodedText.slice(0, 8000),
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
    participants: (meeting.participants || []).map((p) => String(p || "").trim()).filter(Boolean).slice(0, 50),
    summary: (meeting.summary || "").slice(0, 25000),
    keyTopics: (meeting.keyTopics || []).map((k) => String(k || "").trim()).filter(Boolean).slice(0, 40),
    keyPoints: (meeting.keyPoints || []).map((k) => String(k || "").trim()).filter(Boolean).slice(0, 60),
    decisions: (meeting.decisions || []).map((k) => String(k || "").trim()).filter(Boolean).slice(0, 60),
    unresolvedQuestions: (meeting.unresolvedQuestions || []).map((k) => String(k || "").trim()).filter(Boolean).slice(0, 40),
    uncertainties: (meeting.uncertainties || []).map((k) => String(k || "").trim()).filter(Boolean).slice(0, 40),
    actionItems: normalizeActionItems(meeting.actionItems),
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
    if (!existingSnap || !existingSnap.exists()) {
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
      actionItems: normalizeActionItems(meeting.actionItems),
      sentiment: (meeting.sentiment || "Productive").slice(0, 64),
      participants: (meeting.participants || []).slice(0, 50),
      transcript: inlineTranscript,
      transcriptInSubcollection: storeInSubcollection,
      transcriptSegmentCount: fullTranscript.length,
      searchKeywords: buildSearchKeywords(meeting),
      updatedAt: serverTimestamp(),
    });
  } catch (err: any) {
    if (err?.code === "not-found") {
      await saveMeetingToFirestore(uid, meeting);
      return;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMeetingTitleInFirestore(
  uid: string,
  meeting: MeetingRecord
): Promise<void> {
  const db = requireFirestoreInstance();
  const path = `users/${uid}/meetings/${meeting.id}`;
  const meetingRef = doc(db, "users", uid, "meetings", meeting.id);
  try {
    const existingSnap = await getDoc(meetingRef).catch(() => null);
    if (!existingSnap || !existingSnap.exists()) {
      await saveMeetingToFirestore(uid, meeting);
      return;
    }
    await updateDoc(meetingRef, {
      title: (meeting.title || "Untitled Meeting").slice(0, 200),
      searchKeywords: buildSearchKeywords(meeting),
      updatedAt: serverTimestamp(),
    });
  } catch (err: any) {
    if (err?.code === "not-found") {
      await saveMeetingToFirestore(uid, meeting);
      return;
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
      const rawText = String(data.text || "");
      let text = rawText;
      let originalText: string | undefined;
      let englishText: string | undefined;
      let detectedLanguage: string | undefined;

      const enMatch = rawText.match(/^([\s\S]*)\n\[\[VINXA_EN:([^\]]*)\]\]:\s*([\s\S]+)$/);
      if (enMatch) {
        text = enMatch[1].trim();
        originalText = text;
        detectedLanguage = enMatch[2].trim() || undefined;
        englishText = enMatch[3].trim();
      } else {
        const langMatch = rawText.match(/^([\s\S]*)\n\[\[VINXA_LANG:([^\]]+)\]\]$/);
        if (langMatch) {
          text = langMatch[1].trim();
          originalText = text;
          detectedLanguage = langMatch[2].trim() || undefined;
        }
      }

      return {
        id: data.segmentId || d.id,
        speaker,
        speakerId: speaker,
        text,
        ...(originalText ? { originalText } : {}),
        ...(englishText ? { englishText } : {}),
        ...(detectedLanguage ? { detectedLanguage } : {}),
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
  actionItems: ActionItem[],
  fallbackMeeting?: MeetingRecord
): Promise<void> {
  const db = requireFirestoreInstance();
  const path = `users/${uid}/meetings/${meetingId}`;
  const meetingRef = doc(db, "users", uid, "meetings", meetingId);
  try {
    const existingSnap = await getDoc(meetingRef).catch(() => null);
    if (!existingSnap || !existingSnap.exists()) {
      if (fallbackMeeting) {
        await saveMeetingToFirestore(uid, {
          ...fallbackMeeting,
          actionItems,
        });
      }
      return;
    }

    await updateDoc(meetingRef, {
      actionItems: normalizeActionItems(actionItems),
      updatedAt: serverTimestamp(),
    });
  } catch (err: any) {
    if (err?.code === "not-found" && fallbackMeeting) {
      await saveMeetingToFirestore(uid, {
        ...fallbackMeeting,
        actionItems,
      });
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
  const db = requireFirestoreInstance();
  const path = `users/${uid}/meetings/${meeting.id}`;
  const meetingRef = doc(db, "users", uid, "meetings", meeting.id);
  try {
    const existingSnap = await getDoc(meetingRef).catch(() => null);
    if (!existingSnap || !existingSnap.exists()) {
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
      actionItems: normalizeActionItems(meeting.actionItems),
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
    if (err?.code === "not-found") {
      await saveMeetingToFirestore(uid, {
        ...meeting,
        transcript,
        participants,
      });
      return;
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
  const db = requireFirestoreInstance();
  const path = `users/${uid}/meetings/${meetingId}`;
  const meetingRef = doc(db, "users", uid, "meetings", meetingId);
  try {
    const existingSnap = await getDoc(meetingRef).catch(() => null);
    if (!existingSnap || !existingSnap.exists()) {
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
    if (err?.code === "not-found" && fallbackMeeting) {
      await saveMeetingToFirestore(uid, {
        ...fallbackMeeting,
        shareEnabled,
        shareToken,
        sharedAt,
      });
      return;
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
    actionItems: normalizeActionItems(meeting.actionItems),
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

export async function attachRecordingMetadataInFirestore(
  uid: string,
  meetingId: string,
  meta: {
    recordingPath: string;
    recordingMimeType: string;
    recordingSizeBytes: number;
  }
): Promise<void> {
  try {
    const db = requireFirestoreInstance();
    const meetingRef = doc(db, "users", uid, "meetings", meetingId);
    const snap = await getDoc(meetingRef).catch(() => null);
    if (!snap || !snap.exists()) return;
    await updateDoc(meetingRef, {
      recordingPath: meta.recordingPath,
      recordingMimeType: meta.recordingMimeType,
      recordingSizeBytes: meta.recordingSizeBytes,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Gracefully handle recording metadata update failure
  }
}

export async function uploadMeetingRecordingToStorage(
  uid: string,
  meetingId: string,
  blob: Blob,
  mimeType: string,
  options?: { skipFirestoreUpdate?: boolean }
): Promise<{
  recordingPath: string;
  recordingMimeType: string;
  recordingSizeBytes: number;
} | null> {
  if (!storage || !blob || blob.size === 0) return null;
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

    const meta = {
      recordingPath,
      recordingMimeType: cleanMime,
      recordingSizeBytes: blob.size,
    };

    if (!options?.skipFirestoreUpdate) {
      await attachRecordingMetadataInFirestore(uid, meetingId, meta);
    }

    return meta;
  } catch {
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
