import React, { useState, useEffect, useRef } from "react";
import {
  Mic,
  Video as VideoIcon,
  Share2,
  FileText,
  Search,
  Clock,
  CheckCircle2,
  AlertCircle,
  Download,
  Copy,
  Trash2,
  ArrowLeft,
  Send,
  Shield,
  Settings,
  ChevronRight,
  Calendar,
  Check,
  RefreshCw,
  MessageSquare,
  X,
  Sun,
  Moon,
  Lock,
  User,
  Mail,
  LogOut,
  LayoutGrid,
  History,
  ListChecks,
  Bell,
  Sliders,
  Menu,
  HelpCircle,
  Monitor,
  Star,
  ExternalLink,
  Volume2,
  Eye,
  EyeOff,
  Languages,
  XCircle,
} from "lucide-react";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signOut,
  sendPasswordResetEmail,
  updateProfile,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
} from "firebase/auth";
import {
  collection,
  limit,
  orderBy,
  query,
  onSnapshot,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { logEvent } from "firebase/analytics";
import {
  auth,
  db,
  googleProvider,
  getFirebaseAnalytics,
  isFirebaseConfigured,
  firebaseInitError,
  OperationType,
  handleFirestoreError,
} from "./lib/firebase";
import { SpeakerPill } from "./components/SpeakerPill";
import { SpeakerManagementPanel } from "./components/SpeakerManagementPanel";
import { SummarySkeleton } from "./components/SummarySkeleton";
import { BrandMark } from "./components/BrandMark";
import {
  AskMeetingsDrawer,
  type MeetingHighlightFocus,
} from "./components/AskMeetingsDrawer";
import type { SavedMeeting } from "./services/askMeetingsService";
import { LandingPage } from "./components/LandingPage";
import { AdminPanel } from "./components/AdminPanel";
import {
  SUPER_ADMIN_EMAILS,
  type SubAdminRecord,
  type UserLiveQuotaState,
} from "./types/admin";
import {
  checkUserBanned,
  checkUserIsAdmin,
  subscribeOwnSubAdminDocFirestore,
  subscribeUserAccountQuotaState,
  syncCurrentSignedInUser,
} from "./services/adminStore";
import {
  StartMeetingModal,
  type PendingTabCaptureStep,
} from "./components/StartMeetingModal";
import { LiveMeetingStudio } from "./components/LiveMeetingStudio";
import { SharedMeetingView } from "./components/SharedMeetingView";
import { AudioWaveformBar } from "./components/AudioWaveformBar";
import {
  AudioCapturePipeline,
  EMPTY_SPECTRUM_BINS,
  MeetingCaptureSocket,
  acquireCombinedTabAndMic,
  acquireMicrophoneStream,
  classifyMediaErrorPermission,
  createEmptySourcesSnapshot,
  getPermissionRecoveryInstructions,
  listAudioInputDevices,
  queryMicrophonePermission,
  requestMicAccessForDeviceList,
  startMicrophoneInputTest,
  stopAllActiveCaptureStreams,
  stopStreamTracks,
  unlockAudioContextSync,
  type AcquiredCaptureStream,
  type AudioInputDeviceOption,
  type MicPermissionState,
  type RecordedAudioResult,
  type WsConnectionState,
} from "./services/meetingCaptureClient";
import {
  getStoredMeetingTemplates,
  saveMeetingTemplate,
  deleteMeetingTemplate,
} from "./services/meetingTemplates";
import type { MeetingTemplate } from "./types/meeting";
import {
  deleteAllMeetingsServerApi,
  deleteMeetingServerApi,
  enableMeetingShareApi,
  fetchMeetingByIdApi,
  finalizeRoomServerApi,
  getFirebaseAuthHeaders,
  postGeminiApi,
  revokeMeetingShareApi,
  searchMeetingsApi,
  syncMeetingsToServer,
} from "./services/meetingsApi";
import {
  attachRecordingMetadataInFirestore,
  deleteMeetingFromFirestore,
  fetchMeetingByIdFromFirestore,
  fetchMeetingsPageFromFirestore,
  getMeetingRecordingDownloadUrl,
  loadFullMeetingTranscript,
  mapFirestoreDocToMeeting,
  publishSharedMeetingSnapshot,
  revokeSharedMeetingSnapshot,
  saveMeetingToFirestore,
  syncUserProfileToFirestore,
  updateMeetingActionItemsInFirestore,
  updateMeetingReportInFirestore,
  updateMeetingShareInFirestore,
  updateMeetingTitleInFirestore,
  updateMeetingTranscriptAndSpeakersInFirestore,
  uploadMeetingRecordingToStorage,
} from "./services/firestoreMeetings";
import type {
  CaptureSource,
  CaptureSourcesSnapshot,
  DetectedParticipant,
  InterimTranscriptState,
  LiveIntelligence,
  MeetingRecord,
  MeetingSummaryReport,
  PermissionStatus,
  RecordingLifecycleState,
  SearchResultItem,
  ServerWsMessage,
  TabVisualParticipantSnapshot,
  TranscriptItem,
} from "./types/meeting";
import {
  exportMeetingToPdf,
  previewPdfMeetingData,
} from "./utils/exportMeetingPdf";
import {
  applyBulkSpeakerMappingsToMeeting,
  applySpeakerRenameToLiveIntelligence,
  applySpeakerRenameToMeeting,
  deriveParticipantsFromTranscript,
} from "./utils/speakerUtils";
import {
  SpeakerIdentityTracker,
  isGenericSpeakerLabel,
  sanitizeDetectedParticipantName,
} from "./utils/speakerIdentity";
import {
  buildDualReminderNotice,
  formatActionDateTime,
  getActionItemDeadlineStatus,
  parseActionItemDeadlineMs,
  resolveDeadlineIsoFromText,
  type DualReminderNotice,
} from "./utils/actionItemUtils";

interface UserAccount {
  uid: string;
  username: string;
  email: string;
  createdAt: string;
}

type WorkspaceView =
  | "dashboard"
  | "live"
  | "review"
  | "history"
  | "search"
  | "tasks"
  | "shared"
  | "settings"
  | "admin";

function parseDurationSeconds(duration: string): number {
  const parts = (duration || "").split(":").map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function formatTotalDuration(totalSecs: number): string {
  if (totalSecs <= 0) return "0m 00s";
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m ${secs.toString().padStart(2, "0")}s`;
}

function getSharedTokenFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  const match = window.location.pathname.match(/^\/(shared|meeting)\/([^/]+)$/);
  return match ? decodeURIComponent(match[2]) : null;
}

const PENDING_MEETINGS_KEY = "vinxa_pending_meetings";

function loadLocalPendingMeetings(): MeetingRecord[] {
  try {
    const raw = localStorage.getItem(PENDING_MEETINGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function upsertLocalPendingMeeting(meeting: MeetingRecord): void {
  try {
    const existing = loadLocalPendingMeetings().filter((m) => m.id !== meeting.id);
    localStorage.setItem(
      PENDING_MEETINGS_KEY,
      JSON.stringify([meeting, ...existing].slice(0, 10))
    );
  } catch {
    // Ignore storage quota errors
  }
}

function removeLocalPendingMeeting(meetingId: string): void {
  try {
    const remaining = loadLocalPendingMeetings().filter((m) => m.id !== meetingId);
    if (remaining.length === 0) {
      localStorage.removeItem(PENDING_MEETINGS_KEY);
    } else {
      localStorage.setItem(PENDING_MEETINGS_KEY, JSON.stringify(remaining));
    }
  } catch {
    // Ignore storage quota errors
  }
}

const ACTIVE_ROOM_SESSION_KEY = "vinxa_active_room_session";
const ACTIVE_ROOM_SNAPSHOT_PREFIX = "vinxa_room_";
const REVIEW_MEETING_ID_KEY = "vinxa_review_meeting_id";
const LAST_WORKSPACE_ROUTE_KEY = "vinxa_last_workspace_route";

const WORKSPACE_VIEW_PATHS: Record<Exclude<WorkspaceView, "live" | "review">, string> = {
  dashboard: "/dashboard",
  history: "/meetings",
  search: "/search",
  tasks: "/tasks",
  shared: "/shared-notes",
  settings: "/settings",
  admin: "/admin",
};

interface ParsedWorkspaceLocation {
  view: WorkspaceView;
  roomId?: string;
  meetingId?: string;
  focusTs?: string;
  isWorkspaceRoute: boolean;
}

function parseWorkspaceLocation(useSessionFallback = true): ParsedWorkspaceLocation {
  if (typeof window === "undefined") {
    return { view: "dashboard", isWorkspaceRoute: false };
  }

  const parsePathAndQuery = (rawPath: string, rawSearch: string): ParsedWorkspaceLocation | null => {
    const pathname = rawPath.replace(/\/+$/, "") || "/";
    const params = new URLSearchParams(rawSearch);

    const roomMatch = pathname.match(/^\/(?:room|live)\/([^/]+)$/);
    if (roomMatch) {
      return {
        view: "live",
        roomId: decodeURIComponent(roomMatch[1]),
        isWorkspaceRoute: true,
      };
    }
    if (pathname === "/room" || pathname === "/live") {
      return {
        view: "live",
        roomId: params.get("room") || undefined,
        isWorkspaceRoute: true,
      };
    }

    const reviewMatch = pathname.match(/^\/review\/([^/]+)$/);
    if (reviewMatch) {
      return {
        view: "review",
        meetingId: decodeURIComponent(reviewMatch[1]),
        focusTs: params.get("ts") || undefined,
        isWorkspaceRoute: true,
      };
    }
    if (pathname === "/review") {
      return {
        view: "review",
        meetingId: params.get("id") || undefined,
        focusTs: params.get("ts") || undefined,
        isWorkspaceRoute: true,
      };
    }

    if (pathname === "/dashboard") return { view: "dashboard", isWorkspaceRoute: true };
    if (pathname === "/meetings" || pathname === "/history") {
      return { view: "history", isWorkspaceRoute: true };
    }
    if (pathname === "/search") return { view: "search", isWorkspaceRoute: true };
    if (pathname === "/tasks") return { view: "tasks", isWorkspaceRoute: true };
    if (pathname === "/shared-notes" || pathname === "/shared") {
      return { view: "shared", isWorkspaceRoute: true };
    }
    if (pathname === "/settings") return { view: "settings", isWorkspaceRoute: true };
    if (pathname === "/admin") return { view: "admin", isWorkspaceRoute: true };

    const viewParam = params.get("view");
    if (viewParam === "live") {
      return {
        view: "live",
        roomId: params.get("room") || undefined,
        isWorkspaceRoute: true,
      };
    }
    if (viewParam === "review") {
      return {
        view: "review",
        meetingId: params.get("id") || undefined,
        isWorkspaceRoute: true,
      };
    }
    if (
      viewParam === "dashboard" ||
      viewParam === "history" ||
      viewParam === "search" ||
      viewParam === "tasks" ||
      viewParam === "shared" ||
      viewParam === "settings"
    ) {
      return { view: viewParam, isWorkspaceRoute: true };
    }

    return null;
  };

  const direct = parsePathAndQuery(window.location.pathname, window.location.search);
  if (direct) return direct;

  if (useSessionFallback && (window.location.pathname === "/" || window.location.pathname === "")) {
    try {
      const savedRoute = sessionStorage.getItem(LAST_WORKSPACE_ROUTE_KEY);
      if (savedRoute) {
        const url = new URL(savedRoute, window.location.origin);
        const restored = parsePathAndQuery(url.pathname, url.search);
        if (restored) return restored;
      }
    } catch {}
  }

  return { view: "dashboard", isWorkspaceRoute: false };
}

export interface ActiveRoomSnapshot {
  sessionId: string;
  meetingTitle: string;
  captureSource: CaptureSource;
  sourceLabel: string;
  startedAtMs: number;
  lastSavedAtMs: number;
  recordingSeconds: number;
  transcript: TranscriptItem[];
  speakers: string[];
  speakerAliases: Record<string, string>;
  liveIntelligence: LiveIntelligence;
  isMicMuted: boolean;
  recordingState: RecordingLifecycleState;
  manualPause?: boolean;
}

function isFreshRoomSnapshot(parsed: ActiveRoomSnapshot | null): parsed is ActiveRoomSnapshot {
  return Boolean(
    parsed &&
      parsed.sessionId &&
      Date.now() - (parsed.lastSavedAtMs || 0) < 24 * 3600 * 1000
  );
}

function loadSavedActiveRoom(preferredRoomId?: string): ActiveRoomSnapshot | null {
  try {
    if (preferredRoomId) {
      const roomSpecific =
        localStorage.getItem(`${ACTIVE_ROOM_SNAPSHOT_PREFIX}${preferredRoomId}`) ||
        sessionStorage.getItem(`${ACTIVE_ROOM_SNAPSHOT_PREFIX}${preferredRoomId}`);
      if (roomSpecific) {
        const parsed = JSON.parse(roomSpecific) as ActiveRoomSnapshot;
        if (isFreshRoomSnapshot(parsed)) return parsed;
      }
    }

    const raw =
      localStorage.getItem(ACTIVE_ROOM_SESSION_KEY) ||
      sessionStorage.getItem(ACTIVE_ROOM_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveRoomSnapshot;
    if (isFreshRoomSnapshot(parsed)) {
      if (!preferredRoomId || parsed.sessionId === preferredRoomId) {
        return parsed;
      }
    }
  } catch {}
  return null;
}

function saveActiveRoom(snapshot: ActiveRoomSnapshot): void {
  try {
    const str = JSON.stringify(snapshot);
    localStorage.setItem(ACTIVE_ROOM_SESSION_KEY, str);
    sessionStorage.setItem(ACTIVE_ROOM_SESSION_KEY, str);
    localStorage.setItem(`${ACTIVE_ROOM_SNAPSHOT_PREFIX}${snapshot.sessionId}`, str);
    sessionStorage.setItem(`${ACTIVE_ROOM_SNAPSHOT_PREFIX}${snapshot.sessionId}`, str);
  } catch {}
}

function clearSavedActiveRoom(roomId?: string): void {
  try {
    if (roomId) {
      localStorage.removeItem(`${ACTIVE_ROOM_SNAPSHOT_PREFIX}${roomId}`);
      sessionStorage.removeItem(`${ACTIVE_ROOM_SNAPSHOT_PREFIX}${roomId}`);
      const currentRaw =
        localStorage.getItem(ACTIVE_ROOM_SESSION_KEY) ||
        sessionStorage.getItem(ACTIVE_ROOM_SESSION_KEY);
      if (currentRaw) {
        const parsed = JSON.parse(currentRaw) as ActiveRoomSnapshot;
        if (parsed?.sessionId && parsed.sessionId !== roomId) {
          return;
        }
      }
    }
    localStorage.removeItem(ACTIVE_ROOM_SESSION_KEY);
    sessionStorage.removeItem(ACTIVE_ROOM_SESSION_KEY);
  } catch {}
}

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; errorMessage: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, errorMessage: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-zinc-900 border border-zinc-800 rounded-xl p-6 space-y-4 text-center">
            <AlertCircle className="w-9 h-9 text-rose-400 mx-auto" />
            <h2 className="text-base font-semibold">Something went wrong</h2>
            <p className="text-xs text-zinc-400 break-words">{this.state.errorMessage}</p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function VinxaApp() {
  // Public read-only shared route check & initial workspace route parsing
  const [sharedRouteToken, setSharedRouteToken] = useState<string | null>(() =>
    getSharedTokenFromLocation()
  );
  const initialRoute = useRef<ParsedWorkspaceLocation>(parseWorkspaceLocation(true)).current;
  const initialUrlOnlyRoute = useRef<ParsedWorkspaceLocation>(parseWorkspaceLocation(false)).current;

  // Auth state
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);

  const [authMode, setAuthMode] = useState<"login" | "signup" | "reset">("login");
  const [showAuthPortal, setShowAuthPortal] = useState(
    () => initialUrlOnlyRoute.isWorkspaceRoute
  );
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [signupUsername, setSignupUsername] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [signupConfirm, setSignupConfirm] = useState("");
  const [resetEmail, setResetEmail] = useState("");
  const [resetSuccess, setResetSuccess] = useState("");
  const [authError, setAuthError] = useState("");

  const [showLoginPassword, setShowLoginPassword] = useState(false);
   const [showSignupPassword, setShowSignupPassword] = useState(false);
   const [showSignupConfirm, setShowSignupConfirm] = useState(false);
   const [showCurrentPassword, setShowCurrentPassword] = useState(false);
   const [showNewPassword, setShowNewPassword] = useState(false);

   // Workspace Preferences & Settings state
  const [showAskMeetingsDrawer, setShowAskMeetingsDrawer] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [exportStatus, setExportStatus] = useState<"" | "pdf" | "pdf-preview" | "md" | "json">("");
  const [pdfExportMode, setPdfExportMode] = useState<"download" | "preview">("download");
  const [updateUsername, setUpdateUsername] = useState("");
  const [currentPasswordInput, setCurrentPasswordInput] = useState("");
  const [newPasswordInput, setNewPasswordInput] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [settingsSuccess, setSettingsSuccess] = useState("");
  const [syncNotice, setSyncNotice] = useState("");
  const [isAccountBanned, setIsAccountBanned] = useState(false);
  const [autoSummarize, setAutoSummarize] = useState<boolean>(() => {
    const saved = localStorage.getItem("vinxa_auto_summarize");
    return saved ? JSON.parse(saved) : true;
  });
  const [defaultCaptureSource, setDefaultCaptureSource] = useState<CaptureSource>(() => {
    const saved = localStorage.getItem("vinxa_default_source");
    return saved === "tab" ? "tab" : "microphone";
  });
  const [defaultMicDeviceId, setDefaultMicDeviceId] = useState<string>(() => {
    return localStorage.getItem("vinxa_default_mic_id") || "";
  });

  // Microphone Test in Settings
  const [settingsMicPerm, setSettingsMicPerm] = useState<MicPermissionState>("unknown");
  const [settingsMicDevices, setSettingsMicDevices] = useState<AudioInputDeviceOption[]>([]);
  const [micTestActive, setMicTestActive] = useState(false);
  const [micTestRms, setMicTestRms] = useState(0);
  const [micTestBins, setMicTestBins] = useState<number[]>(EMPTY_SPECTRUM_BINS);
  const [micTestError, setMicTestError] = useState("");
  const stopMicTestRef = useRef<(() => Promise<void>) | null>(null);

  // Privacy Delete All confirmation
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [deletingAllBusy, setDeletingAllBusy] = useState(false);

  const [templates, setTemplates] = useState<MeetingTemplate[]>(() => getStoredMeetingTemplates());
  const [newTplName, setNewTplName] = useState("");
  const [newTplDesc, setNewTplDesc] = useState("");
  const [newTplPrefix, setNewTplPrefix] = useState("");

  const handleAddTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTplName.trim()) return;
    const newTpl: MeetingTemplate = {
      id: `tpl-${Date.now()}`,
      name: newTplName.trim(),
      description: newTplDesc.trim() || "Custom meeting structure",
      defaultCaptureSource: "tab",
      suggestedTitlePrefix: newTplPrefix.trim() || newTplName.trim(),
      agendaItems: ["Agenda discussion", "Decisions & next steps"],
    };
    const updated = saveMeetingTemplate(newTpl);
    setTemplates(updated);
    setNewTplName("");
    setNewTplDesc("");
    setNewTplPrefix("");
    setSettingsSuccess("Meeting template added successfully.");
  };

  const handleDeleteTemplate = (id: string) => {
    const updated = deleteMeetingTemplate(id);
    setTemplates(updated);
    setSettingsSuccess("Meeting template removed.");
  };

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem("vinxa_dark_mode");
    return saved ? JSON.parse(saved) : true;
  });

  useEffect(() => {
    localStorage.setItem("vinxa_dark_mode", JSON.stringify(darkMode));
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem("vinxa_auto_summarize", JSON.stringify(autoSummarize));
  }, [autoSummarize]);

  useEffect(() => {
    localStorage.setItem("vinxa_default_source", defaultCaptureSource);
  }, [defaultCaptureSource]);

  useEffect(() => {
    localStorage.setItem("vinxa_default_mic_id", defaultMicDeviceId);
  }, [defaultMicDeviceId]);

  // Active Room Recovery Snapshot (loaded once on component initialization)
  const initialActiveRoom = useRef<ActiveRoomSnapshot | null>(
    loadSavedActiveRoom(initialRoute.roomId)
  ).current;

  // Navigation & Meeting Archive State
  const [currentView, setCurrentView] = useState<WorkspaceView>(() => {
    if (initialRoute.isWorkspaceRoute) {
      return initialRoute.view;
    }
    if (initialActiveRoom && initialActiveRoom.sessionId) {
      return "live";
    }
    return "dashboard";
  });
  const [pendingRoomId, setPendingRoomId] = useState<string | null>(
    () =>
      initialRoute.roomId ||
      (!initialRoute.isWorkspaceRoute ? initialActiveRoom?.sessionId || null : null)
  );
  const [pendingReviewId, setPendingReviewId] = useState<string | null>(
    () =>
      initialRoute.meetingId ||
      (initialRoute.view === "review"
        ? localStorage.getItem(REVIEW_MEETING_ID_KEY)
        : null)
  );
  const [roomHydrating, setRoomHydrating] = useState(false);
  const [roomNotFound, setRoomNotFound] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewNotFound, setReviewNotFound] = useState(false);
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [meetingsLoading, setMeetingsLoading] = useState(false);

  const [adminSyncTick, setAdminSyncTick] = useState(0);
  const [adminBootstrapDone, setAdminBootstrapDone] = useState(false);
  const [ownSubAdminRecord, setOwnSubAdminRecord] = useState<SubAdminRecord | null>(null);
  const [userQuotaState, setUserQuotaState] = useState<UserLiveQuotaState | null>(null);

  useEffect(() => {
    if (!currentUser?.email) {
      setIsAccountBanned(false);
      setAdminBootstrapDone(false);
      setOwnSubAdminRecord(null);
      setUserQuotaState(null);
      return;
    }
    syncCurrentSignedInUser(currentUser, meetings.length);
    const refreshFromCache = () => {
      setIsAccountBanned(checkUserBanned(currentUser.email));
      setAdminSyncTick((t) => t + 1);
    };
    refreshFromCache();

    const unsubSubAdmin = subscribeOwnSubAdminDocFirestore(
      currentUser.email,
      (subDoc) => {
        setOwnSubAdminRecord(subDoc);
        setAdminBootstrapDone(true);
        setAdminSyncTick((t) => t + 1);
      },
      () => {
        setAdminBootstrapDone(true);
      }
    );

    const unsubQuota = subscribeUserAccountQuotaState(
      currentUser.uid,
      currentUser.email,
      (quota) => {
        setUserQuotaState(quota);
        setIsAccountBanned(quota.isBanned);
        setAdminSyncTick((t) => t + 1);
      }
    );

    window.addEventListener("vinxa_admin_sync", refreshFromCache);
    window.addEventListener("storage", refreshFromCache);
    return () => {
      unsubSubAdmin();
      unsubQuota();
      window.removeEventListener("vinxa_admin_sync", refreshFromCache);
      window.removeEventListener("storage", refreshFromCache);
    };
  }, [currentUser?.email, currentUser?.uid]);

  useEffect(() => {
    if (!auth?.currentUser || !db || !currentUser) return;
    syncCurrentSignedInUser(currentUser, meetings.length);
    const totalStorageBytes = meetings.reduce(
      (sum, m) => sum + (typeof m.recordingSizeBytes === "number" ? m.recordingSizeBytes : 0),
      0
    );
    syncUserProfileToFirestore(auth.currentUser, {
      username: currentUser.username,
      meetingsCount: meetings.length,
      storageUsedBytes: totalStorageBytes,
      markLogin: false,
    }).catch(() => {});
  }, [currentUser?.uid, meetings.length]);
  const [selectedMeeting, setSelectedMeeting] = useState<MeetingRecord | null>(null);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [retryingReport, setRetryingReport] = useState(false);
  const [speakerPanelBusy, setSpeakerPanelBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [taskFilter, setTaskFilter] = useState<"all" | "open" | "completed">("all");

  // Paginated Meeting History State (cursor-based Firestore pagination)
  const [historyPages, setHistoryPages] = useState<MeetingRecord[]>([]);
  const [historyCursor, setHistoryCursor] =
    useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");

  // Authenticated Storage Recording Playback State
  const [recordingAudioUrl, setRecordingAudioUrl] = useState<string>("");
  const [recordingAudioLoading, setRecordingAudioLoading] = useState(false);
  const [recordingAudioError, setRecordingAudioError] = useState("");

  // Search Page State (server-backed)
  const [dedicatedSearchQuery, setDedicatedSearchQuery] = useState("");
  const [dedicatedSearchSentiment, setDedicatedSearchSentiment] = useState("All");
  const [dedicatedSearchResults, setDedicatedSearchResults] = useState<SearchResultItem[]>([]);
  const [dedicatedSearchLoading, setDedicatedSearchLoading] = useState(false);
  const [dedicatedSearchError, setDedicatedSearchError] = useState("");

  // Start New Meeting Modal & Unified 10-State Capture Engine
  const [showStartModal, setShowStartModal] = useState(false);
  const [launchTitle, setLaunchTitle] = useState("");
  const [launchBusySource, setLaunchBusySource] = useState<CaptureSource | null>(null);
  const [launchError, setLaunchError] = useState("");
  const [pendingTabStep, setPendingTabStep] = useState<PendingTabCaptureStep | null>(null);
  const [liveAlert, setLiveAlert] = useState<{ title: string; source: CaptureSource } | null>(
    null
  );
  const [dualReminders, setDualReminders] = useState<DualReminderNotice[]>([]);
  const [actionNowMs, setActionNowMs] = useState<number>(() => Date.now());
  const notifiedReminderKeysRef = useRef<Set<string>>(new Set());

  // Live Meeting Studio 10-State Lifecycle
  const [recordingState, setRecordingState] = useState<RecordingLifecycleState>(() =>
    initialActiveRoom ? "paused" : "idle"
  );
  const [meetingTitle, setMeetingTitle] = useState(() =>
    initialActiveRoom?.meetingTitle || `Team Sync — ${new Date().toLocaleDateString()}`
  );
  const [isMicMuted, setIsMicMuted] = useState(() =>
    Boolean(initialActiveRoom?.isMicMuted)
  );
  const [recordingSeconds, setRecordingSeconds] = useState(() =>
    initialActiveRoom?.recordingSeconds || 0
  );
  const [captureSource, setCaptureSource] = useState<CaptureSource>(() =>
    initialActiveRoom?.captureSource || "microphone"
  );
  const [sourceLabel, setSourceLabel] = useState<string>(() =>
    initialActiveRoom?.sourceLabel || "Microphone"
  );
  const [captureSources, setCaptureSources] = useState<CaptureSourcesSnapshot>(() =>
    createEmptySourcesSnapshot(initialActiveRoom?.captureSource || "microphone")
  );
  const [hasActiveAudio, setHasActiveAudio] = useState(false);
  const [spectrumBins, setSpectrumBins] = useState<number[]>(EMPTY_SPECTRUM_BINS);
  const [liveRmsLevel, setLiveRmsLevel] = useState<number>(0);
  const [wsState, setWsState] = useState<WsConnectionState>("idle");
  const [wsReconnectAttempt, setWsReconnectAttempt] = useState(0);
  const [inFlightChunks, setInFlightChunks] = useState(0);
  const [streamEndedReason, setStreamEndedReason] = useState(() =>
    initialActiveRoom
      ? "Meeting room restored from database after page refresh."
      : ""
  );
  const [interruptionReason, setInterruptionReason] = useState("");
  const [studioError, setStudioError] = useState("");

  const [speakers, setSpeakers] = useState<string[]>(() =>
    initialActiveRoom?.speakers || []
  );
  const [transcript, setTranscript] = useState<TranscriptItem[]>(() =>
    initialActiveRoom?.transcript || []
  );
  const [interimTranscript, setInterimTranscript] =
    useState<InterimTranscriptState | null>(null);
  const [liveIntelligence, setLiveIntelligence] = useState<LiveIntelligence>(() =>
    initialActiveRoom?.liveIntelligence || {
      keyPoints: [],
      topics: [],
      decisions: [],
      unresolvedQuestions: [],
      emergingActionItems: [],
      updatedAt: "",
    }
  );
  const [detectedRoster, setDetectedRoster] = useState<DetectedParticipant[]>([]);
  const [meetingPlatform, setMeetingPlatform] = useState<string>("");
  const [detectedParticipantCount, setDetectedParticipantCount] = useState<number>(0);
  const [activeVisualSpeaker, setActiveVisualSpeaker] = useState<string>("");
  const [liveIntelligenceLoading, setLiveIntelligenceLoading] = useState<boolean>(false);

  // Review Report View State
  const [reviewTranscriptView, setReviewTranscriptView] = useState<
    "chronological" | "by-speaker"
  >("chronological");
  const [reviewLanguageMode, setReviewLanguageMode] = useState<
    "both" | "original" | "english"
  >("both");
  const [reviewSpeakerFilter, setReviewSpeakerFilter] = useState<string>("All");
  const [reviewOnlyHighlighted, setReviewOnlyHighlighted] = useState(false);
  const [pendingFocus, setPendingFocus] = useState<MeetingHighlightFocus | null>(() =>
    initialRoute.focusTs ? { timestamp: initialRoute.focusTs } : null
  );
  const [spotlightUtteranceId, setSpotlightUtteranceId] = useState<string | null>(null);
  const [qaQuestion, setQaQuestion] = useState("");
  const [qaAnswer, setQaAnswer] = useState("");
  const [qaLoading, setQaLoading] = useState(false);

  // Archive Filter & Share Modal State
  const [archiveSearchQuery, setArchiveSearchQuery] = useState("");
  const [filterSentiment, setFilterSentiment] = useState("All");
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState("");
  const [shareLinkCopied, setShareLinkCopied] = useState(false);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pipelineRef = useRef<AudioCapturePipeline | null>(null);
  const socketRef = useRef<MeetingCaptureSocket | null>(null);
  const pendingTabCaptureRef = useRef<{
    tab: AcquiredCaptureStream;
    audioContext: AudioContext | null;
    title: string;
    micDeviceId?: string;
    micDeviceLabel?: string;
    cleanupTrackListener?: () => void;
  } | null>(null);
  const sessionIdRef = useRef<string>(initialActiveRoom?.sessionId || "");
  const lastChunkSeqRef = useRef<number>(0);
  const captureLockRef = useRef<boolean>(false);
  const deletedIdsRef = useRef<Set<string>>(new Set());
  const autoResumedRoomsRef = useRef<Set<string>>(new Set());
  const manualPausedRoomRef = useRef<boolean>(Boolean(initialActiveRoom?.manualPause));
  const finalizeResolverRef = useRef<
    ((msg: Extract<ServerWsMessage, { type: "session:finalized" }> | null) => void) | null
  >(null);

  const meetingTitleRef = useRef(meetingTitle);
  const captureSourceRef = useRef(captureSource);
  const transcriptRef = useRef(transcript);
  const speakersRef = useRef(speakers);
  const speakerAliasesRef = useRef<Record<string, string>>(
    initialActiveRoom?.speakerAliases || {}
  );
  const liveIntelligenceRef = useRef(liveIntelligence);
  const recordingStateRef = useRef<RecordingLifecycleState>(recordingState);
  const identityTrackerRef = useRef<SpeakerIdentityTracker>(new SpeakerIdentityTracker());
  const detectedRosterRef = useRef<DetectedParticipant[]>([]);
  const activeVisualSpeakerRef = useRef<string>("");
  const tabIdentifyInFlightRef = useRef<boolean>(false);
  const httpIntelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const httpIntelInFlightRef = useRef<boolean>(false);
  const lastHttpIntelCountRef = useRef<number>(0);
  const lastHttpIntelAtRef = useRef<number>(0);

  const getLocalParticipantName = (): string => {
    const rawName = currentUser?.username?.trim() || "";
    if (!rawName || rawName.includes("@")) return "";
    return sanitizeDetectedParticipantName(rawName);
  };

  useEffect(() => {
    identityTrackerRef.current.setLocalSpeakerName(getLocalParticipantName());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.username]);

  // Trigger instant participant scan when switching to/from a shared Google Meet or Zoom tab
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (
      currentView !== "live" ||
      captureSource !== "tab" ||
      (recordingState !== "recording" && recordingState !== "connecting")
    ) {
      return;
    }
    let switchTimer: ReturnType<typeof setTimeout> | null = null;
    const handleVisibility = () => {
      if (!pipelineRef.current) return;
      if (switchTimer) clearTimeout(switchTimer);
      const delayMs = document.visibilityState === "hidden" ? 1400 : 450;
      switchTimer = setTimeout(() => {
        void pipelineRef.current?.captureTabVideoFrameNow("manual");
      }, delayMs);
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      if (switchTimer) clearTimeout(switchTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [currentView, captureSource, recordingState]);

  useEffect(() => {
    meetingTitleRef.current = meetingTitle;
  }, [meetingTitle]);

  useEffect(() => {
    captureSourceRef.current = captureSource;
  }, [captureSource]);

  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  useEffect(() => {
    speakersRef.current = speakers;
  }, [speakers]);

  useEffect(() => {
    liveIntelligenceRef.current = liveIntelligence;
  }, [liveIntelligence]);

  useEffect(() => {
    recordingStateRef.current = recordingState;
  }, [recordingState]);

  useEffect(() => {
    if (!liveAlert) return;
    const timeout = setTimeout(() => setLiveAlert(null), 6000);
    return () => clearTimeout(timeout);
  }, [liveAlert]);

  useEffect(() => {
    const ticker = setInterval(() => {
      setActionNowMs(Date.now());
    }, 15000);
    return () => clearInterval(ticker);
  }, []);

  // Build clean URL path for a workspace view
  const buildWorkspacePath = (
    view: WorkspaceView,
    opts?: { meetingId?: string; roomId?: string; focusTs?: string }
  ): string => {
    if (view === "live") {
      const rid = opts?.roomId || pendingRoomId || sessionIdRef.current;
      return rid ? `/room/${encodeURIComponent(rid)}` : "/room";
    }
    if (view === "review") {
      const mid = opts?.meetingId || pendingReviewId || selectedMeeting?.id;
      const base = mid ? `/review/${encodeURIComponent(mid)}` : "/review";
      return mid && opts?.focusTs ? `${base}?ts=${encodeURIComponent(opts.focusTs)}` : base;
    }
    return WORKSPACE_VIEW_PATHS[view] || "/dashboard";
  };

  // Unified workspace navigation helper: keeps URL and sessionStorage stable across reloads
  const navigateToView = (
    view: WorkspaceView,
    opts?: { meetingId?: string; roomId?: string; focusTs?: string; replace?: boolean }
  ) => {
    if (view === "live" && opts?.roomId) {
      setPendingRoomId(opts.roomId);
      setRoomNotFound(false);
    }
    if (view === "review" && opts?.meetingId) {
      setPendingReviewId(opts.meetingId);
      setReviewNotFound(false);
      try {
        localStorage.setItem(REVIEW_MEETING_ID_KEY, opts.meetingId);
      } catch {}
    }
    setCurrentView(view);

    if (typeof window !== "undefined") {
      const targetPath = buildWorkspacePath(view, opts);
      try {
        sessionStorage.setItem(LAST_WORKSPACE_ROUTE_KEY, targetPath);
      } catch {}
      try {
        const currentFull = `${window.location.pathname}${window.location.search}`;
        if (currentFull !== targetPath) {
          if (opts?.replace) {
            window.history.replaceState({}, "", targetPath);
          } else {
            window.history.pushState({}, "", targetPath);
          }
        }
      } catch {}
    }
  };

  // Handle browser Back / Forward buttons across both public shared routes and workspace sections
  useEffect(() => {
    const handlePop = () => {
      const sharedToken = getSharedTokenFromLocation();
      setSharedRouteToken(sharedToken);
      if (sharedToken) return;

      const parsed = parseWorkspaceLocation(false);
      if (parsed.isWorkspaceRoute) {
        setCurrentView(parsed.view);
        if (parsed.view === "live") {
          setPendingRoomId(parsed.roomId || null);
          setRoomNotFound(false);
        }
        if (parsed.view === "review") {
          setPendingReviewId(
            parsed.meetingId || localStorage.getItem(REVIEW_MEETING_ID_KEY) || null
          );
          setReviewNotFound(false);
          if (parsed.focusTs) {
            setPendingFocus({ timestamp: parsed.focusTs });
          }
        }
        try {
          sessionStorage.setItem(
            LAST_WORKSPACE_ROUTE_KEY,
            `${window.location.pathname}${window.location.search}`
          );
        } catch {}
      }
    };
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  // Re-establish WebSocket connection AFTER auth is ready when restoring a live room after reload
  useEffect(() => {
    if (!authReady || !currentUser || currentView !== "live") return;
    if (!sessionIdRef.current || socketRef.current) return;
    if (
      recordingState === "stopping" ||
      recordingState === "processing" ||
      recordingState === "completed"
    ) {
      return;
    }

    const activeId = sessionIdRef.current;
    const socket = new MeetingCaptureSocket({
      sessionId: activeId,
      hasStartedOnce: true,
      getAuthToken: async () =>
        auth?.currentUser ? auth.currentUser.getIdToken() : undefined,
      getSyncPayload: () => ({
        title: meetingTitleRef.current,
        source: captureSourceRef.current,
        transcript: transcriptRef.current,
        speakers: speakersRef.current,
        speakerAliases: speakerAliasesRef.current,
        lastSeq: lastChunkSeqRef.current,
        localSpeakerName: getLocalParticipantName() || undefined,
        participantRoster: detectedRosterRef.current.map((p) => p.name),
      }),
      onMessage: handleServerWsMessage,
      onStateChange: (nextWs, attempt = 0) => {
        setWsState(nextWs);
        setWsReconnectAttempt(attempt);
        if ((nextWs === "closed" || nextWs === "failed") && finalizeResolverRef.current) {
          const resolve = finalizeResolverRef.current;
          finalizeResolverRef.current = null;
          resolve(null);
        }
      },
      onReconnectExhausted: (reason) => {
        setWsState("failed");
        setStudioError(reason);
      },
    });
    socketRef.current = socket;
    socket.connect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, currentUser?.uid, currentView, pendingRoomId, roomHydrating, recordingState]);

  // Continuous auto-save of active room session to browser storage
  useEffect(() => {
    if (
      sessionIdRef.current &&
      (currentView === "live" ||
        recordingState === "recording" ||
        recordingState === "paused" ||
        recordingState === "reconnecting")
    ) {
      saveActiveRoom({
        sessionId: sessionIdRef.current,
        meetingTitle,
        captureSource,
        sourceLabel,
        startedAtMs: Date.now() - recordingSeconds * 1000,
        lastSavedAtMs: Date.now(),
        recordingSeconds,
        transcript,
        speakers,
        speakerAliases: speakerAliasesRef.current,
        liveIntelligence,
        isMicMuted,
        recordingState,
        manualPause: manualPausedRoomRef.current,
      });
    }
  }, [
    currentView,
    meetingTitle,
    captureSource,
    sourceLabel,
    recordingSeconds,
    transcript,
    speakers,
    liveIntelligence,
    isMicMuted,
    recordingState,
  ]);

  // Automatically resume microphone capture after page refresh when room is restored and permission is granted
  useEffect(() => {
    if (!authReady || !currentUser || currentView !== "live" || roomHydrating) return;
    const activeId = sessionIdRef.current;
    if (!activeId || deletedIdsRef.current.has(activeId)) return;
    if (captureSource !== "microphone") return;
    if (manualPausedRoomRef.current) return;
    if (pipelineRef.current || hasActiveAudio) return;
    if (
      recordingState === "stopping" ||
      recordingState === "processing" ||
      recordingState === "completed"
    ) {
      return;
    }
    if (autoResumedRoomsRef.current.has(activeId)) return;
    autoResumedRoomsRef.current.add(activeId);

    let cancelled = false;

    const autoResumeMic = async () => {
      if (captureLockRef.current) return;
      const perm = await queryMicrophonePermission().catch(() => "unknown" as const);
      // Only silently auto-resume after reload when microphone permission is already granted
      if (cancelled || perm !== "granted") return;
      if (pipelineRef.current || sessionIdRef.current !== activeId) return;

      captureLockRef.current = true;
      try {
        const acquired = await acquireMicrophoneStream(defaultMicDeviceId || undefined);
        if (cancelled || sessionIdRef.current !== activeId) {
          stopStreamTracks(acquired.fullStream);
          return;
        }
        await attachAudioPipeline(acquired, "microphone", null, undefined, "granted");
        if (cancelled || sessionIdRef.current !== activeId) return;
        setSourceLabel(acquired.sourceLabel);
        setRecordingState("recording");
        recordingStateRef.current = "recording";
        setStreamEndedReason("");
        setStudioError("");
        setHasActiveAudio(true);
      } catch {
        // Browser requires explicit click (e.g., strict autoplay/gesture policy); keep Pause recovery banner ready
      } finally {
        captureLockRef.current = false;
      }
    };

    autoResumeMic();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, currentUser?.uid, currentView, roomHydrating, captureSource, pendingRoomId, hasActiveAudio]);

  // Debounced sync of live room transcript, speakers, title, and live intelligence to database (Firestore + server store)
  useEffect(() => {
    const activeId = sessionIdRef.current;
    if (!authReady || !currentUser || !activeId) return;
    if (
      recordingState === "stopping" ||
      recordingState === "processing" ||
      recordingState === "completed" ||
      recordingState === "idle"
    ) {
      return;
    }

    const handle = setTimeout(() => {
      if (sessionIdRef.current !== activeId) return;
      const nowMs = Date.now();
      const participants = deriveParticipantsFromTranscript(
        transcriptRef.current,
        speakersRef.current
      );
      const roomRecord: MeetingRecord = {
        id: activeId,
        title: meetingTitleRef.current.trim() || "Untitled Meeting",
        date: new Date().toLocaleString(),
        duration: formatTime(recordingSeconds),
        participants,
        transcript: [...transcriptRef.current],
        summary: "Live meeting session in progress...",
        keyTopics: liveIntelligenceRef.current.topics,
        keyPoints: liveIntelligenceRef.current.keyPoints,
        decisions: liveIntelligenceRef.current.decisions,
        unresolvedQuestions: liveIntelligenceRef.current.unresolvedQuestions,
        uncertainties: [],
        actionItems: liveIntelligenceRef.current.emergingActionItems.map((item, idx) => ({
          id: `act-${idx}-${nowMs}`,
          task: item.task,
          assignee: item.assignee || "Unassigned (not specified)",
          role: item.role || "Not specified",
          assignedBy: item.assignedBy || currentUser?.username || currentUser?.email || "Meeting Host",
          assignedAt: new Date(nowMs).toISOString(),
          deadline: item.deadline || "Not specified",
          ...(item.deadlineAt ? { deadlineAt: item.deadlineAt } : {}),
          completed: false,
          uncertain: Boolean(item.uncertain),
        })),
        sentiment: "Informational",
        captureSource: captureSourceRef.current,
        status: "processing",
        speakerMappings:
          Object.keys(speakerAliasesRef.current).length > 0
            ? { ...speakerAliasesRef.current }
            : undefined,
        shareEnabled: false,
        createdAtMs: Math.max(1, nowMs - recordingSeconds * 1000),
      };

      upsertLocalPendingMeeting(roomRecord);
      setMeetings((prev) => {
        const exists = prev.some((m) => m.id === activeId);
        if (!exists) return [roomRecord, ...prev];
        return prev.map((m) =>
          m.id === activeId
            ? {
                ...m,
                title: roomRecord.title,
                duration: roomRecord.duration,
                participants: roomRecord.participants,
                transcript: roomRecord.transcript,
                keyTopics: roomRecord.keyTopics,
                keyPoints: roomRecord.keyPoints,
                decisions: roomRecord.decisions,
                unresolvedQuestions: roomRecord.unresolvedQuestions,
                actionItems: roomRecord.actionItems,
                speakerMappings: roomRecord.speakerMappings,
              }
            : m
        );
      });
      syncMeetingsToServer([roomRecord]);
      if (db) {
        void updateMeetingReportInFirestore(currentUser.uid, roomRecord)
          .then(() => updateMeetingTitleInFirestore(currentUser.uid, roomRecord))
          .catch(() => {});
      }
    }, 1200);

    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, currentUser?.uid, meetingTitle, transcript, speakers, liveIntelligence, recordingState]);

  // Prevent accidental page refresh while in a live meeting and guarantee synchronous flush
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (
        sessionIdRef.current &&
        (currentView === "live" ||
          recordingState === "recording" ||
          recordingState === "paused" ||
          recordingState === "reconnecting" ||
          transcriptRef.current.length > 0)
      ) {
        saveActiveRoom({
          sessionId: sessionIdRef.current,
          meetingTitle: meetingTitleRef.current,
          captureSource: captureSourceRef.current,
          sourceLabel,
          startedAtMs: Date.now() - recordingSeconds * 1000,
          lastSavedAtMs: Date.now(),
          recordingSeconds,
          transcript: transcriptRef.current,
          speakers: speakersRef.current,
          speakerAliases: speakerAliasesRef.current,
          liveIntelligence: liveIntelligenceRef.current,
          isMicMuted,
          recordingState: recordingStateRef.current,
          manualPause: manualPausedRoomRef.current,
        });
        e.preventDefault();
        e.returnValue = "A live meeting is in progress. Refreshing may interrupt active audio capture.";
        return e.returnValue;
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [sourceLabel, recordingSeconds, isMicMuted, currentView, recordingState]);

  // Synchronize URL path and sessionStorage whenever authenticated workspace state changes
  useEffect(() => {
    if (typeof window === "undefined" || !authReady || !currentUser || sharedRouteToken) return;
    try {
      const targetPath = buildWorkspacePath(currentView);
      sessionStorage.setItem(LAST_WORKSPACE_ROUTE_KEY, targetPath);
      const currentFull = `${window.location.pathname}${window.location.search}`;
      if (currentFull !== targetPath) {
        window.history.replaceState({}, "", targetPath);
      }
      if (currentView === "review" && (selectedMeeting?.id || pendingReviewId)) {
        localStorage.setItem(
          REVIEW_MEETING_ID_KEY,
          selectedMeeting?.id || pendingReviewId || ""
        );
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, currentUser?.uid, currentView, selectedMeeting?.id, pendingRoomId, pendingReviewId, sharedRouteToken]);

  // Hydrate /room/:roomId from browser snapshot, Firestore, or server store after reload or direct link
  useEffect(() => {
    if (!authReady || !currentUser || currentView !== "live") return;
    const targetRoomId = pendingRoomId || sessionIdRef.current;
    if (!targetRoomId) return;

    // Already hydrated in active memory
    if (sessionIdRef.current === targetRoomId && recordingStateRef.current !== "idle") {
      setRoomHydrating(false);
      setRoomNotFound(false);
      return;
    }

    let cancelled = false;

    const hydrateRoom = async () => {
      setRoomHydrating(true);
      setRoomNotFound(false);

      const snapshot = loadSavedActiveRoom(targetRoomId);
      if (snapshot && snapshot.sessionId === targetRoomId) {
        if (cancelled) return;
        sessionIdRef.current = snapshot.sessionId;
        setMeetingTitle(snapshot.meetingTitle);
        meetingTitleRef.current = snapshot.meetingTitle;
        setCaptureSource(snapshot.captureSource);
        captureSourceRef.current = snapshot.captureSource;
        setCaptureSources(createEmptySourcesSnapshot(snapshot.captureSource));
        setSourceLabel(snapshot.sourceLabel || "Microphone");
        setSpeakers(snapshot.speakers || []);
        speakersRef.current = snapshot.speakers || [];
        setTranscript(snapshot.transcript || []);
        transcriptRef.current = snapshot.transcript || [];
        speakerAliasesRef.current = snapshot.speakerAliases || {};
        setLiveIntelligence(
          snapshot.liveIntelligence || {
            keyPoints: [],
            topics: [],
            decisions: [],
            unresolvedQuestions: [],
            emergingActionItems: [],
            updatedAt: "",
          }
        );
        setRecordingSeconds(snapshot.recordingSeconds || 0);
        setIsMicMuted(Boolean(snapshot.isMicMuted));
        manualPausedRoomRef.current = Boolean(snapshot.manualPause);
        setRecordingState("paused");
        setStreamEndedReason("Meeting room restored from database after page refresh.");
        setRoomHydrating(false);
        return;
      }

      // Look up in memory list -> Firestore -> backend store (with finalized redirect resolution)
      let dbMeeting: MeetingRecord | null =
        meetings.find((m) => m.id === targetRoomId) || null;
      let redirectedId: string | undefined;

      if (!dbMeeting && db) {
        dbMeeting = await fetchMeetingByIdFromFirestore(currentUser.uid, targetRoomId).catch(
          () => null
        );
      }

      const serverLookup = await fetchMeetingByIdApi(targetRoomId).catch(() => null);
      if (serverLookup?.redirectedMeetingId) {
        redirectedId = serverLookup.redirectedMeetingId;
        if (serverLookup.meeting) {
          dbMeeting = serverLookup.meeting;
        } else if (db) {
          dbMeeting = await fetchMeetingByIdFromFirestore(
            currentUser.uid,
            redirectedId
          ).catch(() => null);
        }
      } else if (!dbMeeting && serverLookup?.meeting) {
        dbMeeting = serverLookup.meeting;
      }

      if (cancelled) return;

      if (redirectedId || (dbMeeting && (dbMeeting.status !== "processing" || !dbMeeting.id.startsWith("room-")))) {
        clearSavedActiveRoom(targetRoomId);
        sessionIdRef.current = "";
        setPendingRoomId(null);
        setRoomHydrating(false);
        if (dbMeeting) {
          await openMeetingReview(dbMeeting, { replace: true });
        } else if (redirectedId) {
          navigateToView("review", { meetingId: redirectedId, replace: true });
        }
        return;
      }

      if (dbMeeting) {
        const restoredParticipants = deriveParticipantsFromTranscript(
          dbMeeting.transcript || [],
          dbMeeting.participants || []
        );
        const restoredSecs =
          parseDurationSeconds(dbMeeting.duration) ||
          (dbMeeting.createdAtMs
            ? Math.max(0, Math.floor((Date.now() - dbMeeting.createdAtMs) / 1000))
            : 0);
        const restoredIntel: LiveIntelligence = {
          keyPoints: dbMeeting.keyPoints || [],
          topics: dbMeeting.keyTopics || [],
          decisions: dbMeeting.decisions || [],
          unresolvedQuestions: dbMeeting.unresolvedQuestions || [],
          emergingActionItems: (dbMeeting.actionItems || []).map((a) => ({
            task: a.task,
            assignee: a.assignee,
            role: a.role,
            assignedBy: a.assignedBy,
            deadline: a.deadline,
            deadlineAt: a.deadlineAt,
            uncertain: Boolean(a.uncertain),
          })),
          updatedAt: "",
        };

        sessionIdRef.current = dbMeeting.id;
        setMeetingTitle(dbMeeting.title || "Untitled Meeting");
        meetingTitleRef.current = dbMeeting.title || "Untitled Meeting";
        const src: CaptureSource = dbMeeting.captureSource === "tab" ? "tab" : "microphone";
        setCaptureSource(src);
        captureSourceRef.current = src;
        setSourceLabel(src === "tab" ? "Browser Tab Audio" : "Microphone");
        setSpeakers(restoredParticipants);
        speakersRef.current = restoredParticipants;
        setTranscript(dbMeeting.transcript || []);
        transcriptRef.current = dbMeeting.transcript || [];
        speakerAliasesRef.current = dbMeeting.speakerMappings || {};
        setLiveIntelligence(restoredIntel);
        setRecordingSeconds(restoredSecs);
        setIsMicMuted(false);
        manualPausedRoomRef.current = false;
        setRecordingState("paused");
        setStreamEndedReason("Meeting room restored from database after page refresh.");

        saveActiveRoom({
          sessionId: dbMeeting.id,
          meetingTitle: dbMeeting.title || "Untitled Meeting",
          captureSource: src,
          sourceLabel: src === "tab" ? "Browser Tab Audio" : "Microphone",
          startedAtMs: dbMeeting.createdAtMs || Date.now() - restoredSecs * 1000,
          lastSavedAtMs: Date.now(),
          recordingSeconds: restoredSecs,
          transcript: dbMeeting.transcript || [],
          speakers: restoredParticipants,
          speakerAliases: dbMeeting.speakerMappings || {},
          liveIntelligence: restoredIntel,
          isMicMuted: false,
          recordingState: "paused",
          manualPause: false,
        });

        setRoomHydrating(false);
        return;
      }

      if (!meetingsLoading) {
        setRoomNotFound(true);
        setRoomHydrating(false);
      }
    };

    hydrateRoom();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, currentUser?.uid, currentView, pendingRoomId, meetingsLoading]);

  // Restore selected meeting in review mode from DB/Firestore/cache after reload
  useEffect(() => {
    if (!authReady || !currentUser || currentView !== "review") return;

    const targetId =
      pendingReviewId ||
      parseWorkspaceLocation(false).meetingId ||
      localStorage.getItem(REVIEW_MEETING_ID_KEY);

    if (!targetId) {
      if (!selectedMeeting && !meetingsLoading) {
        setReviewNotFound(true);
      }
      return;
    }

    if (selectedMeeting?.id === targetId) {
      setReviewLoading(false);
      setReviewNotFound(false);
      return;
    }

    const foundLocal = meetings.find((m) => m.id === targetId);
    if (foundLocal) {
      openMeetingReview(foundLocal, { replace: true });
      return;
    }

    if (meetingsLoading) return;

    let cancelled = false;
    setReviewLoading(true);
    setReviewNotFound(false);

    (async () => {
      let fetched: MeetingRecord | null = null;
      if (db) {
        fetched = await fetchMeetingByIdFromFirestore(currentUser.uid, targetId).catch(
          () => null
        );
      }
      if (!fetched) {
        const apiRes = await fetchMeetingByIdApi(targetId).catch(() => null);
        fetched = apiRes?.meeting || null;
      }
      if (cancelled) return;
      setReviewLoading(false);
      if (fetched) {
        await openMeetingReview(fetched, { replace: true });
      } else {
        setReviewNotFound(true);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, currentUser?.uid, currentView, pendingReviewId, meetings, meetingsLoading, selectedMeeting?.id]);

  useEffect(() => {
    return () => {
      pipelineRef.current?.stop().catch(() => {});
      socketRef.current?.close();
      stopMicTestRef.current?.().catch(() => {});
    };
  }, []);

  // Load device list cleanly when Settings opens
  useEffect(() => {
    if (currentView !== "settings") {
      if (stopMicTestRef.current) {
        stopMicTestRef.current().catch(() => {});
        stopMicTestRef.current = null;
        setMicTestActive(false);
      }
      return;
    }
    queryMicrophonePermission().then(setSettingsMicPerm).catch(() => {});
    listAudioInputDevices().then(setSettingsMicDevices).catch(() => {});
  }, [currentView]);

  useEffect(() => {
    if (!auth || !isFirebaseConfigured) {
      setCurrentUser(null);
      setAuthReady(true);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        const displayUsername =
          fbUser.displayName || fbUser.email?.split("@")[0] || "User";
        const formattedCreated = fbUser.metadata.creationTime
          ? new Date(fbUser.metadata.creationTime).toLocaleDateString()
          : new Date().toLocaleDateString();
        const account: UserAccount = {
          uid: fbUser.uid,
          username: displayUsername,
          email: fbUser.email || "",
          createdAt: formattedCreated,
        };
        setCurrentUser(account);
        setUpdateUsername(account.username);

        try {
          await syncUserProfileToFirestore(fbUser, {
            username: displayUsername,
            autoSummarize,
            defaultCaptureSource,
          });
          setSyncNotice("");
        } catch (error) {
          console.warn("Unable to sync user profile:", error);
        }
      } else {
        setCurrentUser(null);
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!authReady || !currentUser || !db) {
      setMeetings([]);
      setMeetingsLoading(false);
      return;
    }

    setMeetingsLoading(true);
    const meetingsQuery = query(
      collection(db, "users", currentUser.uid, "meetings"),
      orderBy("createdAtMs", "desc"),
      limit(100)
    );

    const unsubscribe = onSnapshot(
      meetingsQuery,
      (snapshot) => {
        const docs: MeetingRecord[] = snapshot.docs
          .map((d) => mapFirestoreDocToMeeting(d.id, d.data()))
          .filter((d) => !deletedIdsRef.current.has(d.id));
        const pendingLocal = loadLocalPendingMeetings().filter(
          (p) => !deletedIdsRef.current.has(p.id)
        );
        const docIds = new Set(docs.map((d) => d.id));
        const merged = [
          ...pendingLocal.filter((p) => !docIds.has(p.id)),
          ...docs,
        ];
        setMeetings(merged);
        setMeetingsLoading(false);
        setSelectedMeeting((prev) => {
          if (!prev || deletedIdsRef.current.has(prev.id)) return null;
          const updated = merged.find((m) => m.id === prev.id);
          if (!updated) return prev;
          return prev.transcript.length > updated.transcript.length && updated.transcriptInSubcollection
            ? { ...updated, transcript: prev.transcript }
            : updated;
        });
        setSyncNotice("");
        syncMeetingsToServer(merged);
      },
      (error) => {
        setMeetingsLoading(false);
        try {
          handleFirestoreError(
            error,
            OperationType.LIST,
            `users/${currentUser.uid}/meetings`
          );
        } catch {
          setSyncNotice(
            "Unable to load cloud meetings right now. Check your Firestore rules or connection."
          );
        }
      }
    );

    return () => unsubscribe();
  }, [authReady, currentUser]);

  // Paginated Firestore fetch when Meetings Archive opens
  useEffect(() => {
    if (currentView !== "history" || !currentUser || !db) return;
    let active = true;
    setHistoryLoading(true);
    setHistoryError("");
    fetchMeetingsPageFromFirestore(currentUser.uid, null, 10)
      .then((res) => {
        if (!active) return;
        setHistoryPages(res.meetings.filter((m) => !deletedIdsRef.current.has(m.id)));
        setHistoryCursor(res.lastDoc);
        setHistoryHasMore(res.hasMore);
      })
      .catch(() => {
        if (active) {
          setHistoryError("Could not load paginated meeting history from Firestore.");
          setHistoryPages(meetings);
          setHistoryHasMore(false);
        }
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [currentView, currentUser, meetings.length]);

  const handleLoadMoreHistory = async () => {
    if (!currentUser || !historyCursor || historyLoading) return;
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const res = await fetchMeetingsPageFromFirestore(
        currentUser.uid,
        historyCursor,
        10
      );
      setHistoryPages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const next = res.meetings.filter((m) => !seen.has(m.id));
        return [...prev, ...next];
      });
      setHistoryCursor(res.lastDoc);
      setHistoryHasMore(res.hasMore);
    } catch {
      setHistoryError("Unable to load additional meetings.");
    } finally {
      setHistoryLoading(false);
    }
  };

  const openLiveRoom = (roomId: string, opts?: { replace?: boolean }) => {
    setRoomNotFound(false);
    navigateToView("live", { roomId, replace: opts?.replace });
  };

  const openMeetingReview = async (
    meeting: MeetingRecord,
    opts?: { replace?: boolean; focus?: MeetingHighlightFocus }
  ) => {
    setReviewNotFound(false);
    setReviewLoading(false);
    setSelectedMeeting(meeting);
    setRecordingAudioUrl("");
    setRecordingAudioError("");
    setQaAnswer("");
    setReviewTranscriptView("chronological");
    setReviewSpeakerFilter("All");
    setReviewOnlyHighlighted(false);
    if (opts?.focus) {
      setPendingFocus(opts.focus);
      setSpotlightUtteranceId(null);
    } else {
      setSpotlightUtteranceId(null);
    }
    navigateToView("review", {
      meetingId: meeting.id,
      replace: opts?.replace,
      focusTs: opts?.focus?.timestamp,
    });

    if (currentUser && meeting.transcriptInSubcollection) {
      try {
        const fullTranscript = await loadFullMeetingTranscript(currentUser.uid, meeting);
        setSelectedMeeting((prev) =>
          prev && prev.id === meeting.id ? { ...prev, transcript: fullTranscript } : prev
        );
      } catch {
        // Keep inline preview if subcollection fetch fails
      }
    }
  };

  const handleOpenMeetingItem = (
    meeting: MeetingRecord,
    focus?: MeetingHighlightFocus
  ) => {
    if (meeting.status === "processing" && meeting.id.startsWith("room-")) {
      openLiveRoom(meeting.id);
      return;
    }
    openMeetingReview(meeting, focus ? { focus } : undefined);
  };

  // Auto-scroll and spotlight referenced transcript utterance when jumping from Ask AI or ?ts= link
  useEffect(() => {
    if (currentView !== "review" || !selectedMeeting || !pendingFocus) return;
    const list = (selectedMeeting.transcript || []).filter((t) => !t.isSystemNote);
    if (list.length === 0) return;

    const cleanTs = (pendingFocus.timestamp || "").trim();
    const cleanQuote = (pendingFocus.quote || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");

    let matched =
      cleanQuote.length >= 6
        ? list.find((t) => {
            const normText = (t.originalText || t.text || "").toLowerCase().replace(/\s+/g, " ");
            const normEng = (t.englishText || "").toLowerCase().replace(/\s+/g, " ");
            return (
              normText.includes(cleanQuote) ||
              cleanQuote.includes(normText.slice(0, 36)) ||
              (normEng && (normEng.includes(cleanQuote) || cleanQuote.includes(normEng.slice(0, 36))))
            );
          })
        : undefined;

    if (!matched && cleanTs) {
      matched =
        list.find((t) => t.timestamp === cleanTs) ||
        list.find((t) => t.timestamp.startsWith(cleanTs.slice(0, 5)));
    }

    if (!matched) {
      if (!selectedMeeting.transcriptInSubcollection) {
        setPendingFocus(null);
      }
      return;
    }

    setSpotlightUtteranceId(matched.id);
    setPendingFocus(null);

    const timer = setTimeout(() => {
      const el = document.querySelector(`[data-utterance-id="${matched!.id}"]`);
      if (el && typeof (el as HTMLElement).scrollIntoView === "function") {
        (el as HTMLElement).scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 120);

    return () => clearTimeout(timer);
  }, [currentView, selectedMeeting, pendingFocus]);

  // Combined live + saved meeting archive exposed to Ask Your Meetings AI
  const askMeetingsArchive = React.useMemo<SavedMeeting[]>(() => {
    const activeId = sessionIdRef.current;
    const base = [...meetings] as unknown as SavedMeeting[];
    if (
      activeId &&
      (currentView === "live" ||
        recordingState === "recording" ||
        recordingState === "paused" ||
        recordingState === "reconnecting")
    ) {
      const existingIdx = base.findIndex((m) => m.id === activeId);
      const mins = Math.floor(recordingSeconds / 60);
      const secs = recordingSeconds % 60;
      const liveSnapshot: SavedMeeting = {
        id: activeId,
        title: meetingTitle || "Live Meeting",
        date: new Date().toLocaleDateString(),
        duration: `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`,
        captureSource,
        status: "processing",
        createdAtMs:
          (existingIdx >= 0 ? base[existingIdx].createdAtMs : undefined) || Date.now(),
        participants: speakers,
        summary:
          liveIntelligence.keyPoints.join(" ") ||
          (existingIdx >= 0 ? base[existingIdx].summary : "") ||
          "Live meeting currently in progress.",
        keyTopics: liveIntelligence.topics,
        keyPoints: liveIntelligence.keyPoints,
        decisions: liveIntelligence.decisions,
        unresolvedQuestions: liveIntelligence.unresolvedQuestions,
        actionItems: liveIntelligence.emergingActionItems.map((a, idx) => ({
          id: `live-ai-${idx}`,
          task: a.task,
          assignee: a.assignee,
          role: a.role,
          assignedBy: a.assignedBy,
          deadline: a.deadline,
          deadlineAt: a.deadlineAt,
          completed: false,
          uncertain: a.uncertain,
        })),
        transcript: transcript.map((t) => ({
          id: t.id,
          speaker: t.speaker,
          text: t.text,
          ...(t.originalText ? { originalText: t.originalText } : {}),
          ...(t.englishText ? { englishText: t.englishText } : {}),
          ...(t.detectedLanguage ? { detectedLanguage: t.detectedLanguage } : {}),
          timestamp: t.timestamp,
          isSystemNote: t.isSystemNote,
          highlighted: t.highlighted,
          uncertainSpeaker: t.uncertainSpeaker,
        })),
      };
      if (existingIdx >= 0) {
        base[existingIdx] = { ...base[existingIdx], ...liveSnapshot };
      } else {
        base.unshift(liveSnapshot);
      }
    }
    return base;
  }, [
    meetings,
    currentView,
    recordingState,
    recordingSeconds,
    meetingTitle,
    captureSource,
    speakers,
    liveIntelligence,
    transcript,
  ]);

  const prepareAskMeetingsArchive = async (
    targetMeetings: SavedMeeting[]
  ): Promise<SavedMeeting[]> => {
    if (!currentUser || !db) return targetMeetings;
    const toHydrate = targetMeetings
      .filter((m) => (m as unknown as MeetingRecord).transcriptInSubcollection)
      .slice(0, 15);
    if (toHydrate.length === 0) return targetMeetings;

    const hydratedMap = new Map<string, TranscriptItem[]>();
    await Promise.all(
      toHydrate.map(async (m) => {
        try {
          const full = await loadFullMeetingTranscript(
            currentUser.uid,
            m as unknown as MeetingRecord
          );
          if (full.length > 0) hydratedMap.set(m.id, full);
        } catch {
          // Keep existing inline transcript preview on error
        }
      })
    );

    return targetMeetings.map((m) => {
      const full = hydratedMap.get(m.id);
      return full ? { ...m, transcript: full } : m;
    });
  };

  const handleLoadRecordingAudio = async (recordingPath: string) => {
    setRecordingAudioLoading(true);
    setRecordingAudioError("");
    try {
      const url = await getMeetingRecordingDownloadUrl(recordingPath);
      setRecordingAudioUrl(url);
    } catch (err: any) {
      setRecordingAudioError(
        err?.message || "Unable to load private audio recording from Firebase Storage."
      );
    } finally {
      setRecordingAudioLoading(false);
    }
  };

  // Trigger backend keyword search when viewing Search tab
  useEffect(() => {
    if (currentView !== "search" || !currentUser) return;
    let active = true;
    const handle = setTimeout(async () => {
      setDedicatedSearchLoading(true);
      setDedicatedSearchError("");
      try {
        // Ensure latest local state is indexed first
        await syncMeetingsToServer(meetings);
        const results = await searchMeetingsApi(
          dedicatedSearchQuery,
          dedicatedSearchSentiment,
          meetings
        );
        if (active) {
          setDedicatedSearchResults(
            results.filter((r) => !deletedIdsRef.current.has(r.meeting.id))
          );
        }
      } catch (err: any) {
        if (active) {
          setDedicatedSearchError(err?.message || "Search failed.");
        }
      } finally {
        if (active) setDedicatedSearchLoading(false);
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(handle);
    };
  }, [
    currentView,
    currentUser,
    dedicatedSearchQuery,
    dedicatedSearchSentiment,
    meetings,
  ]);

  // Recording timer tied strictly to active recording states
  useEffect(() => {
    const timerActive =
      (recordingState === "recording" ||
        recordingState === "reconnecting" ||
        recordingState === "connecting") &&
      !streamEndedReason;

    if (timerActive) {
      timerRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } else if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [recordingState, streamEndedReason]);

  const formatTime = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  // Auth Handlers
  const formatAuthError = (err: any) => {
    const code = err?.code || "";
    if (
      code === "auth/invalid-credential" ||
      code === "auth/wrong-password" ||
      code === "auth/user-not-found"
    ) {
      return "Invalid email or password.";
    }
    if (code === "auth/email-already-in-use") {
      return "An account with this email already exists.";
    }
    if (code === "auth/weak-password") {
      return "Password must be at least 6 characters long.";
    }
    if (code === "auth/invalid-email") {
      return "Please enter a valid email address.";
    }
    if (code === "auth/too-many-requests") {
      return "Too many attempts. Please wait a moment and try again.";
    }
    if (code === "auth/network-request-failed") {
      return "Network error while contacting authentication service.";
    }
    if (code === "auth/popup-blocked") {
      return "Sign-in popup was blocked by your browser. Please allow popups and try again.";
    }
    if (code === "auth/requires-recent-login") {
      return "Please sign out and sign back in before changing your password.";
    }
    if (code === "auth/operation-not-allowed") {
      return "This sign-in method is currently unavailable. Please enable it in Firebase Authentication settings.";
    }
    if (code === "auth/popup-closed-by-user") {
      return "Sign-in popup was closed before completing.";
    }
    return err?.message || "Authentication failed. Please try again.";
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    setResetSuccess("");

    if (!auth || !isFirebaseConfigured) {
      setAuthError(firebaseInitError || "Firebase Authentication is not configured.");
      return;
    }

    if (!signupUsername.trim()) {
      setAuthError("Please enter your full name.");
      return;
    }
    if (!signupEmail.trim() || !signupEmail.includes("@")) {
      setAuthError("Please enter a valid email address.");
      return;
    }
    if (signupPassword.length < 6) {
      setAuthError("Password must be at least 6 characters long.");
      return;
    }
    if (signupPassword !== signupConfirm) {
      setAuthError("Passwords do not match.");
      return;
    }

    setAuthBusy(true);
    try {
      const cred = await createUserWithEmailAndPassword(
        auth,
        signupEmail.trim(),
        signupPassword
      );
      await updateProfile(cred.user, { displayName: signupUsername.trim() });
      syncUserProfileToFirestore(cred.user, {
        username: signupUsername.trim(),
        autoSummarize,
        defaultCaptureSource,
        markLogin: true,
      }).catch(() => {});
      const analytics = getFirebaseAnalytics();
      if (analytics) {
        logEvent(analytics, "sign_up", { method: "email" });
      }
      setCurrentUser({
        uid: cred.user.uid,
        username: signupUsername.trim(),
        email: cred.user.email || signupEmail.trim(),
        createdAt: new Date().toLocaleDateString(),
      });
    } catch (err: any) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    setResetSuccess("");

    if (!auth || !isFirebaseConfigured) {
      setAuthError(firebaseInitError || "Firebase Authentication is not configured.");
      return;
    }

    if (!loginEmail.trim() || !loginEmail.includes("@")) {
      setAuthError("Please enter a valid email address.");
      return;
    }
    if (!loginPassword) {
      setAuthError("Please enter your password.");
      return;
    }

    setAuthBusy(true);
    try {
      await signInWithEmailAndPassword(auth, loginEmail.trim(), loginPassword);
      const analytics = getFirebaseAnalytics();
      if (analytics) {
        logEvent(analytics, "login", { method: "email" });
      }
    } catch (err: any) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    setResetSuccess("");

    if (!auth || !isFirebaseConfigured) {
      setAuthError(firebaseInitError || "Firebase Authentication is not configured.");
      return;
    }

    const email = resetEmail.trim();
    if (!email || !email.includes("@")) {
      setAuthError("Please enter a valid email address.");
      return;
    }

    setAuthBusy(true);
    try {
      await sendPasswordResetEmail(auth, email);
      setResetSuccess(
        `Password reset email sent to ${email}. Check your inbox and spam folder.`
      );
    } catch (err: any) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError("");
    setResetSuccess("");
    if (!auth || !googleProvider || !isFirebaseConfigured) {
      setAuthError(firebaseInitError || "Firebase Authentication is not configured.");
      return;
    }
    setAuthBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
      const analytics = getFirebaseAnalytics();
      if (analytics) {
        logEvent(analytics, "login", { method: "google" });
      }
    } catch (err: any) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleUpdateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsError("");
    setSettingsSuccess("");

    if (!currentUser || !auth?.currentUser) return;
    if (!updateUsername.trim()) {
      setSettingsError("Display name cannot be empty.");
      return;
    }

    try {
      if (newPasswordInput) {
        if (newPasswordInput.length < 6) {
          setSettingsError("New password must be at least 6 characters.");
          return;
        }
        if (!currentPasswordInput) {
          setSettingsError("Current password is required to set a new password.");
          return;
        }
        if (auth.currentUser.email) {
          const credential = EmailAuthProvider.credential(
            auth.currentUser.email,
            currentPasswordInput
          );
          await reauthenticateWithCredential(auth.currentUser, credential);
        }
        await updatePassword(auth.currentUser, newPasswordInput);
      }

      await updateProfile(auth.currentUser, { displayName: updateUsername.trim() });

      try {
        await syncUserProfileToFirestore(auth.currentUser, {
          username: updateUsername.trim(),
          autoSummarize,
          defaultCaptureSource,
        });
      } catch {
        setSyncNotice("Profile updated in authentication, but Firestore profile sync failed.");
      }

      setCurrentUser({
        ...currentUser,
        username: updateUsername.trim(),
      });
      setSettingsSuccess("Account details updated successfully.");
      setCurrentPasswordInput("");
      setNewPasswordInput("");
    } catch (err: any) {
      setSettingsError(formatAuthError(err));
    }
  };

  const clearPendingTabCapture = (stopStreams = true) => {
    const pending = pendingTabCaptureRef.current;
    if (!pending) return;
    pendingTabCaptureRef.current = null;
    try {
      pending.cleanupTrackListener?.();
    } catch {}
    if (stopStreams) {
      stopStreamTracks(pending.tab.fullStream);
      stopStreamTracks(pending.tab.audioStream);
      if (pending.audioContext && pending.audioContext.state !== "closed") {
        pending.audioContext.close().catch(() => {});
      }
    }
  };

  const handleLogout = async () => {
    clearPendingTabCapture(true);
    setPendingTabStep(null);
    await pipelineRef.current?.stop().catch(() => {});
    pipelineRef.current = null;
    socketRef.current?.close();
    socketRef.current = null;
    await stopMicTestRef.current?.().catch(() => {});
    stopMicTestRef.current = null;
    stopAllActiveCaptureStreams();
    clearSavedActiveRoom(sessionIdRef.current || undefined);
    sessionIdRef.current = "";
    if (httpIntelTimerRef.current) {
      clearTimeout(httpIntelTimerRef.current);
      httpIntelTimerRef.current = null;
    }
    identityTrackerRef.current = new SpeakerIdentityTracker();
    detectedRosterRef.current = [];
    setDetectedRoster([]);
    setMeetingPlatform("");
    setDetectedParticipantCount(0);
    activeVisualSpeakerRef.current = "";
    setActiveVisualSpeaker("");
    setLiveIntelligenceLoading(false);
    try {
      sessionStorage.removeItem(LAST_WORKSPACE_ROUTE_KEY);
      localStorage.removeItem(REVIEW_MEETING_ID_KEY);
      if (typeof window !== "undefined") {
        window.history.replaceState({}, "", "/");
      }
    } catch {}
    setPendingRoomId(null);
    setPendingReviewId(null);
    setHasActiveAudio(false);
    setCaptureSources(createEmptySourcesSnapshot("microphone"));
    setSpectrumBins(EMPTY_SPECTRUM_BINS);
    setRecordingState("idle");
    recordingStateRef.current = "idle";
    if (auth) {
      await signOut(auth).catch(() => {});
    }
    setCurrentUser(null);
    setMeetings([]);
    setHistoryPages([]);
    setHistoryCursor(null);
    setHistoryHasMore(false);
    setSelectedMeeting(null);
    setRecordingAudioUrl("");
    setRecordingAudioError("");
    setShowAuthPortal(false);
    setCurrentView("dashboard");
  };

  // --- Unified 10-State Recording Engine ---

  const isLiveRecordingSessionActive = (): boolean => {
    const st = recordingStateRef.current;
    return (
      Boolean(pipelineRef.current) ||
      st === "requesting_permission" ||
      st === "connecting" ||
      st === "recording" ||
      st === "reconnecting" ||
      st === "paused" ||
      st === "stopping" ||
      st === "processing"
    );
  };

  const openStartMeetingPopup = (presetTitle?: string) => {
    if (isAccountBanned) {
      setSyncNotice("Your account has been suspended by an administrator. Recording sessions are locked.");
      return;
    }
    if (isLiveRecordingSessionActive() && sessionIdRef.current) {
      navigateToView("live", { roomId: sessionIdRef.current });
      setStudioError(
        "A recording session is already active. Stop or finish this meeting before starting another."
      );
      return;
    }
    clearPendingTabCapture(true);
    setPendingTabStep(null);
    setLaunchTitle(presetTitle || `Team Sync — ${new Date().toLocaleDateString()}`);
    setLaunchError("");
    setLaunchBusySource(null);
    setShowStartModal(true);
  };

  const applyRetroactiveRenamesClient = (
    renames: Array<{ oldName?: string; newName?: string; from?: string; to?: string }>
  ) => {
    if (!Array.isArray(renames) || renames.length === 0) return;
    const map = new Map<string, string>();
    for (const pair of renames) {
      const fromName = pair?.oldName || pair?.from || "";
      const toName = pair?.newName || pair?.to || "";
      if (fromName && toName && fromName !== toName) {
        map.set(fromName, toName);
      }
    }
    if (map.size === 0) return;

    setTranscript((prev) => {
      const next = prev.map((item) => {
        const mapped = map.get(item.speaker);
        if (!mapped) return item;
        return {
          ...item,
          speaker: mapped,
          speakerId: mapped,
          uncertainSpeaker: false,
        };
      });
      transcriptRef.current = next;
      return next;
    });

    setSpeakers((prev) => {
      const updated = prev.map((s) => map.get(s) || s);
      for (const toName of map.values()) {
        if (!updated.includes(toName)) updated.push(toName);
      }
      const next = Array.from(new Set(updated)).filter(
        (s) => s !== "Uncertain Speaker"
      );
      speakersRef.current = next;
      return next;
    });

    const nextAliases = { ...speakerAliasesRef.current };
    for (const [from, to] of map.entries()) {
      for (const [k, v] of Object.entries(nextAliases)) {
        if (v === from) nextAliases[k] = to;
      }
      nextAliases[from] = to;
    }
    speakerAliasesRef.current = nextAliases;

    for (const [from, to] of map.entries()) {
      setLiveIntelligence((prev) =>
        applySpeakerRenameToLiveIntelligence(prev, from, to)
      );
    }
  };

  const runHttpLiveIntelligence = async (targetSessionId: string) => {
    if (!targetSessionId || sessionIdRef.current !== targetSessionId) return;
    if (httpIntelInFlightRef.current) return;
    const spokenLines = transcriptRef.current.filter(
      (t) => !t.isSystemNote && t.text.trim()
    );
    if (spokenLines.length === 0) return;

    httpIntelInFlightRef.current = true;
    setLiveIntelligenceLoading(true);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const mergedNames = Array.from(
        new Set([
          ...speakersRef.current,
          ...detectedRosterRef.current
            .map((p) => p.name)
            .filter((n) => n && !isGenericSpeakerLabel(n)),
        ])
      ).filter((s) => s !== "Uncertain Speaker");

      const data = await postGeminiApi<LiveIntelligence>(
        "/api/gemini/live-intelligence",
        { "Content-Type": "application/json", ...authHeaders },
        {
          title: meetingTitleRef.current,
          transcript: spokenLines.slice(-60).map((t) => ({
            speaker: t.speaker,
            text: t.text,
            englishText: t.englishText,
            timestamp: t.timestamp,
          })),
          speakers: mergedNames,
        },
        "Live meeting intelligence generation failed."
      );
      if (sessionIdRef.current !== targetSessionId) return;
      if (data && typeof data === "object") {
        lastHttpIntelCountRef.current = spokenLines.length;
        lastHttpIntelAtRef.current = Date.now();
        setLiveIntelligence((prev) => ({
          keyPoints:
            Array.isArray(data.keyPoints) && data.keyPoints.length > 0
              ? data.keyPoints
              : prev.keyPoints,
          topics:
            Array.isArray(data.topics) && data.topics.length > 0
              ? data.topics
              : prev.topics,
          decisions: Array.isArray(data.decisions)
            ? data.decisions
            : prev.decisions,
          unresolvedQuestions: Array.isArray(data.unresolvedQuestions)
            ? data.unresolvedQuestions
            : prev.unresolvedQuestions,
          emergingActionItems: Array.isArray(data.emergingActionItems)
            ? data.emergingActionItems
            : prev.emergingActionItems,
          updatedAt:
            data.updatedAt ||
            new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            }),
        }));
      }
    } catch (err: any) {
      console.warn("HTTP live intelligence update error:", err?.message || err);
    } finally {
      httpIntelInFlightRef.current = false;
      setLiveIntelligenceLoading(false);
    }
  };

  const scheduleHttpLiveIntelligence = (forceImmediate = false) => {
    const activeId = sessionIdRef.current;
    if (!activeId) return;
    if (socketRef.current?.isOpen() && !forceImmediate) return;
    const spokenCount = transcriptRef.current.filter(
      (t) => !t.isSystemNote && t.text.trim()
    ).length;
    if (spokenCount === 0) return;

    if (httpIntelTimerRef.current) {
      clearTimeout(httpIntelTimerRef.current);
      httpIntelTimerRef.current = null;
    }

    const timeSince = Date.now() - lastHttpIntelAtRef.current;
    const linesSince = spokenCount - lastHttpIntelCountRef.current;
    if (
      !httpIntelInFlightRef.current &&
      (forceImmediate ||
        lastHttpIntelAtRef.current === 0 ||
        linesSince >= 2 ||
        timeSince >= 5500)
    ) {
      void runHttpLiveIntelligence(activeId);
      return;
    }

    httpIntelTimerRef.current = setTimeout(() => {
      httpIntelTimerRef.current = null;
      void runHttpLiveIntelligence(activeId);
    }, 3200);
  };

  const handleScanTabParticipants = () => {
    if (!pipelineRef.current || captureSourceRef.current !== "tab") return;
    void pipelineRef.current.captureTabVideoFrameNow("manual");
  };

  const handleAddParticipantName = (rawName: string) => {
    const clean = sanitizeDetectedParticipantName(rawName);
    if (!clean) return;
    const localName = getLocalParticipantName();
    identityTrackerRef.current.setLocalSpeakerName(localName);
    identityTrackerRef.current.ensureRosterEntry(clean, "manual");
    const roster = identityTrackerRef.current.getRoster();
    detectedRosterRef.current = roster;
    setDetectedRoster(roster);
    setDetectedParticipantCount((prev) => Math.max(prev, roster.length));
    setSpeakers((prev) => {
      const next = Array.from(new Set([...prev, clean])).filter(
        (s) => s !== "Uncertain Speaker"
      );
      speakersRef.current = next;
      return next;
    });
    if (socketRef.current?.isOpen() && sessionIdRef.current) {
      socketRef.current.send({
        type: "session:visual_context",
        sessionId: sessionIdRef.current,
        participants: roster.map((p) => p.name),
        localSpeakerName: localName || undefined,
      });
    }
  };

  const handleServerWsMessage = (msg: ServerWsMessage) => {
    if (msg.type === "session:started") {
      setStudioError("");
      if (recordingStateRef.current === "connecting") {
        setRecordingState("recording");
      }
      return;
    }
    if (msg.type === "session:synced") {
      if (msg.transcript.length > 0) {
        setTranscript(msg.transcript);
        transcriptRef.current = msg.transcript;
        setSpeakers(msg.speakers);
        speakersRef.current = msg.speakers;
      }
      if (msg.intelligence) {
        setLiveIntelligence(msg.intelligence);
      }
      if (recordingStateRef.current === "reconnecting" || recordingStateRef.current === "connecting") {
        setRecordingState("recording");
      }
      return;
    }
    if (msg.type === "processing:state") {
      setInFlightChunks(msg.inFlightChunks);
      return;
    }
    if (msg.type === "transcript:interim") {
      setInterimTranscript({
        seq: msg.seq,
        speaker: msg.speaker,
        text: msg.text,
        originalText: msg.originalText,
        englishText: msg.englishText,
        detectedLanguage: msg.detectedLanguage,
        timestamp: msg.timestamp,
        uncertainSpeaker: msg.uncertainSpeaker,
      });
      return;
    }
    if (msg.type === "transcript:append") {
      setInterimTranscript((prev) => (prev && prev.seq <= msg.seq ? null : prev));
      setTranscript((prev) => {
        const existingIds = new Set(prev.map((item) => item.id));
        const additions = msg.utterances.filter((u) => !existingIds.has(u.id));
        const next = additions.length > 0 ? [...prev, ...additions] : prev;
        transcriptRef.current = next;
        return next;
      });
      setSpeakers(msg.speakers);
      speakersRef.current = msg.speakers;
      return;
    }
    if (msg.type === "speakers:updated") {
      setSpeakers(msg.speakers);
      speakersRef.current = msg.speakers;
      setTranscript(msg.transcript);
      transcriptRef.current = msg.transcript;
      return;
    }
    if (msg.type === "participants:roster") {
      const nextRoster: DetectedParticipant[] = Array.isArray(msg.roster) ? msg.roster : [];
      detectedRosterRef.current = nextRoster;
      setDetectedRoster(nextRoster);
      setMeetingPlatform(msg.platform || "");
      setDetectedParticipantCount(msg.participantCount || nextRoster.length);
      const nextActive = msg.activeVisualSpeaker || "";
      activeVisualSpeakerRef.current = nextActive;
      setActiveVisualSpeaker(nextActive);
      identityTrackerRef.current.setLocalSpeakerName(getLocalParticipantName());
      const normalizedPlatform: TabVisualParticipantSnapshot["platform"] | undefined =
        msg.platform === "Google Meet" ||
        msg.platform === "Zoom" ||
        msg.platform === "Microsoft Teams" ||
        msg.platform === "Other"
          ? msg.platform
          : undefined;
      identityTrackerRef.current.applyVisualSnapshot({
        platform: normalizedPlatform,
        participantCount: msg.participantCount,
        participants: nextRoster.map((p) => p.name),
        activeSpeaker: nextActive,
      });
      if (Array.isArray(msg.speakers) && msg.speakers.length > 0) {
        setSpeakers(msg.speakers);
        speakersRef.current = msg.speakers;
      }
      if (Array.isArray(msg.transcript) && msg.transcript.length > 0) {
        setTranscript(msg.transcript);
        transcriptRef.current = msg.transcript;
      }
      return;
    }
    if (msg.type === "intelligence:update") {
      setLiveIntelligenceLoading(false);
      setLiveIntelligence(msg.intelligence);
      return;
    }
    if (msg.type === "session:finalized") {
      setInterimTranscript(null);
      if (finalizeResolverRef.current) {
        const resolve = finalizeResolverRef.current;
        finalizeResolverRef.current = null;
        resolve(msg);
      }
      return;
    }
    if (msg.type === "error") {
      setStudioError(msg.message);
      if (
        finalizeResolverRef.current &&
        (!msg.recoverable || msg.code === "SESSION_NOT_FOUND")
      ) {
        const resolve = finalizeResolverRef.current;
        finalizeResolverRef.current = null;
        resolve(null);
      }
      if (!msg.recoverable && msg.code === "MISSING_API_KEY") {
        setRecordingState("error");
      }
    }
  };

  const attachAudioPipeline = async (
    acquired: AcquiredCaptureStream,
    source: CaptureSource,
    audioContext?: AudioContext | null,
    micAcquiredForTab?: AcquiredCaptureStream | null,
    initialMicPermission?: PermissionStatus
  ) => {
    if (pipelineRef.current) {
      await pipelineRef.current.stop().catch(() => {});
      pipelineRef.current = null;
    }

    setHasActiveAudio(false);
    setStreamEndedReason("");
    setInterruptionReason("");
    setCaptureSources(createEmptySourcesSnapshot(source));

    const pipeline = new AudioCapturePipeline({
      mode: source,
      tabAcquired: source === "tab" ? acquired : null,
      micAcquired: source === "tab" ? micAcquiredForTab || null : acquired,
      initialMicPermission,
      audioContext,
      onSourcesChange: (snapshot) => {
        setCaptureSources(snapshot);
        setHasActiveAudio(snapshot.tab.active || snapshot.microphone.active);
      },
      onSourceEvent: (ev) => {
        const timeStr = new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
        if (ev.kind === "disconnected" || ev.kind === "revoked") {
          setStudioError(ev.message);
        } else if (ev.kind === "reconnected") {
          setStudioError("");
        }
        setTranscript((prev) => [
          ...prev,
          {
            id: `sys-src-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            speaker: "System",
            text: ev.message,
            timestamp: timeStr,
            isSystemNote: true,
          },
        ]);
      },
      onTabFrame: async (frame) => {
        if (tabIdentifyInFlightRef.current) return;
        const activeSessionId = sessionIdRef.current;
        if (!activeSessionId) return;
        tabIdentifyInFlightRef.current = true;
        try {
          const authHeaders = await getFirebaseAuthHeaders();
          const snap = await postGeminiApi<TabVisualParticipantSnapshot>(
            "/api/gemini/identify-tab-participants",
            { "Content-Type": "application/json", ...authHeaders },
            {
              imageBase64: frame.imageBase64,
              mimeType: frame.mimeType,
            },
            "Tab participant identification failed."
          );
          if (!snap || sessionIdRef.current !== activeSessionId) return;

          const localName = getLocalParticipantName();
          identityTrackerRef.current.setLocalSpeakerName(localName);
          const { roster } = identityTrackerRef.current.applyVisualSnapshot(snap);
          detectedRosterRef.current = roster;
          setDetectedRoster(roster);
          if (snap.platform) setMeetingPlatform(snap.platform);
          const nextCount = Math.max(snap.participantCount || 0, roster.length);
          if (nextCount > 0) setDetectedParticipantCount(nextCount);
          if (snap.activeSpeaker) {
            const cleanActive = sanitizeDetectedParticipantName(snap.activeSpeaker);
            activeVisualSpeakerRef.current = cleanActive;
            setActiveVisualSpeaker(cleanActive);
          }

          const realNames = roster
            .map((p) => p.name)
            .filter((n) => n && !isGenericSpeakerLabel(n));
          if (realNames.length > 0) {
            setSpeakers((prev) => {
              const merged = Array.from(new Set([...prev, ...realNames])).filter(
                (s) => s !== "Uncertain Speaker"
              );
              speakersRef.current = merged;
              return merged;
            });
          }

          if (socketRef.current?.isOpen()) {
            socketRef.current.send({
              type: "session:visual_context",
              sessionId: activeSessionId,
              platform: snap.platform,
              participantCount: snap.participantCount,
              participants: snap.participants,
              activeSpeaker: snap.activeSpeaker,
              selfName: snap.selfName || localName || undefined,
              localSpeakerName: localName || undefined,
            });
          }
        } catch {
          // Visual participant capture is best-effort
        } finally {
          tabIdentifyInFlightRef.current = false;
        }
      },
      onChunk: async (chunk) => {
        lastChunkSeqRef.current = chunk.seq;
        if (socketRef.current && socketRef.current.isOpen()) {
          socketRef.current.send({
            type: "audio:chunk",
            sessionId: sessionIdRef.current,
            seq: chunk.seq,
            timestamp: chunk.timestamp,
            mimeType: chunk.mimeType,
            audioBase64: chunk.audioBase64,
            acousticFeatures: chunk.acousticFeatures,
          });
          return;
        }

        // Diarized HTTP transcription + voiceprint speaker identity + live intelligence fallback when WS is unavailable
        try {
          setInFlightChunks((c) => c + 1);
          const targetSessionId = sessionIdRef.current;
          const localName = getLocalParticipantName();
          identityTrackerRef.current.setLocalSpeakerName(localName);
          const authHeaders = await getFirebaseAuthHeaders();
          const data = await postGeminiApi<{
            utterances?: TranscriptItem[];
            text?: string;
            speakers?: string[];
            retroactiveRenames?: Array<{ oldName?: string; newName?: string; from?: string; to?: string }>;
          }>(
            "/api/gemini/transcribe",
            { "Content-Type": "application/json", ...authHeaders },
            {
              audioBase64: chunk.audioBase64,
              mimeType: chunk.mimeType,
              sessionId: targetSessionId,
              timestamp: chunk.timestamp,
              knownSpeakers: speakersRef.current,
              speakerAliases: speakerAliasesRef.current,
              localSpeakerName: localName || undefined,
              participantRoster: detectedRosterRef.current.map((p) => p.name),
              activeVisualSpeaker: activeVisualSpeakerRef.current || undefined,
              voiceProfileSummary: identityTrackerRef.current.formatVoiceProfilePromptLines(),
              recentTranscript: transcriptRef.current
                .filter((t) => !t.isSystemNote)
                .slice(-6)
                .map((t) => ({ speaker: t.speaker, text: t.text })),
              acousticFeatures: chunk.acousticFeatures,
            },
            "Audio transcription failed."
          );

          if (sessionIdRef.current !== targetSessionId) return;

          const rawUtterances: TranscriptItem[] = Array.isArray(data?.utterances)
            ? data.utterances.map((u: TranscriptItem, idx: number) => ({
                ...u,
                id: u.id || `utt-http-${chunk.seq}-${idx}-${Date.now()}`,
                chunkSeq: chunk.seq,
                timestamp: u.timestamp || chunk.timestamp,
                isFinal: true,
              }))
            : data?.text && String(data.text).trim()
            ? [
                {
                  id: `utt-http-${chunk.seq}-${Date.now()}`,
                  speaker: "Uncertain Speaker",
                  speakerId: "Uncertain Speaker",
                  text: String(data.text).trim(),
                  timestamp: chunk.timestamp,
                  chunkSeq: chunk.seq,
                  isFinal: true,
                  highlighted: false,
                  uncertainSpeaker: true,
                  speakerConfidence: "low",
                },
              ]
            : [];

          const tracked = identityTrackerRef.current.resolveUtterances(
            rawUtterances,
            chunk.acousticFeatures
          );
          const utterances: TranscriptItem[] = tracked.utterances.map((u, idx) => ({
            ...rawUtterances[idx],
            ...u,
          }));
          const allRenames = [
            ...(Array.isArray(data?.retroactiveRenames) ? data.retroactiveRenames : []),
            ...tracked.retroactiveRenames,
          ];
          if (allRenames.length > 0) {
            applyRetroactiveRenamesClient(allRenames);
          }

          const updatedRoster = identityTrackerRef.current.getRoster();
          if (updatedRoster.length > 0) {
            detectedRosterRef.current = updatedRoster;
            setDetectedRoster(updatedRoster);
          }

          if (utterances.length > 0) {
            setTranscript((prev) => {
              const existingIds = new Set(prev.map((item) => item.id));
              const recent = prev.slice(-4);
              const additions = utterances.filter(
                (u) =>
                  !existingIds.has(u.id) &&
                  !recent.some(
                    (r) =>
                      r.text.toLowerCase() === u.text.toLowerCase() &&
                      r.speaker === u.speaker
                  )
              );
              const next = additions.length > 0 ? [...prev, ...additions] : prev;
              transcriptRef.current = next;
              return next;
            });

            const utteranceSpeakers = utterances
              .map((u) => u.speaker)
              .filter((s) => s && s !== "Uncertain Speaker");
            const serverSpeakers = Array.isArray(data?.speakers) ? data.speakers : [];
            const mergedSpeakers = Array.from(
              new Set([...speakersRef.current, ...serverSpeakers, ...utteranceSpeakers])
            ).filter((s) => s !== "Uncertain Speaker");
            setSpeakers(mergedSpeakers);
            speakersRef.current = mergedSpeakers;

            const spokenCount = transcriptRef.current.filter(
              (t) => !t.isSystemNote && t.text.trim()
            ).length;
            scheduleHttpLiveIntelligence(spokenCount <= 2);
          }
          setStudioError((prev) =>
            prev.startsWith("Transcription error:") ? "" : prev
          );
        } catch (err: any) {
          const msg = err?.message || "Transcription service failed for an audio chunk.";
          console.warn("HTTP transcription fallback error:", msg);
          setStudioError(`Transcription error: ${msg}`);
        } finally {
          setInFlightChunks((c) => Math.max(0, c - 1));
        }
      },
      onLevel: (rms) => {
        setLiveRmsLevel(rms);
      },
      onSpectrum: (bins) => {
        setSpectrumBins(bins);
      },
      onInterruptionChange: (interrupted, reason) => {
        setInterruptionReason(interrupted ? reason : "");
      },
      onDeviceChange: (newLabel) => {
        setSourceLabel(newLabel);
      },
      onStreamEnded: (reason) => {
        setStreamEndedReason(reason);
        setInterruptionReason("");
        setHasActiveAudio(false);
        setSpectrumBins(EMPTY_SPECTRUM_BINS);
        setLiveRmsLevel(0);
        setInterimTranscript(null);
        setRecordingState("error");
        const timeStr = new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
        setTranscript((prev) => [
          ...prev,
          {
            id: "sys-end-" + Date.now(),
            speaker: "System",
            text:
              source === "tab"
                ? "Browser tab audio sharing ended. Re-share tab audio or click Stop Meeting to finalize notes."
                : reason || "Microphone input disconnected.",
            timestamp: timeStr,
            isSystemNote: true,
          },
        ]);
      },
    });

    await pipeline.start();
    pipelineRef.current = pipeline;
    const snap = pipeline.getSourcesSnapshot();
    setCaptureSources(snap);
    setHasActiveAudio(snap.tab.active || snap.microphone.active);
  };

  const beginLiveSessionWithStream = async (
    title: string,
    source: CaptureSource,
    sourceName: string,
    acquired: AcquiredCaptureStream,
    audioContext?: AudioContext | null,
    micAcquiredForTab?: AcquiredCaptureStream | null,
    initialMicPermission?: PermissionStatus
  ) => {
    await pipelineRef.current?.stop().catch(() => {});
    socketRef.current?.close();

    const createdAtMs = Date.now();
    const roomId = `room-${createdAtMs}-${Math.random().toString(36).slice(2, 7)}`;
    sessionIdRef.current = roomId;
    lastChunkSeqRef.current = 0;
    speakerAliasesRef.current = {};
    manualPausedRoomRef.current = false;
    if (httpIntelTimerRef.current) {
      clearTimeout(httpIntelTimerRef.current);
      httpIntelTimerRef.current = null;
    }
    lastHttpIntelCountRef.current = 0;
    lastHttpIntelAtRef.current = 0;
    const localName = getLocalParticipantName();
    identityTrackerRef.current = new SpeakerIdentityTracker({ localSpeakerName: localName });
    const initialRoster = identityTrackerRef.current.getRoster();
    detectedRosterRef.current = initialRoster;
    setDetectedRoster(initialRoster);
    setMeetingPlatform("");
    setDetectedParticipantCount(initialRoster.length);
    activeVisualSpeakerRef.current = "";
    setActiveVisualSpeaker("");
    setLiveIntelligenceLoading(false);

    setMeetingTitle(title);
    meetingTitleRef.current = title;
    setCaptureSource(source);
    captureSourceRef.current = source;
    setSourceLabel(sourceName);
    setCaptureSources(createEmptySourcesSnapshot(source));
    setSpeakers([]);
    speakersRef.current = [];
    setTranscript([]);
    transcriptRef.current = [];
    setInterimTranscript(null);
    setLiveIntelligence({
      keyPoints: [],
      topics: [],
      decisions: [],
      unresolvedQuestions: [],
      emergingActionItems: [],
      updatedAt: "",
    });
    setInFlightChunks(0);
    setRecordingSeconds(0);
    setIsMicMuted(false);
    setStudioError("");
    setStreamEndedReason("");
    setInterruptionReason("");
    setWsReconnectAttempt(0);
    setRoomNotFound(false);
    setRoomHydrating(false);
    setRecordingState("connecting");

    const socket = new MeetingCaptureSocket({
      sessionId: roomId,
      getAuthToken: async () =>
        auth?.currentUser ? auth.currentUser.getIdToken() : undefined,
      getSyncPayload: () => ({
        title: meetingTitleRef.current,
        source: captureSourceRef.current,
        transcript: transcriptRef.current,
        speakers: speakersRef.current,
        speakerAliases: speakerAliasesRef.current,
        lastSeq: lastChunkSeqRef.current,
        localSpeakerName: getLocalParticipantName() || undefined,
        participantRoster: detectedRosterRef.current.map((p) => p.name),
      }),
      onMessage: handleServerWsMessage,
      onStateChange: (nextWs, attempt = 0) => {
        setWsState(nextWs);
        setWsReconnectAttempt(attempt);
        if ((nextWs === "closed" || nextWs === "failed") && finalizeResolverRef.current) {
          const resolve = finalizeResolverRef.current;
          finalizeResolverRef.current = null;
          resolve(null);
        }
        const cur = recordingStateRef.current;
        if (
          cur === "stopping" ||
          cur === "processing" ||
          cur === "completed" ||
          cur === "error" ||
          cur === "paused"
        ) {
          return;
        }
        if (nextWs === "reconnecting" && cur !== "recording") {
          setRecordingState("reconnecting");
        } else if (nextWs === "connected" || nextWs === "failed") {
          if (pipelineRef.current) {
            setRecordingState("recording");
          }
        }
      },
      onReconnectExhausted: () => {
        setWsState("failed");
        if (finalizeResolverRef.current) {
          const resolve = finalizeResolverRef.current;
          finalizeResolverRef.current = null;
          resolve(null);
        }
      },
    });
    socketRef.current = socket;
    socket.connect();

    try {
      await attachAudioPipeline(
        acquired,
        source,
        audioContext,
        micAcquiredForTab,
        initialMicPermission
      );
    } catch (err) {
      socket.close();
      socketRef.current = null;
      sessionIdRef.current = "";
      stopStreamTracks(acquired.fullStream);
      stopStreamTracks(acquired.audioStream);
      if (micAcquiredForTab) {
        stopStreamTracks(micAcquiredForTab.fullStream);
        stopStreamTracks(micAcquiredForTab.audioStream);
      }
      stopAllActiveCaptureStreams();
      if (audioContext && audioContext.state !== "closed") {
        audioContext.close().catch(() => {});
      }
      setHasActiveAudio(false);
      setCaptureSources(createEmptySourcesSnapshot(source));
      throw err;
    }

    const liveRoomRecord: MeetingRecord = {
      id: roomId,
      title: title.trim() || "Untitled Meeting",
      date: new Date(createdAtMs).toLocaleString(),
      duration: "00:00",
      participants: [],
      transcript: [],
      summary: "Live meeting session in progress...",
      keyTopics: [],
      keyPoints: [],
      decisions: [],
      unresolvedQuestions: [],
      uncertainties: [],
      actionItems: [],
      sentiment: "Informational",
      captureSource: source,
      status: "processing",
      shareEnabled: false,
      createdAtMs,
    };

    upsertLocalPendingMeeting(liveRoomRecord);
    setMeetings((prev) => [liveRoomRecord, ...prev.filter((m) => m.id !== roomId)]);
    syncMeetingsToServer([liveRoomRecord]);
    if (currentUser && db) {
      saveMeetingToFirestore(currentUser.uid, liveRoomRecord).catch(() => {});
    }

    setRecordingState("recording");
    setShowStartModal(false);
    setPendingTabStep(null);
    setLiveAlert({ title, source });
    saveActiveRoom({
      sessionId: roomId,
      meetingTitle: title,
      captureSource: source,
      sourceLabel: sourceName,
      startedAtMs: createdAtMs,
      lastSavedAtMs: createdAtMs,
      recordingSeconds: 0,
      transcript: [],
      speakers: [],
      speakerAliases: {},
      liveIntelligence: {
        keyPoints: [],
        topics: [],
        decisions: [],
        unresolvedQuestions: [],
        emergingActionItems: [],
        updatedAt: "",
      },
      isMicMuted: false,
      recordingState: "recording",
      manualPause: false,
    });
    navigateToView("live", { roomId });
  };

  const watchPendingTabEnded = (tab: AcquiredCaptureStream): (() => void) => {
    const cleanups: Array<() => void> = [];
    for (const track of tab.fullStream.getTracks()) {
      const onEnded = () => {
        if (!pendingTabCaptureRef.current) return;
        clearPendingTabCapture(true);
        setPendingTabStep(null);
        setLaunchBusySource(null);
        setRecordingState("idle");
        setLaunchError(
          "Browser tab sharing was stopped before recording started. Select a tab again to record."
        );
      };
      track.addEventListener("ended", onEnded);
      cleanups.push(() => track.removeEventListener("ended", onEnded));
    }
    return () => {
      cleanups.forEach((fn) => fn());
    };
  };

  const handleStartTabCapture = async (
    title: string,
    micDeviceId?: string,
    micDeviceLabel?: string
  ) => {
    if (captureLockRef.current) return;
    if (isLiveRecordingSessionActive()) {
      setLaunchError(
        "A recording session is already running. Stop the current meeting before starting another."
      );
      return;
    }
    captureLockRef.current = true;
    clearPendingTabCapture(true);
    setPendingTabStep(null);
    const unlockedCtx = unlockAudioContextSync();
    setLaunchBusySource("tab");
    setLaunchError("");
    setRecordingState("requesting_permission");
    try {
      const resolvedDeviceId = micDeviceId || defaultMicDeviceId || undefined;
      const outcome = await acquireCombinedTabAndMic({
        deviceId: resolvedDeviceId,
        autoRequestMicIfPrompt: false,
      });

      if (outcome.stage === "ready") {
        await beginLiveSessionWithStream(
          title,
          "tab",
          outcome.mic.sourceLabel || outcome.tab.sourceLabel,
          outcome.tab,
          unlockedCtx,
          outcome.mic,
          "granted"
        );
        return;
      }

      const cleanupTrackListener = watchPendingTabEnded(outcome.tab);
      pendingTabCaptureRef.current = {
        tab: outcome.tab,
        audioContext: unlockedCtx,
        title,
        micDeviceId: resolvedDeviceId,
        micDeviceLabel,
        cleanupTrackListener,
      };
      setPendingTabStep({
        stage:
          outcome.stage === "needs_mic_fallback"
            ? "mic_fallback_choice"
            : "explain_mic_permission",
        title,
        tabLabel: outcome.tab.sourceLabel,
        micPermission: outcome.micPermission,
        micDeviceId: resolvedDeviceId,
        micDeviceLabel,
        reason: outcome.stage === "needs_mic_fallback" ? outcome.reason : undefined,
      });
      setRecordingState("idle");
    } catch (err: any) {
      clearPendingTabCapture(true);
      if (unlockedCtx && unlockedCtx.state !== "closed") {
        unlockedCtx.close().catch(() => {});
      }
      setLaunchError(err?.message || "Unable to start browser tab audio capture.");
      setRecordingState("idle");
    } finally {
      setLaunchBusySource(null);
      captureLockRef.current = false;
    }
  };

  const handleConfirmPendingTabAllowMic = async () => {
    const pending = pendingTabCaptureRef.current;
    if (!pending || captureLockRef.current) return;
    const tabAlive = pending.tab.audioStream
      .getAudioTracks()
      .some((t) => t.readyState === "live");
    if (!tabAlive) {
      clearPendingTabCapture(true);
      setPendingTabStep(null);
      setLaunchError("Shared browser tab was closed. Please choose your tab again.");
      return;
    }

    captureLockRef.current = true;
    setLaunchBusySource("tab");
    setLaunchError("");
    setRecordingState("requesting_permission");
    try {
      const currentPerm = await queryMicrophonePermission().catch(() => "unknown" as const);
      if (
        currentPerm === "denied" ||
        currentPerm === "revoked" ||
        currentPerm === "unsupported"
      ) {
        setPendingTabStep((prev) =>
          prev
            ? {
                ...prev,
                stage: "mic_fallback_choice",
                micPermission: currentPerm,
                reason: getPermissionRecoveryInstructions("microphone", currentPerm),
              }
            : null
        );
        setRecordingState("idle");
        return;
      }

      let mic: AcquiredCaptureStream;
      try {
        mic = await acquireMicrophoneStream(pending.micDeviceId, {
          preserveExistingStreams: true,
        });
      } catch (micErr: any) {
        const perm = classifyMediaErrorPermission(micErr, "microphone");
        const finalPerm: PermissionStatus = perm !== "unknown" ? perm : "unavailable";
        setPendingTabStep((prev) =>
          prev
            ? {
                ...prev,
                stage: "mic_fallback_choice",
                micPermission: finalPerm,
                reason:
                  micErr?.message ||
                  getPermissionRecoveryInstructions("microphone", finalPerm),
              }
            : null
        );
        setRecordingState("idle");
        return;
      }

      pending.cleanupTrackListener?.();
      pendingTabCaptureRef.current = null;
      await beginLiveSessionWithStream(
        pending.title,
        "tab",
        mic.sourceLabel || pending.tab.sourceLabel,
        pending.tab,
        pending.audioContext,
        mic,
        "granted"
      );
    } catch (err: any) {
      clearPendingTabCapture(true);
      setPendingTabStep(null);
      setLaunchError(err?.message || "Unable to start combined recording.");
      setRecordingState("idle");
    } finally {
      setLaunchBusySource(null);
      captureLockRef.current = false;
    }
  };

  const handleConfirmPendingTabOnly = async () => {
    const pending = pendingTabCaptureRef.current;
    if (!pending || captureLockRef.current) return;
    const tabAlive = pending.tab.audioStream
      .getAudioTracks()
      .some((t) => t.readyState === "live");
    if (!tabAlive) {
      clearPendingTabCapture(true);
      setPendingTabStep(null);
      setLaunchError("Shared browser tab was closed. Please choose your tab again.");
      return;
    }

    const currentMicPerm = pendingTabStep?.micPermission || "denied";
    captureLockRef.current = true;
    setLaunchBusySource("tab");
    setLaunchError("");
    try {
      pending.cleanupTrackListener?.();
      pendingTabCaptureRef.current = null;
      await beginLiveSessionWithStream(
        pending.title,
        "tab",
        pending.tab.sourceLabel,
        pending.tab,
        pending.audioContext,
        null,
        currentMicPerm
      );
    } catch (err: any) {
      setPendingTabStep(null);
      setLaunchError(err?.message || "Unable to start browser tab capture.");
      setRecordingState("idle");
    } finally {
      setLaunchBusySource(null);
      captureLockRef.current = false;
    }
  };

  const handleRetryPendingTabMicCheck = async () => {
    const pending = pendingTabCaptureRef.current;
    if (!pending || captureLockRef.current) return;
    const res = await requestMicAccessForDeviceList();
    if (res.permission === "granted") {
      await handleConfirmPendingTabAllowMic();
      return;
    }
    setPendingTabStep((prev) =>
      prev
        ? {
            ...prev,
            stage: "mic_fallback_choice",
            micPermission: res.permission,
            reason:
              res.error ||
              getPermissionRecoveryInstructions("microphone", res.permission),
          }
        : null
    );
  };

  const handleCancelPendingTabStep = () => {
    clearPendingTabCapture(true);
    setPendingTabStep(null);
    setLaunchBusySource(null);
    setLaunchError("");
    setRecordingState("idle");
  };

  const handleStartMicCapture = async (
    title: string,
    deviceId?: string,
    deviceLabel?: string
  ) => {
    if (captureLockRef.current) return;
    if (isLiveRecordingSessionActive()) {
      setLaunchError(
        "A recording session is already running. Stop the current meeting before starting another."
      );
      return;
    }
    captureLockRef.current = true;
    clearPendingTabCapture(true);
    setPendingTabStep(null);
    const unlockedCtx = unlockAudioContextSync();
    setLaunchBusySource("microphone");
    setLaunchError("");
    setRecordingState("requesting_permission");
    try {
      const currentPerm = await queryMicrophonePermission().catch(() => "unknown" as const);
      if (
        currentPerm === "denied" ||
        currentPerm === "revoked" ||
        currentPerm === "unsupported"
      ) {
        throw new Error(getPermissionRecoveryInstructions("microphone", currentPerm));
      }
      const acquired = await acquireMicrophoneStream(
        deviceId || defaultMicDeviceId || undefined
      );
      await beginLiveSessionWithStream(
        title,
        "microphone",
        deviceLabel || acquired.sourceLabel,
        acquired,
        unlockedCtx,
        null,
        "granted"
      );
    } catch (err: any) {
      if (unlockedCtx && unlockedCtx.state !== "closed") {
        unlockedCtx.close().catch(() => {});
      }
      setLaunchError(err?.message || "Unable to start microphone capture.");
      setRecordingState("idle");
    } finally {
      setLaunchBusySource(null);
      captureLockRef.current = false;
    }
  };

  const handleReshareTabAudio = async () => {
    if (captureLockRef.current) return;
    captureLockRef.current = true;
    const unlockedCtx = unlockAudioContextSync();
    setStudioError("");
    try {
      const outcome = await acquireCombinedTabAndMic({
        deviceId: defaultMicDeviceId || undefined,
        autoRequestMicIfPrompt: false,
      });
      const micForTab = outcome.stage === "ready" ? outcome.mic : null;
      await attachAudioPipeline(
        outcome.tab,
        "tab",
        unlockedCtx,
        micForTab,
        outcome.micPermission
      );
      setSourceLabel(micForTab?.sourceLabel || outcome.tab.sourceLabel);
      setRecordingState("recording");
      setStreamEndedReason("");
    } catch (err: any) {
      if (unlockedCtx && unlockedCtx.state !== "closed") {
        unlockedCtx.close().catch(() => {});
      }
      setStudioError(err?.message || "Could not re-share browser tab audio.");
    } finally {
      captureLockRef.current = false;
    }
  };

  const handleConnectMicInLiveStudio = async () => {
    if (!pipelineRef.current || captureSource !== "tab" || captureLockRef.current) return;
    captureLockRef.current = true;
    setStudioError("");
    try {
      const perm = await queryMicrophonePermission().catch(() => "unknown" as const);
      if (perm === "denied" || perm === "revoked" || perm === "unsupported") {
        setStudioError(getPermissionRecoveryInstructions("microphone", perm));
        return;
      }
      const mic = await acquireMicrophoneStream(defaultMicDeviceId || undefined, {
        preserveExistingStreams: true,
      });
      pipelineRef.current.attachMicrophone(mic);
      setIsMicMuted(false);
    } catch (err: any) {
      setStudioError(err?.message || "Could not connect microphone to this meeting.");
    } finally {
      captureLockRef.current = false;
    }
  };

  const handleResumeMicAudio = async (deviceId?: string) => {
    if (captureLockRef.current) return;
    captureLockRef.current = true;
    manualPausedRoomRef.current = false;
    const unlockedCtx = unlockAudioContextSync();
    setStudioError("");
    try {
      const perm = await queryMicrophonePermission().catch(() => "unknown" as const);
      if (perm === "denied" || perm === "revoked" || perm === "unsupported") {
        throw new Error(getPermissionRecoveryInstructions("microphone", perm));
      }
      const acquired = await acquireMicrophoneStream(
        deviceId || defaultMicDeviceId || undefined
      );
      await attachAudioPipeline(acquired, "microphone", unlockedCtx, null, "granted");
      setSourceLabel(acquired.sourceLabel);
      setRecordingState("recording");
      setStreamEndedReason("");
    } catch (err: any) {
      if (unlockedCtx && unlockedCtx.state !== "closed") {
        unlockedCtx.close().catch(() => {});
      }
      setStudioError(err?.message || "Could not re-connect microphone.");
    } finally {
      captureLockRef.current = false;
    }
  };

  const handleResumeAudio = async () => {
    manualPausedRoomRef.current = false;
    if (captureSource === "tab") {
      await handleReshareTabAudio();
    } else {
      await handleResumeMicAudio();
    }
  };

  const handleRetryWs = () => {
    setStudioError("");
    socketRef.current?.retryConnect();
  };

  const handleTogglePause = () => {
    const currentlyPaused = recordingState === "paused";
    const nextPaused = !currentlyPaused;
    manualPausedRoomRef.current = nextPaused;
    pipelineRef.current?.setPaused(nextPaused);
    if (nextPaused) {
      setInterimTranscript(null);
      setRecordingState("paused");
    } else {
      setRecordingState("recording");
    }
  };

  const handleToggleMute = () => {
    const next = !isMicMuted;
    setIsMicMuted(next);
    pipelineRef.current?.setMuted(next);
  };

  const handleTitleChangeInStudio = (nextTitle: string) => {
    setMeetingTitle(nextTitle);
    socketRef.current?.send({
      type: "session:title",
      sessionId: sessionIdRef.current,
      title: nextTitle,
    });
  };

  const handleToggleLiveHighlight = (itemId: string, highlighted: boolean) => {
    setTranscript((prev) => {
      const next = prev.map((item) =>
        item.id === itemId ? { ...item, highlighted } : item
      );
      transcriptRef.current = next;
      return next;
    });
    socketRef.current?.send({
      type: "utterance:highlight",
      sessionId: sessionIdRef.current,
      itemId,
      highlighted,
    });
  };

  const handleToggleReviewHighlight = async (itemId: string, highlighted: boolean) => {
    if (!selectedMeeting) return;
    const updatedTranscript = selectedMeeting.transcript.map((item) =>
      item.id === itemId ? { ...item, highlighted } : item
    );
    const updatedMeeting = { ...selectedMeeting, transcript: updatedTranscript };
    setSelectedMeeting(updatedMeeting);
    setMeetings((prev) => prev.map((m) => (m.id === updatedMeeting.id ? updatedMeeting : m)));
    syncMeetingsToServer([updatedMeeting]);
    if (currentUser && db) {
      try {
        await updateMeetingTranscriptAndSpeakersInFirestore(
          currentUser.uid,
          updatedMeeting,
          updatedTranscript,
          updatedMeeting.participants
        );
      } catch {
        setSyncNotice("Highlight updated locally. Cloud sync is currently restricted.");
      }
    }
  };

  const handleAddManualUtterance = (speaker: string, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const utterance: TranscriptItem = {
      id: "note-" + Date.now(),
      speaker,
      text: clean,
      isFinal: true,
      highlighted: false,
      timestamp: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
    };
    setTranscript((prev) => {
      const next = [...prev, utterance];
      transcriptRef.current = next;
      return next;
    });
    if (speaker !== "Uncertain Speaker" && !speakers.includes(speaker)) {
      setSpeakers((prev) => {
        const next = [...prev, speaker];
        speakersRef.current = next;
        return next;
      });
    }
    socketRef.current?.send({
      type: "manual:utterance",
      sessionId: sessionIdRef.current,
      utterance,
    });
    scheduleHttpLiveIntelligence(false);
  };

  const handleRenameLiveSpeaker = (
    itemId: string,
    oldName: string,
    newName: string,
    scope: "all" | "single"
  ) => {
    const cleanNew = newName.trim();
    if (!cleanNew || cleanNew === oldName) return;

    setTranscript((prev) => {
      const next = prev.map((item) => {
        if (scope === "all" ? item.speaker === oldName : item.id === itemId) {
          return {
            ...item,
            speaker: cleanNew,
            speakerId: cleanNew,
            uncertainSpeaker:
              cleanNew === "Uncertain Speaker" ? item.uncertainSpeaker : false,
          };
        }
        return item;
      });
      transcriptRef.current = next;
      return next;
    });

    if (scope === "all") {
      identityTrackerRef.current.registerRename(oldName, cleanNew);
      const updatedRoster = identityTrackerRef.current.getRoster();
      detectedRosterRef.current = updatedRoster;
      setDetectedRoster(updatedRoster);
      if (oldName !== "Uncertain Speaker") {
        const nextAliases = { ...speakerAliasesRef.current };
        for (const [k, v] of Object.entries(nextAliases)) {
          if (v === oldName) nextAliases[k] = cleanNew;
        }
        nextAliases[oldName] = cleanNew;
        speakerAliasesRef.current = nextAliases;
      }
      setSpeakers((prev) => {
        const next = Array.from(
          new Set(prev.map((s) => (s === oldName ? cleanNew : s)))
        ).filter((s) => s !== "Uncertain Speaker");
        if (!next.includes(cleanNew) && cleanNew !== "Uncertain Speaker") {
          next.push(cleanNew);
        }
        speakersRef.current = next;
        return next;
      });
      setLiveIntelligence((prev) =>
        applySpeakerRenameToLiveIntelligence(prev, oldName, cleanNew)
      );
    } else if (cleanNew !== "Uncertain Speaker" && !speakers.includes(cleanNew)) {
      identityTrackerRef.current.ensureRosterEntry(cleanNew, "manual");
      const updatedRoster = identityTrackerRef.current.getRoster();
      detectedRosterRef.current = updatedRoster;
      setDetectedRoster(updatedRoster);
      setSpeakers((prev) => {
        const next = [...prev, cleanNew];
        speakersRef.current = next;
        return next;
      });
    }

    socketRef.current?.send({
      type: "speaker:rename",
      sessionId: sessionIdRef.current,
      oldName,
      newName: cleanNew,
      scope,
      itemId: scope === "single" ? itemId : undefined,
    });
  };

  const persistUpdatedReviewMeeting = async (updatedMeeting: MeetingRecord) => {
    setSelectedMeeting(updatedMeeting);
    setMeetings((prev) =>
      prev.map((m) => (m.id === updatedMeeting.id ? updatedMeeting : m))
    );
    syncMeetingsToServer([updatedMeeting]);
    if (
      updatedMeeting.status === "failed" ||
      updatedMeeting.status === "processing"
    ) {
      upsertLocalPendingMeeting(updatedMeeting);
    }

    if (currentUser && db) {
      try {
        await updateMeetingTranscriptAndSpeakersInFirestore(
          currentUser.uid,
          updatedMeeting,
          updatedMeeting.transcript,
          updatedMeeting.participants
        );
        if (updatedMeeting.shareEnabled && updatedMeeting.shareToken) {
          await publishSharedMeetingSnapshot(
            currentUser.uid,
            updatedMeeting.shareToken,
            updatedMeeting.sharedAt || new Date().toISOString(),
            updatedMeeting
          ).catch(() => {});
        }
      } catch {
        setSyncNotice("Speaker updated locally. Cloud sync is currently restricted.");
      }
    }
  };

  const handleRenameReviewSpeaker = async (
    itemId: string,
    oldName: string,
    newName: string,
    scope: "all" | "single"
  ) => {
    if (!selectedMeeting) return;
    const updatedMeeting = applySpeakerRenameToMeeting(
      selectedMeeting,
      oldName,
      newName,
      scope,
      itemId
    );
    if (updatedMeeting === selectedMeeting) return;
    await persistUpdatedReviewMeeting(updatedMeeting);
  };

  const handleBulkMapReviewSpeakers = async (mappings: Record<string, string>) => {
    if (!selectedMeeting) return;
    setSpeakerPanelBusy(true);
    try {
      const updatedMeeting = applyBulkSpeakerMappingsToMeeting(
        selectedMeeting,
        mappings
      );
      await persistUpdatedReviewMeeting(updatedMeeting);
    } finally {
      setSpeakerPanelBusy(false);
    }
  };

  const dispatchDualRemindersForItems = (
    items: MeetingRecord["actionItems"],
    meetingId: string,
    meetingTitleText: string,
    reason: "assigned" | "due_soon" | "overdue",
    force = false
  ) => {
    const nextNotices: DualReminderNotice[] = [];
    for (const act of items) {
      const key = `${meetingId}:${act.id}:${reason}`;
      if (!force && notifiedReminderKeysRef.current.has(key)) continue;
      notifiedReminderKeysRef.current.add(key);
      const notice = buildDualReminderNotice(act, meetingId, meetingTitleText, reason);
      nextNotices.push(notice);
      if (
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          const prefix =
            reason === "overdue"
              ? "Overdue Role & Task"
              : reason === "due_soon"
              ? "Upcoming Deadline Reminder"
              : "Role & Task Assigned";
          new Notification(`${prefix}: ${notice.role}`, {
            body: `Reminder to ${notice.assignedBy} & ${notice.assignee}: ${notice.task} (Due: ${notice.deadlineLabel})`,
          });
        } catch {
          // Ignore notification dispatch failures
        }
      }
    }
    if (nextNotices.length > 0) {
      setDualReminders((prev) => {
        const seen = new Set(prev.map((n) => n.id));
        const merged = [...nextNotices.filter((n) => !seen.has(n.id)), ...prev];
        return merged.slice(0, 6);
      });
    }
  };

  const triggerManualDualReminder = async (meeting: MeetingRecord, actionId?: string) => {
    const targetItems = actionId
      ? meeting.actionItems.filter((a) => a.id === actionId)
      : meeting.actionItems.filter((a) => !a.completed);
    if (targetItems.length === 0) return;

    const nowIso = new Date().toISOString();
    const hasOverdue = targetItems.some(
      (a) => getActionItemDeadlineStatus(a, Date.now()) === "overdue"
    );
    dispatchDualRemindersForItems(
      targetItems,
      meeting.id,
      meeting.title,
      hasOverdue ? "overdue" : "assigned",
      true
    );

    const targetIds = new Set(targetItems.map((a) => a.id));
    const updatedItems = meeting.actionItems.map((item) =>
      targetIds.has(item.id)
        ? {
            ...item,
            reminderSent: true,
            reminderSentToAssignee: true,
            reminderSentToAssigner: true,
            reminderSentAt: nowIso,
          }
        : item
    );
    const updatedMeeting = { ...meeting, actionItems: updatedItems };
    if (selectedMeeting?.id === meeting.id) {
      setSelectedMeeting(updatedMeeting);
    }
    setMeetings((prev) => prev.map((m) => (m.id === meeting.id ? updatedMeeting : m)));
    syncMeetingsToServer([updatedMeeting]);
    if (currentUser && db) {
      await updateMeetingActionItemsInFirestore(
        currentUser.uid,
        meeting.id,
        updatedItems,
        updatedMeeting
      ).catch(() => {});
    }
  };

  useEffect(() => {
    if (!currentUser || meetings.length === 0) return;
    const dueSoonThresholdMs = 24 * 60 * 60 * 1000;

    for (const meeting of meetings) {
      if (meeting.status === "processing" || !meeting.actionItems?.length) continue;

      const itemsNeedingSync: MeetingRecord["actionItems"] = [];
      for (const act of meeting.actionItems) {
        if (act.completed) continue;
        const dlStatus = getActionItemDeadlineStatus(act, actionNowMs);
        const dlMs = parseActionItemDeadlineMs(act);

        if (dlStatus === "overdue") {
          dispatchDualRemindersForItems([act], meeting.id, meeting.title, "overdue");
        } else if (dlMs !== null && dlMs - actionNowMs > 0 && dlMs - actionNowMs <= dueSoonThresholdMs) {
          dispatchDualRemindersForItems([act], meeting.id, meeting.title, "due_soon");
        } else if (!act.reminderSentToAssignee || !act.reminderSentToAssigner) {
          dispatchDualRemindersForItems([act], meeting.id, meeting.title, "assigned");
          itemsNeedingSync.push(act);
        }
      }

      if (itemsNeedingSync.length > 0 && db) {
        const nowIso = new Date().toISOString();
        const neededIds = new Set(itemsNeedingSync.map((i) => i.id));
        const updatedItems = meeting.actionItems.map((item) =>
          neededIds.has(item.id)
            ? {
                ...item,
                reminderSent: true,
                reminderSentToAssignee: true,
                reminderSentToAssigner: true,
                reminderSentAt: item.reminderSentAt || nowIso,
              }
            : item
        );
        const updatedMeeting = { ...meeting, actionItems: updatedItems };
        setMeetings((prev) =>
          prev.map((m) => (m.id === meeting.id ? updatedMeeting : m))
        );
        syncMeetingsToServer([updatedMeeting]);
        updateMeetingActionItemsInFirestore(
          currentUser.uid,
          meeting.id,
          updatedItems,
          updatedMeeting
        ).catch(() => {});
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetings, actionNowMs, currentUser?.uid]);

  const buildReportMeetingFields = (
    base: MeetingRecord,
    report: MeetingSummaryReport,
    status: MeetingRecord["status"],
    processingError?: string
  ): MeetingRecord => {
    const finalizedAtIso = new Date().toISOString();
    const mappedActionItems = (report.actionItems || []).map((item, idx) => {
      const assignedTime =
        item.assignedAt && !Number.isNaN(Date.parse(item.assignedAt))
          ? new Date(item.assignedAt).toISOString()
          : finalizedAtIso;
      const deadlineText = (item.deadline || "").trim() || "Not specified";
      const rawDeadlineAt = (item.deadlineAt || "").trim();
      const parsedDeadlineMs = rawDeadlineAt ? Date.parse(rawDeadlineAt) : NaN;
      const deadlineAtIso =
        !Number.isNaN(parsedDeadlineMs) && parsedDeadlineMs > 0
          ? new Date(parsedDeadlineMs).toISOString()
          : resolveDeadlineIsoFromText(deadlineText, assignedTime);
      const assigneeName = (item.assignee || "").trim() || "Unassigned (not specified)";
      const assignerName =
        (item.assignedBy || "").trim() ||
        currentUser?.username ||
        currentUser?.email ||
        "Meeting Host";
      const roleName = (item.role || "").trim() || "Not specified";
      const hasTask = Boolean(item.task?.trim());

      return {
        id: `act-${idx}-${base.createdAtMs || Date.now()}`,
        task: item.task,
        assignee: assigneeName,
        role: roleName,
        assignedAt: assignedTime,
        deadline: deadlineText,
        ...(deadlineAtIso ? { deadlineAt: deadlineAtIso } : {}),
        assignedBy: assignerName,
        completed: false,
        reminderSent: hasTask,
        reminderSentToAssignee: true,
        reminderSentToAssigner: true,
        ...(hasTask ? { reminderSentAt: assignedTime } : {}),
        uncertain: Boolean(item.uncertain),
      };
    });

    return {
      ...base,
      summary: report.summary,
      keyTopics: report.keyTopics || [],
      keyPoints: report.keyPoints || [],
      decisions: report.decisions || [],
      unresolvedQuestions: report.unresolvedQuestions || [],
      uncertainties: report.uncertainties || [],
      actionItems: mappedActionItems,
      sentiment: report.sentiment || "Productive",
      status,
      processingError: processingError || undefined,
    };
  };

  const handleRetryGenerateReport = async (targetMeeting: MeetingRecord) => {
    if (retryingReport) return;
    setRetryingReport(true);
    setIsSummarizing(true);
    const processingRecord: MeetingRecord = {
      ...targetMeeting,
      status: "processing",
      processingError: undefined,
    };
    setSelectedMeeting(processingRecord);
    setMeetings((prev) =>
      prev.map((m) => (m.id === processingRecord.id ? processingRecord : m))
    );

    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const data = await postGeminiApi<MeetingSummaryReport>(
        "/api/gemini/summarize",
        { "Content-Type": "application/json", ...authHeaders },
        {
          title: targetMeeting.title,
          transcript: targetMeeting.transcript,
          participants: targetMeeting.participants,
          meetingEndedAtIso: new Date().toISOString(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        "AI summary generation failed."
      );

      const finalRecord = buildReportMeetingFields(
        processingRecord,
        data as MeetingSummaryReport,
        "completed"
      );
      setSelectedMeeting(finalRecord);
      setMeetings((prev) =>
        prev.map((m) => (m.id === finalRecord.id ? finalRecord : m))
      );
      if (finalRecord.actionItems.length > 0) {
        dispatchDualRemindersForItems(
          finalRecord.actionItems,
          finalRecord.id,
          finalRecord.title,
          "assigned"
        );
      }
      syncMeetingsToServer([finalRecord]);
      removeLocalPendingMeeting(finalRecord.id);

      if (currentUser && db) {
        await updateMeetingReportInFirestore(currentUser.uid, finalRecord).catch(() => {});
        if (finalRecord.shareEnabled && finalRecord.shareToken) {
          await publishSharedMeetingSnapshot(
            currentUser.uid,
            finalRecord.shareToken,
            finalRecord.sharedAt || new Date().toISOString(),
            finalRecord
          ).catch(() => {});
        }
      }
    } catch (err: any) {
      const errorMsg = err?.message || "Unable to generate AI meeting report.";
      const failedRecord: MeetingRecord = {
        ...targetMeeting,
        status: "failed",
        processingError: errorMsg,
      };
      setSelectedMeeting(failedRecord);
      setMeetings((prev) =>
        prev.map((m) => (m.id === failedRecord.id ? failedRecord : m))
      );
      upsertLocalPendingMeeting(failedRecord);
      if (currentUser && db) {
        await updateMeetingReportInFirestore(currentUser.uid, failedRecord).catch(() => {});
      }
    } finally {
      setIsSummarizing(false);
      setRetryingReport(false);
    }
  };

  const handleStopLiveMeeting = async () => {
    const curState = recordingStateRef.current;
    if (curState === "stopping" || curState === "processing") return;

    recordingStateRef.current = "stopping";
    setRecordingState("stopping");
    setLiveAlert(null);
    setInterimTranscript(null);
    manualPausedRoomRef.current = false;

    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const activeRoomId = sessionIdRef.current;
    const activeSocket = socketRef.current;
    const isSocketOpen = Boolean(activeSocket && activeSocket.isOpen());

    clearPendingTabCapture(true);
    setPendingTabStep(null);

    const activePipeline = pipelineRef.current;
    pipelineRef.current = null;
    const recordedAudio: RecordedAudioResult | null = activePipeline
      ? await Promise.race([
          activePipeline.stop().catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
        ])
      : null;

    sessionIdRef.current = "";
    if (httpIntelTimerRef.current) {
      clearTimeout(httpIntelTimerRef.current);
      httpIntelTimerRef.current = null;
    }
    setLiveIntelligenceLoading(false);
    stopAllActiveCaptureStreams();
    setHasActiveAudio(false);
    setCaptureSources(createEmptySourcesSnapshot(captureSourceRef.current));
    setSpectrumBins(EMPTY_SPECTRUM_BINS);
    setLiveRmsLevel(0);
    setInterruptionReason("");
    setStreamEndedReason("");

    recordingStateRef.current = "processing";
    setRecordingState("processing");
    const finalDuration = formatTime(recordingSeconds);
    const activeSource = captureSourceRef.current;
    const activeTitle = meetingTitleRef.current.trim() || "Untitled Meeting";
    const capturedIntelligence = liveIntelligenceRef.current;
    const capturedAliases = { ...speakerAliasesRef.current };

    const createdMs = Date.now();
    const meetingId = "meeting-" + createdMs;
    const initialSpeakers = deriveParticipantsFromTranscript(
      transcriptRef.current,
      speakersRef.current
    );

    // Clear active room recovery snapshot immediately so reload or autosave cannot revive it
    clearSavedActiveRoom(activeRoomId || undefined);
    setPendingRoomId(null);

    // Save initial processing record immediately so transcript survives reloads/failures
    let draftRecord: MeetingRecord = {
      id: meetingId,
      title: activeTitle,
      date: new Date().toLocaleString(),
      duration: finalDuration,
      participants: initialSpeakers,
      transcript: [...transcriptRef.current],
      summary: autoSummarize
        ? "Generating AI meeting summary, decisions, and action items..."
        : "Auto-summarization disabled. Transcript saved.",
      keyTopics: capturedIntelligence.topics,
      keyPoints: capturedIntelligence.keyPoints,
      decisions: capturedIntelligence.decisions,
      unresolvedQuestions: capturedIntelligence.unresolvedQuestions,
      uncertainties: [],
      actionItems: capturedIntelligence.emergingActionItems.map((item, idx) => ({
        id: `act-${idx}-${createdMs}`,
        task: item.task,
        assignee: item.assignee || "Unassigned (not specified)",
        role: item.role || "Not specified",
        assignedBy: item.assignedBy || currentUser?.username || currentUser?.email || "Meeting Host",
        assignedAt: new Date(createdMs).toISOString(),
        deadline: item.deadline || "Not specified",
        ...(item.deadlineAt ? { deadlineAt: item.deadlineAt } : {}),
        completed: false,
        uncertain: Boolean(item.uncertain),
      })),
      sentiment: "Informational",
      captureSource: activeSource,
      status: "processing",
      speakerMappings:
        Object.keys(capturedAliases).length > 0 ? capturedAliases : undefined,
      shareEnabled: false,
      createdAtMs: createdMs,
    };

    upsertLocalPendingMeeting(draftRecord);
    setIsSummarizing(autoSummarize);
    setReviewTranscriptView("chronological");
    setReviewSpeakerFilter("All");
    setReviewOnlyHighlighted(false);
    setQaAnswer("");
    setRecordingAudioUrl("");
    setRecordingAudioError("");
    setSelectedMeeting(draftRecord);
    setMeetings((prev) => [
      draftRecord,
      ...prev.filter((m) => m.id !== meetingId && m.id !== activeRoomId),
    ]);
    navigateToView("review", { meetingId, replace: true });
    syncMeetingsToServer([draftRecord]);

    // Upload recorded audio concurrently in background without racing a premature Firestore draft write
    let uploadedAudioMeta: Partial<MeetingRecord> | null = null;
    const audioUploadPromise =
      currentUser &&
      recordedAudio &&
      recordedAudio.blob &&
      recordedAudio.blob.size > 0
        ? uploadMeetingRecordingToStorage(
            currentUser.uid,
            meetingId,
            recordedAudio.blob,
            recordedAudio.mimeType,
            { skipFirestoreUpdate: true }
          )
            .then((meta) => {
              if (meta) {
                uploadedAudioMeta = meta;
                setSelectedMeeting((prev) =>
                  prev && prev.id === meetingId ? { ...prev, ...meta } : prev
                );
                setMeetings((prev) =>
                  prev.map((m) => (m.id === meetingId ? { ...m, ...meta } : m))
                );
              }
              return meta;
            })
            .catch(() => null)
        : Promise.resolve(null);

    let finalTranscript = [...transcriptRef.current];
    let finalSpeakers = [...speakersRef.current];
    let finalReport: MeetingSummaryReport | null = null;
    let reportError = "";
    let wsReturnedReport = false;

    try {
      if (isSocketOpen && activeSocket && activeRoomId) {
        const wsResult = await new Promise<
          Extract<ServerWsMessage, { type: "session:finalized" }> | null
        >((resolve) => {
          const timeout = setTimeout(() => {
            finalizeResolverRef.current = null;
            resolve(null);
          }, 16000);

          finalizeResolverRef.current = (msg) => {
            clearTimeout(timeout);
            resolve(msg);
          };

          activeSocket.send({
            type: "session:stop",
            sessionId: activeRoomId,
            autoSummarize,
          });
        });

        if (wsResult) {
          wsReturnedReport = true;
          finalTranscript = wsResult.transcript;
          finalSpeakers = wsResult.speakers;
          finalReport = wsResult.report;
          if (wsResult.reportError) {
            reportError = wsResult.reportError;
          }
        }
      }

      activeSocket?.close();
      if (socketRef.current === activeSocket) {
        socketRef.current = null;
      }
      setWsState("idle");
      setInFlightChunks(0);

      const hasSpoken = finalTranscript.some((t) => !t.isSystemNote && t.text.trim());
      const isMissingKeyErr = /GEMINI_API_KEY|API key is not configured/i.test(reportError);

      // Only invoke HTTP summarize if WS didn't return a report (avoid slow duplicate AI call)
      if (!wsReturnedReport && autoSummarize && hasSpoken && !isMissingKeyErr) {
        try {
          reportError = "";
          const authHeaders = await getFirebaseAuthHeaders();
          finalReport = await postGeminiApi<MeetingSummaryReport>(
            "/api/gemini/summarize",
            { "Content-Type": "application/json", ...authHeaders },
            {
              title: activeTitle,
              transcript: finalTranscript,
              participants: finalSpeakers,
              meetingEndedAtIso: new Date().toISOString(),
              timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            },
            "AI summary generation failed."
          );
        } catch (err: any) {
          reportError = err?.message || "Network error reaching AI summary service.";
          finalReport = {
            summary: `AI summary generation failed: ${reportError}`,
            keyTopics: capturedIntelligence.topics,
            keyPoints: capturedIntelligence.keyPoints,
            decisions: capturedIntelligence.decisions,
            unresolvedQuestions: capturedIntelligence.unresolvedQuestions,
            actionItems: capturedIntelligence.emergingActionItems,
            uncertainties: [reportError],
            sentiment: "Informational",
          };
        }
      }

      if (!finalReport) {
        finalReport = {
          summary: hasSpoken
            ? "Session captured. Auto-summarization was disabled."
            : "No spoken audio was detected during this recording session.",
          keyTopics: capturedIntelligence.topics,
          keyPoints: capturedIntelligence.keyPoints,
          decisions: capturedIntelligence.decisions,
          unresolvedQuestions: capturedIntelligence.unresolvedQuestions,
          actionItems: capturedIntelligence.emergingActionItems,
          uncertainties: hasSpoken
            ? []
            : ["No spoken audio captured; decisions and action items could not be extracted."],
          sentiment: "Informational",
        };
      }

      const derivedSpeakers = deriveParticipantsFromTranscript(
        finalTranscript,
        finalSpeakers
      );
      const finalStatus: MeetingRecord["status"] = reportError
        ? "failed"
        : streamEndedReason
        ? "partial"
        : "completed";

      const finalizedRecord = buildReportMeetingFields(
        {
          ...draftRecord,
          ...(uploadedAudioMeta || {}),
          participants: derivedSpeakers,
          transcript: finalTranscript,
        },
        finalReport,
        finalStatus,
        reportError || undefined
      );

      recordingStateRef.current = "completed";
      setRecordingState("completed");
      setIsSummarizing(false);
      setSelectedMeeting((prev) =>
        prev && prev.id === meetingId ? finalizedRecord : prev
      );
      setMeetings((prev) => [
        finalizedRecord,
        ...prev.filter((m) => m.id !== meetingId && m.id !== activeRoomId),
      ]);
      if (finalizedRecord.actionItems.length > 0) {
        dispatchDualRemindersForItems(
          finalizedRecord.actionItems,
          finalizedRecord.id,
          finalizedRecord.title,
          "assigned"
        );
      }
      syncMeetingsToServer([finalizedRecord]);

      if (finalStatus === "failed") {
        upsertLocalPendingMeeting(finalizedRecord);
      } else {
        removeLocalPendingMeeting(meetingId);
      }

      if (activeRoomId && activeRoomId !== meetingId) {
        removeLocalPendingMeeting(activeRoomId);
        finalizeRoomServerApi(activeRoomId, finalizedRecord).catch(() => {});
      }

      if (currentUser && db) {
        const currentAudioMeta = uploadedAudioMeta as Partial<MeetingRecord> | null;
        const latestRecord: MeetingRecord = currentAudioMeta
          ? { ...finalizedRecord, ...currentAudioMeta }
          : finalizedRecord;
        void (async () => {
          try {
            await saveMeetingToFirestore(currentUser.uid, latestRecord);
            const lateMeta = currentAudioMeta ? null : await audioUploadPromise;
            if (lateMeta) {
              await attachRecordingMetadataInFirestore(
                currentUser.uid,
                meetingId,
                lateMeta
              );
            }
            if (activeRoomId && activeRoomId !== meetingId) {
              await deleteMeetingFromFirestore(currentUser.uid, { id: activeRoomId }).catch(
                () => {}
              );
            }
            const analytics = getFirebaseAnalytics();
            if (analytics) {
              logEvent(analytics, "meeting_saved", { duration_seconds: recordingSeconds });
            }
          } catch {
            setSyncNotice(
              "Meeting saved locally. Cloud sync requires Firestore write permissions."
            );
          }
        })();
      }
    } finally {
      finalizeResolverRef.current = null;
      activeSocket?.close();
      if (socketRef.current === activeSocket) {
        socketRef.current = null;
      }
      sessionIdRef.current = "";
      stopAllActiveCaptureStreams();
      setHasActiveAudio(false);
      setWsState("idle");
      setInFlightChunks(0);
      setIsSummarizing(false);
      recordingStateRef.current = "idle";
      setRecordingState("idle");
    }
  };

  const toggleActionItem = async (meetingId: string, actionId: string) => {
    const target =
      meetings.find((m) => m.id === meetingId) ||
      (selectedMeeting?.id === meetingId ? selectedMeeting : null);
    if (!target) return;

    const nowIso = new Date().toISOString();
    const updatedItems = target.actionItems.map((item) => {
      if (item.id !== actionId) return item;
      const nextCompleted = !item.completed;
      const nextItem = {
        ...item,
        completed: nextCompleted,
      };
      if (nextCompleted) {
        nextItem.completedAt = nowIso;
      } else {
        delete nextItem.completedAt;
      }
      return nextItem;
    });
    const updatedMeeting = { ...target, actionItems: updatedItems };

    if (selectedMeeting?.id === meetingId) {
      setSelectedMeeting(updatedMeeting);
    }
    setMeetings((prev) => prev.map((m) => (m.id === meetingId ? updatedMeeting : m)));
    syncMeetingsToServer([updatedMeeting]);

    if (currentUser && db) {
      try {
        await updateMeetingActionItemsInFirestore(
          currentUser.uid,
          meetingId,
          updatedItems,
          updatedMeeting
        );
      } catch {
        // Handled gracefully
      }
    }
  };

  const exportMarkdown = (meeting: MeetingRecord) => {
    const spoken = meeting.transcript.filter((t) => !t.isSystemNote);
    const bySpeaker = new Map<string, TranscriptItem[]>();
    for (const item of spoken) {
      const arr = bySpeaker.get(item.speaker) || [];
      arr.push(item);
      bySpeaker.set(item.speaker, arr);
    }

    const formatMdUtterance = (e: TranscriptItem) => {
      const orig = (e.originalText || e.text || "").trim();
      const eng = (e.englishText || "").trim();
      const hasTranslation = Boolean(eng && orig && eng.toLowerCase() !== orig.toLowerCase());
      const langTag = e.detectedLanguage ? ` [${e.detectedLanguage}]` : "";
      return hasTranslation
        ? `${langTag ? `${langTag.trim()} ` : ""}${orig} (EN: ${eng})`
        : `${langTag ? `${langTag.trim()} ` : ""}${orig}`;
    };

    const speakerSections = Array.from(bySpeaker.entries())
      .map(
        ([spk, entries]) =>
          `### ${spk} (${entries.length} turns)\n${entries
            .map(
              (e) =>
                `- [${e.timestamp}]${e.highlighted ? " [HIGHLIGHTED]" : ""} ${formatMdUtterance(e)}`
            )
            .join("\n")}`
      )
      .join("\n\n");

    const sourceText =
      meeting.captureSource === "tab"
        ? "Browser Tab Audio"
        : meeting.captureSource === "microphone"
        ? "Microphone"
        : "Workspace Audio";

    const md = `# ${meeting.title}
**Date:** ${meeting.date} | **Duration:** ${meeting.duration} | **Source:** ${sourceText} | **Sentiment:** ${meeting.sentiment}
**Speakers:** ${meeting.participants.length > 0 ? meeting.participants.join(", ") : "None detected"}

## AI Summary
${meeting.summary}

${
  meeting.keyPoints && meeting.keyPoints.length > 0
    ? `## Key Discussion Points\n${meeting.keyPoints.map((p) => `- ${p}`).join("\n")}\n`
    : ""
}
## Key Topics
${meeting.keyTopics.length > 0 ? meeting.keyTopics.map((t) => `- ${t}`).join("\n") : "- None recorded"}

## Key Decisions
${meeting.decisions.length > 0 ? meeting.decisions.map((d) => `- ${d}`).join("\n") : "- No confirmed decisions recorded"}

${
  meeting.unresolvedQuestions && meeting.unresolvedQuestions.length > 0
    ? `## Open Questions & Unresolved Points\n${meeting.unresolvedQuestions.map((q) => `- ${q}`).join("\n")}\n`
    : ""
}
## Action Items & Deadlines
${
  meeting.actionItems.length > 0
    ? meeting.actionItems
        .map(
          (a) =>
            `- [${a.completed ? "x" : " "}] ${a.task} (@${a.assignee}${
              a.role && a.role !== "Not specified" ? ` · Role: ${a.role}` : ""
            }${a.assignedBy ? ` · Assigned by: ${a.assignedBy}` : ""}${
              a.assignedAt ? ` · Assigned: ${formatActionDateTime(a.assignedAt)}` : ""
            } · Deadline: ${a.deadlineAt ? formatActionDateTime(a.deadlineAt) : a.deadline}${
              a.uncertain ? " · Needs confirmation" : ""
            })`
        )
        .join("\n")
    : "- No action items identified"
}

${
  meeting.uncertainties && meeting.uncertainties.length > 0
    ? `## Uncertainties & Notes\n${meeting.uncertainties.map((u) => `- ${u}`).join("\n")}\n`
    : ""
}
## Speaker-Wise Conversation
${speakerSections || "No spoken contributions recorded."}

## Full Transcript
${
  meeting.transcript.length > 0
    ? meeting.transcript
        .map((t) => {
          const orig = (t.originalText || t.text || "").trim();
          const eng = (t.englishText || "").trim();
          const langTag = t.detectedLanguage ? ` [${t.detectedLanguage}]` : "";
          const hasTranslation = Boolean(
            eng && orig && eng.toLowerCase() !== orig.toLowerCase()
          );
          const body = hasTranslation ? `${orig}\n> **English:** ${eng}` : orig;
          return `[${t.timestamp}]${langTag}${t.highlighted ? " [HIGHLIGHTED]" : ""} **${t.speaker}:** ${body}`;
        })
        .join("\n\n")
    : "No transcript entries captured."
}
`;

    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${meeting.title.replace(/[^a-z0-9]/gi, "_").toLowerCase()}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExportStatus("md");
    setTimeout(() => setExportStatus(""), 2500);
  };

  const handleExportPdf = (meeting: MeetingRecord, mode?: "download" | "preview") => {
    const targetMode = mode || pdfExportMode;
    if (targetMode === "preview") {
      previewPdfMeetingData(meeting);
      setExportStatus("pdf-preview");
    } else {
      exportMeetingToPdf(meeting);
      setExportStatus("pdf");
    }
    setTimeout(() => setExportStatus(""), 2500);
  };

  const handleExportAllJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      accountEmail: currentUser?.email || "",
      totalMeetings: meetings.length,
      meetings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vinxa_live_export_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExportStatus("json");
    setTimeout(() => setExportStatus(""), 2500);
  };

  const handleEnableShare = async (meeting: MeetingRecord) => {
    setShareBusy(true);
    setShareError("");
    try {
      const res = await enableMeetingShareApi(meeting);
      const updated = res.meeting;
      if (currentUser && db) {
        const snapshotSource =
          selectedMeeting?.id === updated.id && selectedMeeting.transcript.length > updated.transcript.length
            ? { ...updated, transcript: selectedMeeting.transcript }
            : updated;
        if (res.usedFallback) {
          await updateMeetingShareInFirestore(
            currentUser.uid,
            updated.id,
            true,
            res.token,
            res.sharedAt,
            snapshotSource
          );
          await publishSharedMeetingSnapshot(
            currentUser.uid,
            res.token,
            res.sharedAt,
            snapshotSource
          );
        } else {
          await updateMeetingShareInFirestore(
            currentUser.uid,
            updated.id,
            true,
            res.token,
            res.sharedAt,
            snapshotSource
          ).catch(() => {});
          await publishSharedMeetingSnapshot(
            currentUser.uid,
            res.token,
            res.sharedAt,
            snapshotSource
          ).catch(() => {});
        }
      } else if (res.usedFallback) {
        throw new Error("Sign in with cloud sync enabled to publish a read-only share link.");
      }
      setSelectedMeeting((prev) => (prev?.id === updated.id ? updated : prev));
      setMeetings((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } catch (err: any) {
      setShareError(err?.message || "Could not create share link.");
    } finally {
      setShareBusy(false);
    }
  };

  const handleRevokeShare = async (meetingId: string) => {
    setShareBusy(true);
    setShareError("");
    const existingTarget =
      meetings.find((m) => m.id === meetingId) ||
      (selectedMeeting?.id === meetingId ? selectedMeeting : null);
    const prevToken = existingTarget?.shareToken;
    try {
      const res = await revokeMeetingShareApi(meetingId, existingTarget || undefined);
      const updated = res.meeting;
      if (currentUser && db) {
        if (res.usedFallback) {
          await updateMeetingShareInFirestore(
            currentUser.uid,
            updated.id,
            false,
            "",
            ""
          );
          if (prevToken) {
            await revokeSharedMeetingSnapshot(prevToken);
          }
        } else {
          await updateMeetingShareInFirestore(
            currentUser.uid,
            updated.id,
            false,
            "",
            ""
          ).catch(() => {});
          if (prevToken) {
            await revokeSharedMeetingSnapshot(prevToken).catch(() => {});
          }
        }
      }
      setSelectedMeeting((prev) => (prev?.id === updated.id ? updated : prev));
      setMeetings((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setShareLinkCopied(false);
    } catch (err: any) {
      setShareError(err?.message || "Could not revoke share link.");
    } finally {
      setShareBusy(false);
    }
  };

  const handleDeleteMeeting = async (id: string) => {
    const target =
      meetings.find((m) => m.id === id) ||
      (selectedMeeting?.id === id ? selectedMeeting : null) ||
      ({ id } as MeetingRecord);

    // 1. Mark deleted immediately so snapshots / search / caches cannot re-add it
    deletedIdsRef.current.add(id);

    // 2. If deleting an active or restored live room, tear down audio/socket/timer immediately
    if (sessionIdRef.current === id || pendingRoomId === id) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      await pipelineRef.current?.stop().catch(() => {});
      pipelineRef.current = null;
      clearPendingTabCapture(true);
      setPendingTabStep(null);
      stopAllActiveCaptureStreams();
      socketRef.current?.close();
      socketRef.current = null;
      sessionIdRef.current = "";
      manualPausedRoomRef.current = false;
      setPendingRoomId(null);
      setHasActiveAudio(false);
      setCaptureSources(createEmptySourcesSnapshot("microphone"));
      setSpectrumBins(EMPTY_SPECTRUM_BINS);
      setLiveRmsLevel(0);
      setInterimTranscript(null);
      setTranscript([]);
      transcriptRef.current = [];
      setSpeakers([]);
      speakersRef.current = [];
      setStreamEndedReason("");
      setStudioError("");
      setRecordingSeconds(0);
      setRecordingState("idle");
      recordingStateRef.current = "idle";
      if (currentView === "live") {
        navigateToView("history", { replace: true });
      }
    }

    // 3. Immediately purge browser storage caches & update all in-memory views (no page reload needed)
    clearSavedActiveRoom(id);
    removeLocalPendingMeeting(id);
    try {
      if (localStorage.getItem(REVIEW_MEETING_ID_KEY) === id) {
        localStorage.removeItem(REVIEW_MEETING_ID_KEY);
      }
      const savedRoute = sessionStorage.getItem(LAST_WORKSPACE_ROUTE_KEY) || "";
      if (
        savedRoute.includes(encodeURIComponent(id)) ||
        savedRoute.includes(id)
      ) {
        sessionStorage.setItem(LAST_WORKSPACE_ROUTE_KEY, "/meetings");
      }
    } catch {}

    setMeetings((prev) => prev.filter((m) => m.id !== id));
    setHistoryPages((prev) => prev.filter((m) => m.id !== id));
    setDedicatedSearchResults((prev) => prev.filter((r) => r.meeting.id !== id));
    setConfirmDeleteId(null);

    if (selectedMeeting?.id === id || pendingReviewId === id) {
      setSelectedMeeting(null);
      setPendingReviewId(null);
      setRecordingAudioUrl("");
      if (currentView === "review") {
        navigateToView("history", { replace: true });
      }
    }

    // 4. Persist deletion to cloud Firestore + backend store
    if (currentUser) {
      if (db) {
        await deleteMeetingFromFirestore(currentUser.uid, target).catch(() => {
          setSyncNotice("Unable to delete from cloud storage.");
        });
      }
      await deleteMeetingServerApi(id).catch(() => {});

      // 5. Auto in-app data re-sync so paginated archive & search reflect cleanly right away
      if (currentView === "history" && db) {
        fetchMeetingsPageFromFirestore(currentUser.uid, null, 10)
          .then((res) => {
            setHistoryPages(res.meetings.filter((m) => !deletedIdsRef.current.has(m.id)));
            setHistoryCursor(res.lastDoc);
            setHistoryHasMore(res.hasMore);
          })
          .catch(() => {});
      }
      if (currentView === "search") {
        const remaining = meetings.filter((m) => !deletedIdsRef.current.has(m.id));
        searchMeetingsApi(dedicatedSearchQuery, dedicatedSearchSentiment, remaining)
          .then((res) => {
            setDedicatedSearchResults(
              res.filter((r) => !deletedIdsRef.current.has(r.meeting.id))
            );
          })
          .catch(() => {});
      }
    }
  };

  const handleDeleteAllMeetings = async () => {
    if (!currentUser) return;
    setDeletingAllBusy(true);
    try {
      meetings.forEach((m) => deletedIdsRef.current.add(m.id));
      if (sessionIdRef.current) {
        deletedIdsRef.current.add(sessionIdRef.current);
        await pipelineRef.current?.stop().catch(() => {});
        pipelineRef.current = null;
        socketRef.current?.close();
        socketRef.current = null;
        clearSavedActiveRoom(sessionIdRef.current);
        sessionIdRef.current = "";
        setPendingRoomId(null);
        setRecordingState("idle");
        recordingStateRef.current = "idle";
      }
      if (db) {
        await Promise.all(
          meetings.map((m) => deleteMeetingFromFirestore(currentUser.uid, m).catch(() => {}))
        );
      }
      await deleteAllMeetingsServerApi().catch(() => {});
      localStorage.removeItem(PENDING_MEETINGS_KEY);
      localStorage.removeItem(REVIEW_MEETING_ID_KEY);
      setMeetings([]);
      setHistoryPages([]);
      setDedicatedSearchResults([]);
      setHistoryCursor(null);
      setHistoryHasMore(false);
      setSelectedMeeting(null);
      setPendingReviewId(null);
      setRecordingAudioUrl("");
      setConfirmDeleteAll(false);
      setSettingsSuccess(
        "All saved meetings, audio recordings, transcripts, and share links have been permanently deleted."
      );
    } finally {
      setDeletingAllBusy(false);
    }
  };

  const handleAskMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qaQuestion.trim() || !selectedMeeting) return;

    setQaLoading(true);
    setQaAnswer("");
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const data = await postGeminiApi<{ answer?: string }>(
        "/api/gemini/qa",
        { "Content-Type": "application/json", ...authHeaders },
        {
          question: qaQuestion,
          transcript: selectedMeeting.transcript,
          summary: selectedMeeting.summary,
        },
        "Unable to answer question right now."
      );
      setQaAnswer(data.answer || "No response received.");
    } catch (err: any) {
      setQaAnswer(err?.message || "Unable to reach meeting search service.");
    } finally {
      setQaLoading(false);
    }
  };

  const handleToggleSettingsMicTest = async () => {
    if (micTestActive && stopMicTestRef.current) {
      await stopMicTestRef.current();
      stopMicTestRef.current = null;
      setMicTestActive(false);
      return;
    }
    const unlockedCtx = unlockAudioContextSync();
    setMicTestError("");
    try {
      const stopFn = await startMicrophoneInputTest({
        deviceId: defaultMicDeviceId || undefined,
        audioContext: unlockedCtx,
        onLevel: setMicTestRms,
        onSpectrum: setMicTestBins,
      });
      stopMicTestRef.current = stopFn;
      setMicTestActive(true);
      setSettingsMicPerm("granted");
      const devices = await listAudioInputDevices();
      setSettingsMicDevices(devices);
    } catch (err: any) {
      if (unlockedCtx && unlockedCtx.state !== "closed") {
        unlockedCtx.close().catch(() => {});
      }
      setMicTestError(err?.message || "Unable to open microphone.");
      setMicTestActive(false);
    }
  };

  const filteredMeetings = meetings.filter((m) => {
    const q = archiveSearchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      m.title.toLowerCase().includes(q) ||
      m.summary.toLowerCase().includes(q) ||
      m.participants.some((p) => p.toLowerCase().includes(q)) ||
      m.transcript.some(
        (t) =>
          (t.originalText || t.text || "").toLowerCase().includes(q) ||
          (t.englishText || "").toLowerCase().includes(q) ||
          (t.detectedLanguage || "").toLowerCase().includes(q)
      );
    const matchesSentiment =
      filterSentiment === "All" || m.sentiment === filterSentiment;
    return matchesSearch && matchesSentiment;
  });

  const sharedMeetings = meetings.filter((m) => m.shareEnabled && m.shareToken);
  const totalDurationSeconds = meetings.reduce(
    (sum, m) => sum + parseDurationSeconds(m.duration),
    0
  );

  const allActionItems = meetings.flatMap((m) =>
    m.actionItems.map((act) => ({
      ...act,
      meetingId: m.id,
      meetingTitle: m.title,
    }))
  );
  const completedTasksCount = allActionItems.filter((a) => a.completed).length;
  const openTasksCount = allActionItems.length - completedTasksCount;
  const filteredActionItems = allActionItems.filter((item) => {
    if (taskFilter === "open") return !item.completed;
    if (taskFilter === "completed") return item.completed;
    return true;
  });

  const isLiveSessionRunning =
    recordingState !== "idle" && recordingState !== "completed";

  // PUBLIC READ-ONLY SHARED MEETING PAGE
  if (sharedRouteToken) {
    return (
      <SharedMeetingView
        token={sharedRouteToken}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode(!darkMode)}
        onGoHome={() => {
          window.history.pushState({}, "", "/");
          setSharedRouteToken(null);
        }}
      />
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 flex items-center justify-center p-4">
        <div className="flex flex-col items-center space-y-3">
          <BrandMark className="w-10 h-10" />
          <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
            Loading workspace...
          </p>
        </div>
      </div>
    );
  }

  // LANDING PAGE & AUTH PORTAL
  if (!currentUser) {
    const isPwaStandalone =
      (typeof window !== "undefined" && window.matchMedia("(display-mode: standalone)").matches) ||
      (typeof navigator !== "undefined" && (navigator as any).standalone === true);

    if (!showAuthPortal && !isPwaStandalone) {
      return (
        <LandingPage
          onOpenAuth={(mode) => {
            setAuthMode(mode);
            setAuthError("");
            setShowAuthPortal(true);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode(!darkMode)}
        />
      );
    }

    return (
      <div className="min-h-screen bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 flex flex-col items-center justify-center p-4 selection:bg-indigo-500 selection:text-white">
        {!isPwaStandalone && (
          <div className="max-w-md w-full mb-3">
            <button
              type="button"
              onClick={() => {
                setAuthError("");
                setShowAuthPortal(false);
                try {
                  if (typeof window !== "undefined" && parseWorkspaceLocation(false).isWorkspaceRoute) {
                    window.history.replaceState({}, "", "/");
                  }
                } catch {}
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to overview</span>
            </button>
          </div>
        )}
        <div className="max-w-md w-full bg-white dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800/90 rounded-xl p-7 space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <BrandMark className="w-8 h-8 shrink-0" />
              <div>
                <h1 className="text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                  Vinxa Live
                </h1>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Live Meeting &amp; Notes Workspace
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDarkMode(!darkMode)}
              className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
              aria-label="Toggle theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>

          <div className="grid grid-cols-2 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => {
                setAuthMode("login");
                setAuthError("");
                setResetSuccess("");
              }}
              className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                authMode === "login" || authMode === "reset"
                  ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode("signup");
                setAuthError("");
                setResetSuccess("");
              }}
              className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                authMode === "signup"
                  ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              }`}
            >
              Create Account
            </button>
          </div>

          {!isFirebaseConfigured && (
            <div className="p-3 bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-300 rounded-lg text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {firebaseInitError ||
                  "Firebase configuration environment variables (VITE_FIREBASE_*) are missing."}
              </span>
            </div>
          )}

          {authError && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-300 rounded-lg text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          {resetSuccess && (
            <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 rounded-lg text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{resetSuccess}</span>
            </div>
          )}

          {authMode === "login" ? (
            <form onSubmit={handleLogin} className="space-y-3.5">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                  <input
                    type="email"
                    placeholder="name@company.com"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setResetEmail(loginEmail);
                      setAuthMode("reset");
                      setAuthError("");
                      setResetSuccess("");
                    }}
                    className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                  <input
                    type={showLoginPassword ? "text" : "password"}
                    placeholder="Enter password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    className="w-full pl-9 pr-10 py-2 bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword(!showLoginPassword)}
                    className="absolute right-3 top-2.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                    title={showLoginPassword ? "Hide password" : "Show password"}
                  >
                    {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={authBusy || !isFirebaseConfigured}
                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-medium rounded-lg text-sm transition-colors"
              >
                {authBusy ? "Signing in..." : "Sign In"}
              </button>
            </form>
          ) : authMode === "reset" ? (
            <form onSubmit={handlePasswordReset} className="space-y-3.5">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Reset Password
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Enter your account email to receive a password reset link.
                </p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                  <input
                    type="email"
                    placeholder="name@company.com"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("login");
                    setAuthError("");
                    setResetSuccess("");
                  }}
                  className="px-3.5 py-2.5 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 font-medium rounded-lg text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                >
                  Back to Sign In
                </button>
                <button
                  type="submit"
                  disabled={authBusy || !isFirebaseConfigured}
                  className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-medium rounded-lg text-sm transition-colors"
                >
                  {authBusy ? "Sending reset link..." : "Send Reset Email"}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSignup} className="space-y-3.5">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Full Name
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                  <input
                    type="text"
                    placeholder="Alex Morgan"
                    value={signupUsername}
                    onChange={(e) => setSignupUsername(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                  <input
                    type="email"
                    placeholder="name@company.com"
                    value={signupEmail}
                    onChange={(e) => setSignupEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Password (min 6 characters)
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                  <input
                    type={showSignupPassword ? "text" : "password"}
                    placeholder="Create password"
                    value={signupPassword}
                    onChange={(e) => setSignupPassword(e.target.value)}
                    className="w-full pl-9 pr-10 py-2 bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignupPassword(!showSignupPassword)}
                    className="absolute right-3 top-2.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                    title={showSignupPassword ? "Hide password" : "Show password"}
                  >
                    {showSignupPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                  <input
                    type={showSignupConfirm ? "text" : "password"}
                    placeholder="Confirm password"
                    value={signupConfirm}
                    onChange={(e) => setSignupConfirm(e.target.value)}
                    className="w-full pl-9 pr-10 py-2 bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignupConfirm(!showSignupConfirm)}
                    className="absolute right-3 top-2.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                    title={showSignupConfirm ? "Hide password" : "Show password"}
                  >
                    {showSignupConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={authBusy || !isFirebaseConfigured}
                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-medium rounded-lg text-sm transition-colors"
              >
                {authBusy ? "Creating account..." : "Create Account"}
              </button>
            </form>
          )}

          <div className="relative flex items-center">
            <div className="flex-grow border-t border-zinc-200 dark:border-zinc-800" />
            <span className="shrink mx-3 text-[11px] text-zinc-400">or</span>
            <div className="flex-grow border-t border-zinc-200 dark:border-zinc-800" />
          </div>

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={authBusy || !isFirebaseConfigured}
            className="w-full py-2.5 bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 disabled:opacity-60 text-zinc-800 dark:text-zinc-200 font-medium rounded-lg text-sm border border-zinc-200 dark:border-zinc-800 transition-colors flex items-center justify-center gap-2"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.13 0-5.78-2.11-6.73-4.96H1.18v3.15C3.16 21.32 7.23 24 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.27 14.24c-.24-.72-.37-1.49-.37-2.24s.13-1.52.37-2.24V6.6H1.18C.43 8.12 0 9.81 0 12s.43 3.88 1.18 5.4l4.09-3.16z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.23 0 3.16 2.68 1.18 6.6l4.09 3.16c.95-2.85 3.6-4.96 6.73-4.96z"
              />
            </svg>
            <span>Continue with Google</span>
          </button>

          {!isPwaStandalone && (
            <p className="text-[11px] text-center text-zinc-500 dark:text-zinc-500 pt-2 border-t border-zinc-200 dark:border-zinc-800/80">
              Private workspace with cloud meeting persistence
            </p>
          )}
        </div>
      </div>
    );
  }

  void adminSyncTick;
  const adminAuth = currentUser
    ? checkUserIsAdmin(currentUser.email, ownSubAdminRecord)
    : { isAdmin: false, isSuperAdmin: false, isSubAdmin: false, permissions: [] };
  const canAccessAdminPortal = adminAuth.isAdmin;

  const navItems: Array<{
    id: WorkspaceView | "ask_meetings";
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    onClick?: () => void;
  }> = [
    { id: "dashboard", label: "Overview", icon: LayoutGrid },
    { id: "history", label: "Meetings", icon: History, badge: meetings.length },
    { id: "search", label: "Search", icon: Search },
    { id: "tasks", label: "Action Items", icon: ListChecks, badge: openTasksCount },
    { id: "shared", label: "Shared Notes", icon: Share2, badge: sharedMeetings.length },
    {
      id: "ask_meetings",
      label: "Vinxa AI",
      icon: MessageSquare,
      onClick: () => setShowAskMeetingsDrawer(true),
    },
    { id: "settings", label: "Settings", icon: Settings },
    ...(canAccessAdminPortal
      ? [{ id: "admin" as WorkspaceView, label: "Admin Portal", icon: Shield }]
      : []),
  ];

  const activeBreadcrumbLabel = (() => {
    switch (currentView) {
      case "dashboard":
        return "Overview";
      case "history":
        return "Meetings";
      case "search":
        return "Search";
      case "tasks":
        return "Action Items";
      case "shared":
        return "Shared Notes";
      case "settings":
        return "Settings & Privacy";
      case "admin":
        return "Admin Portal";
      case "live":
        return meetingTitle;
      case "review":
        return selectedMeeting?.title || "Meeting Review";
    }
  })();

  // Standalone Dedicated Admin Portal View
  if (currentView === "admin" && currentUser) {
    if (!canAccessAdminPortal && !adminBootstrapDone) {
      return (
        <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 flex items-center justify-center p-6">
          <div className="flex flex-col items-center space-y-3">
            <Shield className="w-8 h-8 text-indigo-500 animate-pulse" />
            <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
              Verifying administrative access...
            </p>
          </div>
        </div>
      );
    }
    if (!canAccessAdminPortal) {
      return (
        <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 flex items-center justify-center p-6 selection:bg-indigo-500 selection:text-white">
          <div className="max-w-md w-full p-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-center space-y-4 shadow-xl">
            <div className="w-12 h-12 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500 flex items-center justify-center mx-auto">
              <Shield className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold">Administrative Access Denied</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              The signed-in account ({currentUser.email}) is not authorized as a Super Administrator or Sub-Admin on Vinxa Live.
            </p>
            <button
              onClick={() => navigateToView("dashboard")}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium shadow-xs"
            >
              Return to Workspace
            </button>
          </div>
        </div>
      );
    }

    return (
      <AdminPanel
        currentUserEmail={currentUser.email}
        currentUserName={currentUser.username}
        subAdminRecord={ownSubAdminRecord}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode(!darkMode)}
        onBackToApp={() => navigateToView("dashboard")}
      />
    );
  }

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 flex selection:bg-indigo-500 selection:text-white">
      {/* Desktop Sidebar — pinned to viewport height so brand header and bottom controls never scroll away */}
      <aside className="hidden lg:flex lg:sticky lg:top-0 lg:h-screen w-60 shrink-0 flex-col border-r border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#0D0D10] no-print">
        <div className="h-14 shrink-0 px-4 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center">
          <button
            type="button"
            onClick={() => navigateToView("dashboard")}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <BrandMark className="w-7 h-7 shrink-0" />
            <span className="font-semibold text-sm tracking-tight text-zinc-900 dark:text-zinc-100">
              Vinxa Live
            </span>
          </button>
        </div>

        <nav className="p-3 flex-1 overflow-y-auto space-y-1" aria-label="Workspace navigation">
          {navItems.map((item) => {
            const IconComp = item.icon;
            const active = item.id === "ask_meetings" ? showAskMeetingsDrawer : currentView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.onClick) {
                    item.onClick();
                  } else {
                    navigateToView(item.id as WorkspaceView);
                  }
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? item.id === "ask_meetings"
                      ? "bg-indigo-600/10 text-indigo-600 dark:text-indigo-400"
                      : "bg-zinc-100 dark:bg-zinc-800/90 text-zinc-900 dark:text-zinc-100"
                    : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/70 dark:hover:bg-zinc-900 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <IconComp className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {typeof item.badge === "number" && (
                  <span className="font-mono tabular-nums text-[11px] text-zinc-400">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}

          {isLiveSessionRunning && (
            <button
              type="button"
              onClick={() =>
                navigateToView("live", {
                  roomId: sessionIdRef.current || pendingRoomId || undefined,
                })
              }
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                currentView === "live"
                  ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20"
                  : "text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
              }`}
            >
              <span className="flex items-center gap-2">
                <Mic className="w-4 h-4 shrink-0" />
                <span>Live Room</span>
              </span>
              <span className="font-mono tabular-nums text-[11px]">
                {formatTime(recordingSeconds)}
              </span>
            </button>
          )}
        </nav>

        <div className="p-3 shrink-0 border-t border-zinc-200 dark:border-zinc-800/80 space-y-2">
          {userQuotaState && (
            <button
              type="button"
              onClick={() => setShowAskMeetingsDrawer(true)}
              className="w-full text-left px-2.5 py-2 rounded-lg border border-zinc-200/80 dark:border-zinc-800/80 bg-zinc-50/70 dark:bg-zinc-900/50 hover:bg-zinc-100 dark:hover:bg-zinc-800/60 transition-colors space-y-1"
              title="Open Vinxa AI & view remaining daily quota"
            >
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-medium text-zinc-600 dark:text-zinc-300">Daily AI Quota</span>
                <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                  {Math.max(0, userQuotaState.limit - userQuotaState.used)} / {userQuotaState.limit}
                </span>
              </div>
              <div className="w-full h-1 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    userQuotaState.used >= userQuotaState.limit
                      ? "bg-rose-500"
                      : "bg-indigo-600 dark:bg-indigo-500"
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      (userQuotaState.used / Math.max(1, userQuotaState.limit)) * 100
                    )}%`,
                  }}
                />
              </div>
            </button>
          )}

          <div className="px-2 py-1.5">
            <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
              {currentUser.username}
            </p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
              {currentUser.email}
            </p>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => navigateToView("settings")}
              className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Settings</span>
            </button>
            <button
              type="button"
              onClick={() => setDarkMode(!darkMode)}
              className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
              aria-label="Toggle color theme"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-rose-500 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
              aria-label="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Navigation Bar */}
        <header className="h-14 border-b border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#0D0D10] sticky top-0 z-30 px-4 sm:px-6 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigateToView("dashboard")}
              className="lg:hidden flex items-center gap-2 shrink-0 whitespace-nowrap"
            >
              <BrandMark className="w-7 h-7 shrink-0" />
              <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                Vinxa Live
              </span>
            </button>

            <div className="hidden lg:flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
              <button
                type="button"
                onClick={() => navigateToView("dashboard")}
                className="hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              >
                Workspace
              </button>
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                {activeBreadcrumbLabel}
              </span>
            </div>

            <nav className="hidden md:flex lg:hidden items-center gap-1.5 text-xs font-medium">
              {navItems.slice(0, 5).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                  if (item.onClick) item.onClick();
                  else navigateToView(item.id as WorkspaceView);
                }}
                  className={`px-2.5 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    currentView === item.id
                      ? "text-zinc-900 dark:text-zinc-100 bg-zinc-100 dark:bg-zinc-800/80"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                  }`}
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowAskMeetingsDrawer(true)}
                className="px-2.5 py-1.5 rounded-md text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Vinxa AI</span>
              </button>
              {canAccessAdminPortal && (
                <button
                  type="button"
                  onClick={() => navigateToView("admin")}
                  className={`px-2.5 py-1.5 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    currentView === "admin"
                      ? "text-indigo-600 dark:text-indigo-400 bg-indigo-500/10"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <Shield className="w-3.5 h-3.5" />
                  <span>Admin Portal</span>
                </button>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigateToView("settings")}
              className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors whitespace-nowrap"
            >
              <span className="w-5 h-5 rounded-md bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-[11px] font-semibold">
                {currentUser.username.charAt(0).toUpperCase()}
              </span>
              <span className="max-w-[120px] truncate">{currentUser.username}</span>
            </button>

            <button
              type="button"
              onClick={() => navigateToView("settings")}
              className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors lg:hidden"
              aria-label="Open Settings"
            >
              <Settings className="w-4 h-4" />
            </button>

            {isLiveSessionRunning ? (
              <button
                type="button"
                onClick={() =>
                  navigateToView("live", {
                    roomId: sessionIdRef.current || pendingRoomId || undefined,
                  })
                }
                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <span>Live Room</span>
                <span className="font-mono tabular-nums">{formatTime(recordingSeconds)}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openStartMeetingPopup()}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <VideoIcon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Start New Meeting</span>
                <span className="sm:hidden">New</span>
              </button>
            )}
          </div>
        </header>

        {/* Mobile Bottom Navigation Bar (PWA Native App Feel with All Sections including Ask AI) */}
        <nav
          className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0D0D10]/95 backdrop-blur-md border-t border-zinc-200 dark:border-zinc-800/80 px-2 py-1.5 flex items-center justify-around lg:hidden no-print shadow-lg"
          aria-label="Mobile Bottom Navigation"
        >
          {[
            { id: "dashboard" as WorkspaceView, label: "Overview", icon: LayoutGrid, onClick: () => navigateToView("dashboard") },
            { id: "history" as WorkspaceView, label: "Meetings", icon: History, onClick: () => navigateToView("history") },
            { id: "search" as WorkspaceView, label: "Search", icon: Search, onClick: () => navigateToView("search") },
            { id: "tasks" as WorkspaceView, label: "Tasks", icon: ListChecks, onClick: () => navigateToView("tasks") },
            { id: "ask", label: "Vinxa AI", icon: MessageSquare, onClick: () => setShowAskMeetingsDrawer(true) },
            { id: "settings" as WorkspaceView, label: "Settings", icon: Settings, onClick: () => navigateToView("settings") },
            ...(canAccessAdminPortal
              ? [{ id: "admin" as WorkspaceView, label: "Admin", icon: Shield, onClick: () => navigateToView("admin") }]
              : []),
          ].map((tab) => {
            const IconComp = tab.icon;
            const active = 'id' in tab && tab.id && currentView === tab.id;
            return (
              <button
                key={tab.label}
                type="button"
                onClick={tab.onClick}
                className={`flex flex-col items-center justify-center py-1 px-1.5 rounded-xl transition-colors min-w-[50px] ${
                  active
                    ? "text-indigo-600 dark:text-indigo-400 font-semibold"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 font-medium"
                }`}
              >
                <IconComp className="w-5 h-5 mb-0.5" />
                <span className="text-[10px] tracking-tight">{tab.label}</span>
              </button>
            );
          })}
          {isLiveSessionRunning && (
            <button
              type="button"
              onClick={() =>
                navigateToView("live", {
                  roomId: sessionIdRef.current || pendingRoomId || undefined,
                })
              }
              className={`flex flex-col items-center justify-center py-1 px-1.5 rounded-xl transition-colors min-w-[50px] ${
                currentView === "live"
                  ? "text-rose-600 dark:text-rose-400 font-semibold"
                  : "text-rose-500 dark:text-rose-400 font-medium animate-pulse"
              }`}
            >
              <Mic className="w-5 h-5 mb-0.5" />
              <span className="text-[10px] tracking-tight">Live</span>
            </button>
          )}
        </nav>

        {/* Main Workspace Viewport */}
        <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 pb-24 lg:pb-6 flex flex-col">
          {isAccountBanned && (
            <div
              role="alert"
              className="mb-4 p-4 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-300 flex items-center justify-between gap-3 text-xs no-print"
            >
              <div className="flex items-center gap-2.5">
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
                <div>
                  <span className="font-semibold text-rose-200">Account Access Suspended: </span>
                  An administrator has restricted your platform access. Meeting recordings and AI questions are locked. Please contact your administrator.
                </div>
              </div>
              <span className="px-2.5 py-1 rounded bg-rose-500/20 text-rose-300 font-mono text-[11px] whitespace-nowrap">
                Access Blocked
              </span>
            </div>
          )}

          {liveAlert && (
            <div
              role="alert"
              className="mb-4 p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 text-xs flex items-center justify-between gap-3 no-print"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Bell className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <p className="font-semibold truncate">
                    Live meeting started: {liveAlert.title}
                  </p>
                  <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80 truncate">
                    Capturing via{" "}
                    {liveAlert.source === "tab" ? "Browser Tab Audio" : "Microphone"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLiveAlert(null)}
                className="p-1 rounded hover:bg-emerald-500/20 shrink-0"
                aria-label="Dismiss alert"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {dualReminders.length > 0 && (
            <div
              role="status"
              className="mb-4 p-3.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-800 dark:text-indigo-200 text-xs flex items-start justify-between gap-3 no-print"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <Bell className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold">
                    Role &amp; Work Reminders ({dualReminders.length}) — Notified Assigner &amp; Assignee
                  </p>
                  <ul className="space-y-0.5 text-[11px] text-indigo-700/90 dark:text-indigo-300/90">
                    {dualReminders.slice(0, 3).map((rem) => (
                      <li key={rem.id} className="truncate">
                        {rem.reason === "overdue" ? "[Missed Deadline] " : ""}
                        <span className="font-medium">{rem.role}</span>: {rem.task} ·{" "}
                        <span>Assigned by {rem.assignedBy}</span> →{" "}
                        <span>@{rem.assignee}</span> ·{" "}
                        <span className="font-mono tabular-nums">Due {rem.deadlineLabel}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDualReminders([])}
                className="p-1 rounded hover:bg-indigo-500/20 shrink-0"
                aria-label="Dismiss reminders"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {syncNotice && (
            <div className="mb-4 p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs flex items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{syncNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setSyncNotice("")}
                className="hover:opacity-75 shrink-0"
                aria-label="Dismiss notice"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* 1. OVERVIEW DASHBOARD VIEW */}
          {currentView === "dashboard" && (
            <div className="space-y-4">
              <section className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div className="space-y-1.5 max-w-2xl">
                  <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    {new Date().toLocaleDateString(undefined, {
                      weekday: "long",
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </p>
                  <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 [text-wrap:balance]">
                    Welcome back, {currentUser.username}
                  </h1>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openStartMeetingPopup()}
                    className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  >
                    <VideoIcon className="w-4 h-4" />
                    <span>Start New Meeting</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAskMeetingsDrawer(true)}
                    className="px-4 py-2.5 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  >
                    <MessageSquare className="w-4 h-4 text-indigo-500" />
                    <span>Vinxa AI</span>
                  </button>
                </div>
              </section>

              {/* Real 4-Column Meeting Intelligence Metrics */}
              <section className="grid grid-cols-2 lg:grid-cols-4 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800/80 overflow-hidden">
                <button
                  type="button"
                  onClick={() => navigateToView("history")}
                  className="p-4 sm:p-5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/40 transition-colors"
                >
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Total Meetings Recorded
                  </p>
                  <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                    {meetings.length}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                    {meetings.reduce(
                      (sum, m) => sum + m.transcript.filter((t) => !t.isSystemNote).length,
                      0
                    )}{" "}
                    spoken lines indexed
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => navigateToView("history")}
                  className="p-4 sm:p-5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/40 transition-colors"
                >
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Total Meeting Duration
                  </p>
                  <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                    {formatTotalDuration(totalDurationSeconds)}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Across saved recordings
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => navigateToView("tasks")}
                  className="p-4 sm:p-5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/40 transition-colors"
                >
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Open Action Items</p>
                  <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                    {openTasksCount}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                    {completedTasksCount} completed tasks
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => navigateToView("shared")}
                  className="p-4 sm:p-5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/40 transition-colors"
                >
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Active Share Links</p>
                  <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                    {sharedMeetings.length}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Revokable read-only notes
                  </p>
                </button>
              </section>

              {/* Main Overview Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* Recent Meetings & Summaries (7 cols) */}
                <section className="lg:col-span-7 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col">
                  <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
                      <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        Recent Meetings &amp; Summaries
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateToView("history")}
                      className="text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 flex items-center gap-1 whitespace-nowrap"
                    >
                      <span>All Meetings</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {meetings.length === 0 ? (
                    <div className="p-10 text-center space-y-3">
                      <VideoIcon className="w-7 h-7 text-zinc-400 mx-auto" />
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                          No meetings recorded yet
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-sm mx-auto">
                          Start a new Browser Tab Audio or Microphone recording to generate transcripts, decisions, and structured meeting notes.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openStartMeetingPopup()}
                        className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium"
                      >
                        Start First Meeting
                      </button>
                    </div>
                  ) : (
                    <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                      {meetings.slice(0, 5).map((meeting) => (
                        <div
                          key={meeting.id}
                          className="px-5 py-4 hover:bg-zinc-50 dark:hover:bg-zinc-900/50 transition-colors group space-y-2"
                        >
                          <div className="flex items-start justify-between gap-4">
                            <button
                              type="button"
                              onClick={() => handleOpenMeetingItem(meeting)}
                              className="text-left text-sm font-semibold text-zinc-900 dark:text-zinc-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors line-clamp-1"
                            >
                              {meeting.title}
                            </button>
                            <div className="flex items-center gap-2 shrink-0">
                              {meeting.status === "failed" && (
                                <span className="px-1.5 py-0.5 rounded border border-rose-500/30 bg-rose-500/10 text-[10px] font-medium text-rose-600 dark:text-rose-400">
                                  Summary Failed
                                </span>
                              )}
                              {meeting.status === "processing" && (
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                                    meeting.id.startsWith("room-")
                                      ? "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                                      : "border-indigo-500/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
                                  }`}
                                >
                                  {meeting.id.startsWith("room-") ? "Live Room" : "Processing"}
                                </span>
                              )}
                              <span className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                                {meeting.duration}
                              </span>
                              <div className="inline-flex rounded border border-zinc-200 dark:border-zinc-800 text-[11px] font-medium divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleExportPdf(meeting, "preview");
                                  }}
                                  title="Open in Browser PDF Viewer"
                                  className="px-2 py-1 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1 transition-colors"
                                >
                                  <Eye className="w-3 h-3 text-indigo-500" />
                                  <span>View</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleExportPdf(meeting, "download");
                                  }}
                                  title="Direct Download PDF"
                                  className="px-2 py-1 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1 transition-colors"
                                >
                                  <Download className="w-3 h-3" />
                                  <span>PDF</span>
                                </button>
                              </div>
                              {confirmDeleteId === meeting.id ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteMeeting(meeting.id);
                                  }}
                                  className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-medium"
                                >
                                  Confirm
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmDeleteId(meeting.id);
                                  }}
                                  className="p-1 text-zinc-400 hover:text-rose-500 transition-colors"
                                  title="Delete meeting"
                                  aria-label="Delete meeting"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                            <span className="font-mono tabular-nums">{meeting.date}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {meeting.captureSource === "tab" ? "Tab Audio" : "Microphone"}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{meeting.sentiment}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {meeting.participants.length} speakers
                            </span>
                          </div>

                          <p
                            onClick={() => handleOpenMeetingItem(meeting)}
                            className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2 cursor-pointer"
                          >
                            {meeting.summary}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Right Column: Action Queue + Capture & Search Quick Access (5 cols) */}
                <div className="lg:col-span-5 space-y-4">
                  <section className="rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col">
                    <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <ListChecks className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
                        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          Action Queue
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateToView("tasks")}
                        className="text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 flex items-center gap-1 whitespace-nowrap"
                      >
                        <span>View All</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {allActionItems.length === 0 ? (
                      <div className="p-8 flex flex-col items-center justify-center text-center space-y-2">
                        <CheckCircle2 className="w-6 h-6 text-zinc-400" />
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          No action items yet. Recorded action items and owners appear here automatically.
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                        {allActionItems.slice(0, 5).map((act) => {
                          const dlStatus = getActionItemDeadlineStatus(act, actionNowMs);
                          return (
                            <div
                              key={`${act.meetingId}-${act.id}`}
                              className="px-5 py-3.5 flex items-start justify-between gap-3 hover:bg-zinc-50 dark:hover:bg-zinc-900/50 transition-colors"
                            >
                              <label className="flex items-start gap-3 cursor-pointer min-w-0 flex-1">
                                <input
                                  type="checkbox"
                                  checked={act.completed}
                                  onChange={() => toggleActionItem(act.meetingId, act.id)}
                                  className="mt-0.5 h-4 w-4 rounded border-zinc-300 dark:border-zinc-700 text-indigo-600 focus:ring-indigo-500"
                                />
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-start gap-1.5">
                                    {(dlStatus === "completed" ||
                                      dlStatus === "completed_after_deadline") && (
                                      <CheckCircle2
                                        className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                                        aria-label="Completed"
                                      />
                                    )}
                                    {dlStatus === "overdue" && (
                                      <XCircle
                                        className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
                                        aria-label="Not completed after deadline"
                                      />
                                    )}
                                    <p
                                      className={`text-xs font-medium leading-snug ${
                                        act.completed
                                          ? "line-through text-zinc-400 dark:text-zinc-500"
                                          : "text-zinc-900 dark:text-zinc-100"
                                      }`}
                                    >
                                      {act.task}
                                    </p>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                                    <span>@{act.assignee}</span>
                                    {act.role && act.role !== "Not specified" && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>Role: {act.role}</span>
                                      </>
                                    )}
                                    {act.assignedBy && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>By: {act.assignedBy}</span>
                                      </>
                                    )}
                                    {act.assignedAt && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="font-mono tabular-nums">
                                          Assigned: {formatActionDateTime(act.assignedAt)}
                                        </span>
                                      </>
                                    )}
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums">
                                      Due:{" "}
                                      {act.deadlineAt
                                        ? formatActionDateTime(act.deadlineAt)
                                        : act.deadline}
                                    </span>
                                    {dlStatus === "completed_after_deadline" && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                                          <CheckCircle2 className="w-3 h-3" />
                                          <span>Completed</span>
                                        </span>
                                      </>
                                    )}
                                    {dlStatus === "overdue" && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium">
                                          <XCircle className="w-3 h-3" />
                                          <span>Missed deadline</span>
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  const m = meetings.find((item) => item.id === act.meetingId);
                                  if (m) {
                                    openMeetingReview(m);
                                  }
                                }}
                                className="text-[11px] font-medium text-zinc-500 hover:text-indigo-600 dark:hover:text-indigo-400 whitespace-nowrap shrink-0 pt-0.5"
                              >
                                Open
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* Search & Shared Notes Quick Access */}
                  <section className="rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] p-5 space-y-3">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Search Archive &amp; Preferences
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                      Default capture:{" "}
                      <span className="font-medium text-zinc-800 dark:text-zinc-200">
                        {defaultCaptureSource === "tab" ? "Browser Tab Audio" : "Microphone"}
                      </span>{" "}
                      · Auto-summary{" "}
                      <span className="font-medium text-zinc-800 dark:text-zinc-200">
                        {autoSummarize ? "enabled" : "off"}
                      </span>
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => navigateToView("search")}
                        className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5"
                      >
                        <Search className="w-3.5 h-3.5 text-indigo-500" />
                        <span>Search Transcripts</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => navigateToView("settings")}
                        className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5"
                      >
                        <Sliders className="w-3.5 h-3.5 text-zinc-500" />
                        <span>Mic &amp; Privacy Settings</span>
                      </button>
                    </div>
                  </section>
                </div>
              </div>
            </div>
          )}

          {/* 2. UNIFIED LIVE MEETING STUDIO */}
          {currentView === "live" && (
            roomHydrating && !sessionIdRef.current ? (
              <div className="p-12 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] text-center space-y-3">
                <RefreshCw className="w-6 h-6 text-indigo-500 animate-spin mx-auto" />
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Restoring live meeting room...
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Loading saved room state, transcript, and speakers from database.
                </p>
              </div>
            ) : roomNotFound ? (
              <div className="p-12 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] text-center space-y-4">
                <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Meeting Room Not Found
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
                    This live room URL does not exist or may have been deleted. You can start a new meeting or open your saved meetings archive.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => navigateToView("dashboard", { replace: true })}
                    className="px-4 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    Back to Overview
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateToView("history", { replace: true })}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
                  >
                    View Meetings
                  </button>
                </div>
              </div>
            ) : (
              <LiveMeetingStudio
                meetingTitle={meetingTitle}
                onChangeTitle={handleTitleChangeInStudio}
                captureSource={captureSource}
                sourceLabel={sourceLabel}
                captureSources={captureSources}
                hasActiveAudio={hasActiveAudio}
                spectrumBins={spectrumBins}
                liveRmsLevel={liveRmsLevel}
                recordingState={recordingState}
                isMuted={isMicMuted}
                streamEndedReason={streamEndedReason}
                interruptionReason={interruptionReason}
                recordingSeconds={recordingSeconds}
                wsState={wsState}
                wsReconnectAttempt={wsReconnectAttempt}
                inFlightChunks={inFlightChunks}
                studioError={studioError}
                speakers={speakers}
                transcript={transcript}
                interimTranscript={interimTranscript}
                intelligence={liveIntelligence}
                detectedRoster={detectedRoster}
                meetingPlatform={meetingPlatform}
                detectedParticipantCount={detectedParticipantCount}
                activeVisualSpeaker={activeVisualSpeaker}
                liveIntelligenceLoading={liveIntelligenceLoading}
                onTogglePause={handleTogglePause}
                onToggleMute={handleToggleMute}
                onReshareTab={handleReshareTabAudio}
                onResumeAudio={handleResumeAudio}
                onConnectMic={handleConnectMicInLiveStudio}
                onScanTabParticipants={handleScanTabParticipants}
                onAddParticipantName={handleAddParticipantName}
                onDeleteRoom={() => {
                  const activeId = sessionIdRef.current || pendingRoomId;
                  if (activeId) handleDeleteMeeting(activeId);
                }}
                onRetryWs={handleRetryWs}
                onStopMeeting={handleStopLiveMeeting}
                onRenameSpeaker={handleRenameLiveSpeaker}
                onToggleHighlight={handleToggleLiveHighlight}
                onAddManualUtterance={handleAddManualUtterance}
              />
            )
          )}

          {/* 3. POST-MEETING REPORT & REVIEW VIEW */}
          {currentView === "review" && !selectedMeeting && (
            (meetingsLoading || reviewLoading) ? (
              <div className="p-12 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] text-center space-y-3">
                <RefreshCw className="w-6 h-6 text-indigo-500 animate-spin mx-auto" />
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Loading meeting notes...
                </p>
              </div>
            ) : (
              <div className="p-12 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] text-center space-y-4">
                <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    {reviewNotFound ? "Meeting Not Found" : "No Meeting Selected"}
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
                    This meeting record could not be loaded or may have been deleted.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => navigateToView("dashboard", { replace: true })}
                    className="px-4 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    Back to Overview
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateToView("history", { replace: true })}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
                  >
                    All Meetings
                  </button>
                </div>
              </div>
            )
          )}

          {currentView === "review" && selectedMeeting && (
            <div className="space-y-4 print-container">
              <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-wrap items-center justify-between gap-3 no-print">
                <button
                  type="button"
                  onClick={() => navigateToView("dashboard")}
                  className="flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Overview</span>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowShareModal(true);
                      setShareLinkCopied(false);
                      setShareError("");
                    }}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 ${
                      selectedMeeting.shareEnabled
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                    }`}
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>
                      {selectedMeeting.shareEnabled ? "Shared Link Active" : "Share Read-Only"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportMarkdown(selectedMeeting)}
                    disabled={isSummarizing}
                    className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {exportStatus === "md" ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>{exportStatus === "md" ? "MD Exported" : "Export MD"}</span>
                  </button>
                  <div className="inline-flex items-stretch rounded-lg shadow-sm border border-indigo-700/50 bg-indigo-600 divide-x divide-indigo-700/60 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => handleExportPdf(selectedMeeting, "preview")}
                      disabled={isSummarizing}
                      title="Open in Browser PDF Viewer"
                      className="px-3 py-1.5 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{exportStatus === "pdf-preview" ? "Opening..." : "View PDF"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportPdf(selectedMeeting, "download")}
                      disabled={isSummarizing}
                      title="Direct Download PDF File"
                      className="px-2.5 py-1.5 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1 disabled:opacity-50 transition-colors"
                    >
                      {exportStatus === "pdf" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>{exportStatus === "pdf" ? "Exported" : "Download"}</span>
                    </button>
                  </div>
                  {confirmDeleteId === selectedMeeting.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDeleteMeeting(selectedMeeting.id)}
                        className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-medium"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-1.5 border border-zinc-200 dark:border-zinc-800 rounded-lg text-xs text-zinc-500"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(selectedMeeting.id)}
                      className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </div>

              {(selectedMeeting.status === "failed" ||
                (selectedMeeting.status === "processing" && !isSummarizing) ||
                (/^Summary could not be generated:|^AI summary generation failed:/i.test(
                  selectedMeeting.summary || ""
                ) &&
                  selectedMeeting.transcript.some(
                    (t) => !t.isSystemNote && t.text?.trim()
                  ))) && (
                <div
                  role="alert"
                  className={`p-4 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-3 no-print ${
                    selectedMeeting.status === "failed" ||
                    /^Summary could not be generated:|^AI summary generation failed:/i.test(
                      selectedMeeting.summary || ""
                    )
                      ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      : "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-semibold">
                        {selectedMeeting.status === "failed" ||
                        /^Summary could not be generated:|^AI summary generation failed:/i.test(
                          selectedMeeting.summary || ""
                        )
                          ? "AI Summary & Insights Generation Failed"
                          : "Meeting Transcript Saved — AI Insights Pending"}
                      </p>
                      <p className="opacity-90">
                        {selectedMeeting.processingError ||
                          "Your full transcript and speaker attributions are safely preserved. Retry generating the summary, decisions, and action items."}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRetryGenerateReport(selectedMeeting)}
                    disabled={retryingReport}
                    className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${retryingReport ? "animate-spin" : ""}`}
                    />
                    <span>
                      {retryingReport ? "Generating..." : "Retry AI Summary Generation"}
                    </span>
                  </button>
                </div>
              )}

              {isSummarizing ? (
                <SummarySkeleton />
              ) : (
                <>
                  {/* Meeting Overview Card */}
                  <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                      <div className="flex items-center gap-2">
                        <span>{selectedMeeting.sentiment} Tone</span>
                        {selectedMeeting.captureSource && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              {selectedMeeting.captureSource === "tab" ? (
                                <Monitor className="w-3 h-3 text-indigo-500" />
                              ) : (
                                <Mic className="w-3 h-3 text-indigo-500" />
                              )}
                              <span>
                                {selectedMeeting.captureSource === "tab"
                                  ? "Browser Tab Audio"
                                  : "Microphone"}
                              </span>
                            </span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-3 font-mono tabular-nums">
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          <span>{selectedMeeting.date}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          <span>{selectedMeeting.duration}</span>
                        </span>
                      </div>
                    </div>

                    <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                      {selectedMeeting.title}
                    </h1>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-xs text-zinc-500 dark:text-zinc-400">
                        Speakers ({selectedMeeting.participants.length}):
                      </span>
                      {selectedMeeting.participants.length === 0 ? (
                        <span className="text-xs text-zinc-500 dark:text-zinc-400 italic">
                          None detected
                        </span>
                      ) : (
                        selectedMeeting.participants.map((p, idx) => (
                          <SpeakerPill
                            key={idx}
                            speaker={p}
                            onRename={(oldName, newName, scope) =>
                              handleRenameReviewSpeaker("header", oldName, newName, scope)
                            }
                          />
                        ))
                      )}
                    </div>

                    {selectedMeeting.recordingPath && (
                      <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800/80 space-y-2 no-print">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                            <Volume2 className="w-3.5 h-3.5 text-indigo-500" />
                            <span className="font-medium text-zinc-800 dark:text-zinc-200">
                              Private Audio Recording
                            </span>
                            {typeof selectedMeeting.recordingSizeBytes === "number" && (
                              <span className="font-mono tabular-nums text-[11px] text-zinc-400">
                                ({(selectedMeeting.recordingSizeBytes / (1024 * 1024)).toFixed(2)} MB)
                              </span>
                            )}
                          </div>
                          {!recordingAudioUrl && (
                            <button
                              type="button"
                              disabled={recordingAudioLoading}
                              onClick={() =>
                                selectedMeeting.recordingPath &&
                                handleLoadRecordingAudio(selectedMeeting.recordingPath)
                              }
                              className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5 disabled:opacity-50"
                            >
                              {recordingAudioLoading ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5 text-indigo-500" />
                              )}
                              <span>
                                {recordingAudioLoading
                                  ? "Loading audio..."
                                  : "Load Recording Audio"}
                              </span>
                            </button>
                          )}
                        </div>
                        {recordingAudioUrl && (
                          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                            <audio
                              controls
                              src={recordingAudioUrl}
                              className="w-full h-9"
                            />
                            <a
                              href={recordingAudioUrl}
                              download={`${selectedMeeting.title.replace(/[^a-z0-9]/gi, "_").toLowerCase()}.webm`}
                              className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1.5 shrink-0"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Audio</span>
                            </a>
                          </div>
                        )}
                        {recordingAudioError && (
                          <p className="text-xs text-rose-600 dark:text-rose-400">
                            {recordingAudioError}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <SpeakerManagementPanel
                    participants={selectedMeeting.participants}
                    transcript={selectedMeeting.transcript}
                    speakerMappings={selectedMeeting.speakerMappings}
                    onApplyBulkMappings={handleBulkMapReviewSpeakers}
                    busy={speakerPanelBusy}
                  />

                  {/* AI Summary & Key Discussion Points */}
                  <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-4">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-indigo-500" />
                      <h2 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                        AI Meeting Summary
                      </h2>
                    </div>
                    <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
                      {selectedMeeting.summary}
                    </p>

                    {selectedMeeting.keyPoints && selectedMeeting.keyPoints.length > 0 && (
                      <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800/80 space-y-2">
                        <h3 className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                          Key Discussion Points
                        </h3>
                        <ul className="space-y-1.5">
                          {selectedMeeting.keyPoints.map((pt, idx) => (
                            <li
                              key={idx}
                              className="text-xs text-zinc-600 dark:text-zinc-300 flex items-start gap-2"
                            >
                              <span className="text-indigo-500 mt-0.5 shrink-0">•</span>
                              <span>{pt}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {selectedMeeting.keyTopics.length > 0 && (
                      <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800/80 flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                        <span className="font-medium text-zinc-700 dark:text-zinc-300">
                          Topics:
                        </span>
                        {selectedMeeting.keyTopics.map((topic, idx) => (
                          <React.Fragment key={idx}>
                            {idx > 0 && <span aria-hidden="true">·</span>}
                            <span>{topic}</span>
                          </React.Fragment>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Decisions & Action Items */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-3">
                      <div className="flex items-center gap-2 border-b border-zinc-100 dark:border-zinc-800/80 pb-3">
                        <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                        <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                          Key Decisions
                        </h3>
                      </div>
                      {selectedMeeting.decisions.length === 0 ? (
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 italic py-2">
                          No confirmed decisions were identified in the transcript.
                        </p>
                      ) : (
                        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                          {selectedMeeting.decisions.map((dec, idx) => (
                            <li
                              key={idx}
                              className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-2.5 text-xs text-zinc-700 dark:text-zinc-300"
                            >
                              <span className="font-mono tabular-nums text-zinc-400 shrink-0 mt-0.5">
                                {String(idx + 1).padStart(2, "0")}.
                              </span>
                              <span className="leading-relaxed">{dec}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-3">
                      <div className="flex items-center justify-between gap-2 border-b border-zinc-100 dark:border-zinc-800/80 pb-3">
                        <div className="flex items-center gap-2">
                          <ListChecks className="w-4 h-4 text-indigo-500" />
                          <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                            Action Items &amp; Deadlines
                          </h3>
                        </div>
                        {selectedMeeting.actionItems.length > 0 && (
                          <button
                            type="button"
                            onClick={() => triggerManualDualReminder(selectedMeeting)}
                            className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-800 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1.5 whitespace-nowrap no-print"
                          >
                            <Bell className="w-3 h-3 text-indigo-500" />
                            <span>Remind Both</span>
                          </button>
                        )}
                      </div>
                      {selectedMeeting.actionItems.length === 0 ? (
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 italic py-2">
                          No action items were identified in the transcript.
                        </p>
                      ) : (
                        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                          {selectedMeeting.actionItems.map((act) => {
                            const dlStatus = getActionItemDeadlineStatus(act, actionNowMs);
                            return (
                              <li
                                key={act.id}
                                className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-2.5 text-xs"
                              >
                                <input
                                  type="checkbox"
                                  checked={act.completed}
                                  onChange={() =>
                                    toggleActionItem(selectedMeeting.id, act.id)
                                  }
                                  className="mt-0.5 h-4 w-4 text-indigo-600 rounded border-zinc-300 dark:border-zinc-700 focus:ring-indigo-500 no-print"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-start gap-1.5">
                                    {(dlStatus === "completed" ||
                                      dlStatus === "completed_after_deadline") && (
                                      <CheckCircle2
                                        className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                                        aria-label="Completed"
                                      />
                                    )}
                                    {dlStatus === "overdue" && (
                                      <XCircle
                                        className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
                                        aria-label="Not completed after deadline"
                                      />
                                    )}
                                    <p
                                      className={`font-medium ${
                                        act.completed
                                          ? "line-through text-zinc-400"
                                          : "text-zinc-900 dark:text-zinc-100"
                                      }`}
                                    >
                                      {act.task}
                                    </p>
                                  </div>
                                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                                    <span>@{act.assignee}</span>
                                    {act.role && act.role !== "Not specified" && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>Role: {act.role}</span>
                                      </>
                                    )}
                                    {act.assignedBy && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>Assigned by: {act.assignedBy}</span>
                                      </>
                                    )}
                                    {act.assignedAt && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="font-mono tabular-nums">
                                          Assigned: {formatActionDateTime(act.assignedAt)}
                                        </span>
                                      </>
                                    )}
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums">
                                      Due:{" "}
                                      {act.deadlineAt
                                        ? formatActionDateTime(act.deadlineAt)
                                        : act.deadline}
                                    </span>
                                    {dlStatus === "completed_after_deadline" && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                                          <CheckCircle2 className="w-3 h-3" />
                                          <span>Completed</span>
                                        </span>
                                      </>
                                    )}
                                    {dlStatus === "overdue" && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium">
                                          <XCircle className="w-3 h-3" />
                                          <span>Not Completed</span>
                                        </span>
                                      </>
                                    )}
                                    {act.reminderSentToAssignee && act.reminderSentToAssigner && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>
                                          Reminder sent to {act.assignedBy || "Assigner"} &amp; {act.assignee}
                                        </span>
                                      </>
                                    )}
                                    {act.uncertain && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="text-amber-600 dark:text-amber-400 font-medium">
                                          Needs confirmation
                                        </span>
                                      </>
                                    )}
                                  </p>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Unresolved Questions & Uncertainty Notice */}
                  {((selectedMeeting.unresolvedQuestions &&
                    selectedMeeting.unresolvedQuestions.length > 0) ||
                    (selectedMeeting.uncertainties &&
                      selectedMeeting.uncertainties.length > 0)) && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {selectedMeeting.unresolvedQuestions &&
                        selectedMeeting.unresolvedQuestions.length > 0 && (
                          <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-3">
                            <div className="flex items-center gap-2 border-b border-zinc-100 dark:border-zinc-800/80 pb-3">
                              <HelpCircle className="w-4 h-4 text-amber-500" />
                              <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                                Open Questions &amp; Unresolved Points
                              </h3>
                            </div>
                            <ul className="space-y-2 text-xs text-zinc-700 dark:text-zinc-300">
                              {selectedMeeting.unresolvedQuestions.map((q, idx) => (
                                <li key={idx} className="flex items-start gap-2">
                                  <span className="text-amber-500 font-semibold shrink-0">
                                    ?
                                  </span>
                                  <span>{q}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                      {selectedMeeting.uncertainties &&
                        selectedMeeting.uncertainties.length > 0 && (
                          <div className="p-5 rounded-xl border border-amber-500/30 bg-amber-500/[0.05] space-y-2.5">
                            <div className="flex items-center gap-2">
                              <AlertCircle className="w-4 h-4 text-amber-500" />
                              <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                                Items Marked as Uncertain
                              </h3>
                            </div>
                            <ul className="space-y-1.5 text-xs text-zinc-700 dark:text-zinc-300">
                              {selectedMeeting.uncertainties.map((u, idx) => (
                                <li key={idx} className="flex items-start gap-2">
                                  <span className="text-amber-500 shrink-0">•</span>
                                  <span>{u}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                    </div>
                  )}
                </>
              )}

              {/* Meeting Q&A */}
              <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-3 no-print">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-indigo-500" />
                  <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                    Ask About This Meeting
                  </h3>
                </div>
                <form onSubmit={handleAskMeeting} className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Ask a question about the transcript..."
                    value={qaQuestion}
                    onChange={(e) => setQaQuestion(e.target.value)}
                    className="flex-1 text-xs px-3 py-2 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={qaLoading}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 shrink-0"
                  >
                    {qaLoading ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>Ask</span>
                  </button>
                </form>
                {qaAnswer && (
                  <div className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                    {qaAnswer}
                  </div>
                )}
              </div>

              {/* Conversation Record */}
              <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 dark:border-zinc-800/80 pb-3">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
                    <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                      Conversation Record
                    </h3>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                      ({selectedMeeting.transcript.length} entries)
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 no-print">
                    <div
                      className="flex items-center gap-0.5 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900"
                      role="group"
                      aria-label="Review transcript language display"
                    >
                      {(
                        [
                          { id: "both", label: "Both" },
                          { id: "original", label: "Original" },
                          { id: "english", label: "English" },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setReviewLanguageMode(mode.id)}
                          className={`px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                            reviewLanguageMode === mode.id
                              ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                              : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setReviewOnlyHighlighted(!reviewOnlyHighlighted)}
                      className={`px-2.5 py-1 rounded-md border text-xs font-medium flex items-center gap-1 ${
                        reviewOnlyHighlighted
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                          : "border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                      }`}
                    >
                      <Star className="w-3 h-3" />
                      <span>Highlighted</span>
                    </button>
                    <div className="flex items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900">
                      <button
                        type="button"
                        onClick={() => setReviewTranscriptView("chronological")}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          reviewTranscriptView === "chronological"
                            ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                            : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                        }`}
                      >
                        Full Transcript
                      </button>
                      <button
                        type="button"
                        onClick={() => setReviewTranscriptView("by-speaker")}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          reviewTranscriptView === "by-speaker"
                            ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                            : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                        }`}
                      >
                        Speaker-Wise
                      </button>
                    </div>
                  </div>
                </div>

                {reviewTranscriptView === "chronological" ? (
                  <>
                    {selectedMeeting.participants.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 no-print">
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400 mr-1">
                          Filter:
                        </span>
                        {["All", ...selectedMeeting.participants].map((spk) => (
                          <button
                            key={spk}
                            type="button"
                            onClick={() => setReviewSpeakerFilter(spk)}
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors ${
                              reviewSpeakerFilter === spk
                                ? "border-indigo-500 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
                                : "border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                            }`}
                          >
                            {spk}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 max-h-[460px] overflow-y-auto pr-1">
                      {selectedMeeting.transcript
                        .filter(
                          (t) =>
                            (reviewSpeakerFilter === "All" ||
                              t.speaker === reviewSpeakerFilter) &&
                            (!reviewOnlyHighlighted || Boolean(t.highlighted))
                        )
                        .map((t) => {
                          const isSpotlighted = spotlightUtteranceId === t.id;
                          const orig = (t.originalText || t.text || "").trim();
                          const eng = (t.englishText || "").trim();
                          const hasTranslation = Boolean(
                            !t.isSystemNote &&
                              eng &&
                              orig &&
                              eng.toLowerCase() !== orig.toLowerCase()
                          );
                          return (
                            <div
                              key={t.id}
                              data-utterance-id={t.id}
                              className={`py-3 first:pt-0 last:pb-0 space-y-1.5 transition-colors ${
                                isSpotlighted
                                  ? "bg-amber-500/15 ring-1 ring-amber-500/50 rounded-lg px-2.5 my-1"
                                  : ""
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                  <SpeakerPill
                                    speaker={t.speaker}
                                    editable={!t.isSystemNote}
                                    onRename={(oldName, newName, scope) =>
                                      handleRenameReviewSpeaker(t.id, oldName, newName, scope)
                                    }
                                  />
                                  {t.detectedLanguage && !t.isSystemNote && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-indigo-500/25 bg-indigo-500/[0.08] text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                                      <Languages className="w-2.5 h-2.5" />
                                      <span>{t.detectedLanguage}</span>
                                    </span>
                                  )}
                                  {t.uncertainSpeaker && !t.isSystemNote && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                      Uncertain speaker
                                    </span>
                                  )}
                                  {isSpotlighted && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/20 text-[10px] font-semibold text-amber-700 dark:text-amber-200">
                                      <Star className="w-2.5 h-2.5 fill-amber-500" />
                                      Highlighted moment
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  {!t.isSystemNote && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleToggleReviewHighlight(t.id, !Boolean(t.highlighted))
                                      }
                                      className={`p-0.5 rounded transition-colors no-print ${
                                        t.highlighted
                                          ? "text-amber-500"
                                          : "text-zinc-400 hover:text-amber-500"
                                      }`}
                                      title={
                                        t.highlighted
                                          ? "Remove highlight"
                                          : "Highlight moment"
                                      }
                                    >
                                      <Star
                                        className={`w-3.5 h-3.5 ${
                                          t.highlighted ? "fill-amber-500" : ""
                                        }`}
                                      />
                                    </button>
                                  )}
                                  <span className="text-zinc-400 font-mono tabular-nums text-[11px]">
                                    {t.timestamp}
                                  </span>
                                </div>
                              </div>
                              {reviewLanguageMode === "english" ? (
                                <p className="text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                                  {eng || orig}
                                </p>
                              ) : reviewLanguageMode === "original" || !hasTranslation ? (
                                <p className="text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                                  {orig}
                                </p>
                              ) : (
                                <div className="space-y-1">
                                  <p className="text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
                                    <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mr-1.5">
                                      {t.detectedLanguage || "Original"}:
                                    </span>
                                    {orig}
                                  </p>
                                  <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                                    <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mr-1.5">
                                      English:
                                    </span>
                                    {eng}
                                  </p>
                                </div>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  </>
                ) : (
                  <div className="space-y-4 max-h-[480px] overflow-y-auto pr-1">
                    {Array.from(
                      selectedMeeting.transcript
                        .filter(
                          (t) =>
                            !t.isSystemNote &&
                            (!reviewOnlyHighlighted || Boolean(t.highlighted))
                        )
                        .reduce((map, entry) => {
                          const list = map.get(entry.speaker) || [];
                          list.push(entry);
                          map.set(entry.speaker, list);
                          return map;
                        }, new Map<string, TranscriptItem[]>())
                        .entries()
                    ).map(([spk, entries]) => (
                      <div
                        key={spk}
                        className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/50 p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-zinc-200/80 dark:border-zinc-800 pb-2">
                          <SpeakerPill
                            speaker={spk}
                            onRename={(oldName, newName, scope) =>
                              handleRenameReviewSpeaker("group", oldName, newName, scope)
                            }
                          />
                          <span className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
                            {entries.length} {entries.length === 1 ? "turn" : "turns"}
                          </span>
                        </div>
                        <ul className="space-y-2">
                          {entries.map((entry) => {
                            const orig = (entry.originalText || entry.text || "").trim();
                            const eng = (entry.englishText || "").trim();
                            const hasTranslation = Boolean(
                              eng && orig && eng.toLowerCase() !== orig.toLowerCase()
                            );
                            return (
                              <li
                                key={entry.id}
                                className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed flex items-start gap-2.5"
                              >
                                <span className="font-mono tabular-nums text-[11px] text-zinc-400 shrink-0 mt-0.5">
                                  {entry.timestamp}
                                </span>
                                <div className="space-y-0.5">
                                  {reviewLanguageMode === "english" ? (
                                    <span>{eng || orig}</span>
                                  ) : reviewLanguageMode === "original" || !hasTranslation ? (
                                    <span>{orig}</span>
                                  ) : (
                                    <>
                                      <p className="text-zinc-800 dark:text-zinc-200">
                                        {entry.detectedLanguage && (
                                          <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mr-1.5">
                                            {entry.detectedLanguage}:
                                          </span>
                                        )}
                                        {orig}
                                      </p>
                                      <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
                                        <span className="font-semibold text-indigo-600 dark:text-indigo-400 mr-1">
                                          EN:
                                        </span>
                                        {eng}
                                      </p>
                                    </>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4. MEETINGS ARCHIVE VIEW */}
          {currentView === "history" && (
            <div className="space-y-4">
              <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                    Meetings Archive
                  </h1>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Review recorded meetings, filter by tone, share notes, or export reports.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openStartMeetingPopup()}
                  className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5"
                >
                  <VideoIcon className="w-3.5 h-3.5" />
                  <span>Start New Meeting</span>
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                  <input
                    type="text"
                    placeholder="Filter meetings by title, speaker, or transcript text..."
                    value={archiveSearchQuery}
                    onChange={(e) => setArchiveSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-white dark:bg-[#111114] text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-x-auto">
                  {["All", "Productive", "Strategic", "Technical", "Collaborative", "Informational"].map(
                    (sent) => (
                      <button
                        key={sent}
                        type="button"
                        onClick={() => setFilterSentiment(sent)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          filterSentiment === sent
                            ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                            : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                        }`}
                      >
                        {sent}
                      </button>
                    )
                  )}
                </div>
              </div>

              {historyError && (
                <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{historyError}</span>
                </div>
              )}

              {(() => {
                const usingPaginatedBase =
                  !archiveSearchQuery.trim() &&
                  filterSentiment === "All" &&
                  historyPages.length > 0;
                const archiveSourceList = usingPaginatedBase ? historyPages : filteredMeetings;

                return (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {archiveSourceList.length === 0 ? (
                        <div className="col-span-2 p-12 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] text-center space-y-2">
                          <FileText className="w-8 h-8 text-zinc-400 mx-auto" />
                          <p className="font-medium text-sm text-zinc-700 dark:text-zinc-300">
                            {meetings.length === 0
                              ? "No recorded meetings saved yet."
                              : "No meetings match your filter."}
                          </p>
                        </div>
                      ) : (
                        archiveSourceList.map((meeting) => (
                          <div
                            key={meeting.id}
                            className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col justify-between gap-4 group"
                          >
                            <div className="space-y-2">
                              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                                <span className="flex items-center gap-2">
                                  <span>{meeting.sentiment}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    {meeting.captureSource === "tab" ? "Tab Audio" : "Microphone"}
                                  </span>
                                  {meeting.status === "processing" && meeting.id.startsWith("room-") && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="px-1.5 py-0.5 rounded border border-rose-500/30 bg-rose-500/10 text-[10px] font-medium text-rose-600 dark:text-rose-400">
                                        Live Room
                                      </span>
                                    </>
                                  )}
                                </span>
                                <span className="font-mono tabular-nums">{meeting.duration}</span>
                              </div>
                              <h3
                                onClick={() => handleOpenMeetingItem(meeting)}
                                className="font-semibold text-sm text-zinc-900 dark:text-zinc-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors cursor-pointer"
                              >
                                {meeting.title}
                              </h3>
                              <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                                {meeting.date}
                              </p>
                              <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2">
                                {meeting.summary}
                              </p>
                            </div>

                            <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between">
                              <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                                {meeting.participants.length} speakers
                              </span>
                              <div className="flex items-center gap-2">
                                <div className="inline-flex rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs font-medium divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleExportPdf(meeting, "preview")}
                                    title="Open in Browser PDF Viewer"
                                    className="px-2.5 py-1.5 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1 transition-colors"
                                  >
                                    <Eye className="w-3.5 h-3.5 text-indigo-500" />
                                    <span>View PDF</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleExportPdf(meeting, "download")}
                                    title="Direct Download PDF"
                                    className="px-2.5 py-1.5 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1 transition-colors"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>Download</span>
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleOpenMeetingItem(meeting)}
                                  className="px-3 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-800 dark:text-zinc-200"
                                >
                                  {meeting.status === "processing" && meeting.id.startsWith("room-")
                                    ? "Enter Room"
                                    : "Open Notes"}
                                </button>
                                {confirmDeleteId === meeting.id ? (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMeeting(meeting.id)}
                                    className="px-2.5 py-1.5 rounded-md bg-rose-600 text-white text-xs font-medium"
                                  >
                                    Confirm
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(meeting.id)}
                                    className="p-1.5 text-zinc-400 hover:text-rose-500 transition-colors"
                                    title="Delete meeting"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {usingPaginatedBase && historyHasMore && (
                      <div className="flex justify-center pt-2">
                        <button
                          type="button"
                          onClick={handleLoadMoreHistory}
                          disabled={historyLoading}
                          className="px-4 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] hover:bg-zinc-50 dark:hover:bg-zinc-900 text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-2 disabled:opacity-50"
                        >
                          {historyLoading && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                          <span>
                            {historyLoading ? "Loading older meetings..." : "Load More Meetings"}
                          </span>
                        </button>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {/* 5. DEDICATED KEYWORD SEARCH VIEW */}
          {currentView === "search" && (
            <div className="space-y-4">
              <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-3">
                <div>
                  <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                    Search Meetings &amp; Transcripts
                  </h1>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Search across titles, summaries, confirmed decisions, action items, speaker names, and full verbatim transcripts.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                    <input
                      type="text"
                      value={dedicatedSearchQuery}
                      onChange={(e) => setDedicatedSearchQuery(e.target.value)}
                      placeholder="Enter keyword, speaker, decision, or topic..."
                      className="w-full pl-9 pr-3 py-2 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      autoFocus
                    />
                  </div>
                  <select
                    value={dedicatedSearchSentiment}
                    onChange={(e) => setDedicatedSearchSentiment(e.target.value)}
                    className="px-3 py-2 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-800 dark:text-zinc-200"
                  >
                    <option value="All">All Tones</option>
                    <option value="Productive">Productive</option>
                    <option value="Strategic">Strategic</option>
                    <option value="Technical">Technical</option>
                    <option value="Collaborative">Collaborative</option>
                    <option value="Informational">Informational</option>
                  </select>
                </div>
              </div>

              {dedicatedSearchError && (
                <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{dedicatedSearchError}</span>
                </div>
              )}

              {dedicatedSearchLoading ? (
                <div className="p-10 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-center space-y-2">
                  <RefreshCw className="w-5 h-5 text-indigo-500 animate-spin mx-auto" />
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Searching indexed transcripts...
                  </p>
                </div>
              ) : dedicatedSearchResults.length === 0 ? (
                <div className="p-12 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-center space-y-2">
                  <Search className="w-7 h-7 text-zinc-400 mx-auto" />
                  <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                    {meetings.length === 0
                      ? "No saved meetings available to search."
                      : "No matching records found."}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {dedicatedSearchResults.map((res) => (
                    <div
                      key={res.meeting.id}
                      className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <button
                            type="button"
                            onClick={() => openMeetingReview(res.meeting)}
                            className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 hover:text-indigo-600 dark:hover:text-indigo-400 text-left"
                          >
                            {res.meeting.title}
                          </button>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums mt-0.5">
                            {res.meeting.date} · {res.meeting.duration} · {res.meeting.sentiment}
                          </p>
                        </div>
                        {res.matchCount > 0 && (
                          <span className="text-[11px] font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                            {res.matchCount} {res.matchCount === 1 ? "match" : "matches"}
                          </span>
                        )}
                      </div>

                      {res.matches.length > 0 ? (
                        <div className="space-y-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                          {res.matches.map((m, i) => (
                            <div
                              key={i}
                              className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 text-xs space-y-1"
                            >
                              <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                                <span className="uppercase font-medium text-indigo-600 dark:text-indigo-400">
                                  {m.field.replace("_", " ")}
                                </span>
                                {m.speaker && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{m.speaker}</span>
                                  </>
                                )}
                                {m.timestamp && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums">{m.timestamp}</span>
                                  </>
                                )}
                              </div>
                              <p className="text-zinc-700 dark:text-zinc-300 leading-relaxed">
                                {m.excerpt}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2">
                          {res.meeting.summary}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 6. ACTION ITEMS VIEW */}
          {currentView === "tasks" && (
            <div className="space-y-4">
              <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                    Action Items
                  </h1>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Track follow-ups, task owners, and deadlines extracted from your meetings.
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900">
                  {(["all", "open", "completed"] as const).map((status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setTaskFilter(status)}
                      className={`px-3 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                        taskFilter === status
                          ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                          : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                      }`}
                    >
                      {status} (
                      <span className="font-mono tabular-nums">
                        {status === "all"
                          ? allActionItems.length
                          : status === "open"
                          ? openTasksCount
                          : completedTasksCount}
                      </span>
                      )
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                {filteredActionItems.length === 0 ? (
                  <div className="p-12 text-center space-y-2">
                    <CheckCircle2 className="w-7 h-7 text-zinc-400 mx-auto" />
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      No action items match this filter.
                    </p>
                  </div>
                ) : (
                  filteredActionItems.map((act) => {
                    const dlStatus = getActionItemDeadlineStatus(act, actionNowMs);
                    const sourceMeeting = meetings.find((item) => item.id === act.meetingId);
                    return (
                      <div
                        key={`${act.meetingId}-${act.id}`}
                        className="px-5 py-4 flex items-center justify-between gap-4 hover:bg-zinc-50 dark:hover:bg-zinc-900/40 transition-colors"
                      >
                        <label className="flex items-start gap-3 cursor-pointer flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={act.completed}
                            onChange={() => toggleActionItem(act.meetingId, act.id)}
                            className="mt-0.5 h-4 w-4 rounded border-zinc-300 dark:border-zinc-700 text-indigo-600 focus:ring-indigo-500"
                          />
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-start gap-1.5">
                              {(dlStatus === "completed" ||
                                dlStatus === "completed_after_deadline") && (
                                <CheckCircle2
                                  className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                                  aria-label="Completed"
                                />
                              )}
                              {dlStatus === "overdue" && (
                                <XCircle
                                  className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
                                  aria-label="Not completed after deadline"
                                />
                              )}
                              <p
                                className={`text-sm font-medium ${
                                  act.completed
                                    ? "line-through text-zinc-400 dark:text-zinc-500"
                                    : "text-zinc-900 dark:text-zinc-100"
                                }`}
                              >
                                {act.task}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                              <span>@{act.assignee}</span>
                              {act.role && act.role !== "Not specified" && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>Role: {act.role}</span>
                                </>
                              )}
                              {act.assignedBy && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>Assigned by: {act.assignedBy}</span>
                                </>
                              )}
                              {act.assignedAt && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    Assigned: {formatActionDateTime(act.assignedAt)}
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                Due:{" "}
                                {act.deadlineAt
                                  ? formatActionDateTime(act.deadlineAt)
                                  : act.deadline}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{act.meetingTitle}</span>
                              {dlStatus === "completed_after_deadline" && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>Completed</span>
                                  </span>
                                </>
                              )}
                              {dlStatus === "overdue" && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium">
                                    <XCircle className="w-3.5 h-3.5" />
                                    <span>Not Completed</span>
                                  </span>
                                </>
                              )}
                              {act.reminderSentToAssignee && act.reminderSentToAssigner && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    Reminder sent to {act.assignedBy || "Assigner"} &amp; {act.assignee}
                                  </span>
                                </>
                              )}
                              {act.uncertain && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-amber-600 dark:text-amber-400">
                                    Needs confirmation
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </label>
                        <div className="flex items-center gap-2 shrink-0">
                          {sourceMeeting && (
                            <button
                              type="button"
                              onClick={() => triggerManualDualReminder(sourceMeeting, act.id)}
                              className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-1 whitespace-nowrap"
                              title="Send reminder to both assigner and assignee"
                            >
                              <Bell className="w-3.5 h-3.5 text-indigo-500" />
                              <span>Remind Both</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (sourceMeeting) {
                                openMeetingReview(sourceMeeting);
                              }
                            }}
                            className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
                          >
                            Open Note
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* 7. SHARED NOTES MANAGEMENT VIEW */}
          {currentView === "shared" && (
            <div className="space-y-4">
              <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                    Shared Notes
                  </h1>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Manage active read-only share links. Revoking a link immediately blocks external access.
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                {sharedMeetings.length === 0 ? (
                  <div className="p-12 text-center space-y-2">
                    <Share2 className="w-7 h-7 text-zinc-400 mx-auto" />
                    <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                      No active shared links
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Open any saved meeting note and click &ldquo;Share Read-Only&rdquo; to generate a shareable link.
                    </p>
                  </div>
                ) : (
                  sharedMeetings.map((m) => {
                    const url = `${window.location.origin}/shared/${m.shareToken}`;
                    return (
                      <div
                        key={m.id}
                        className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                      >
                        <div className="space-y-1 min-w-0">
                          <button
                            type="button"
                            onClick={() => openMeetingReview(m)}
                            className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 hover:text-indigo-600 dark:hover:text-indigo-400 text-left"
                          >
                            {m.title}
                          </button>
                          <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400 truncate">
                            {url}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => navigator.clipboard.writeText(url)}
                            className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy Link</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (m.shareToken) {
                                window.history.pushState({}, "", `/shared/${m.shareToken}`);
                                setSharedRouteToken(m.shareToken);
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Preview</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRevokeShare(m.id)}
                            disabled={shareBusy}
                            className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium"
                          >
                            Revoke Link
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* 8. DEDICATED SETTINGS & PRIVACY VIEW */}
          {currentView === "settings" && (
            <div className="space-y-4 max-w-4xl">
              <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114]">
                <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                  Settings &amp; Privacy
                </h1>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Configure microphone hardware, recording defaults, data exports, permanent deletion, and account security.
                </p>
              </div>

              {settingsError && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-300 rounded-lg text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{settingsError}</span>
                </div>
              )}
              {settingsSuccess && (
                <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-300 rounded-lg text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{settingsSuccess}</span>
                </div>
              )}

              {/* Section 1: Microphone Settings & Live Input Test */}
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-4">
                <div className="flex items-center justify-between gap-4 border-b border-zinc-100 dark:border-zinc-800 pb-3">
                  <div className="flex items-center gap-2">
                    <Mic className="w-4 h-4 text-indigo-500" />
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Microphone Settings
                    </h2>
                  </div>
                  <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                    Permission: {settingsMicPerm}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Preferred Input Device
                    </label>
                    <select
                      value={defaultMicDeviceId}
                      onChange={(e) => setDefaultMicDeviceId(e.target.value)}
                      className="w-full h-9 px-3 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    >
                      <option value="">System Default Microphone</option>
                      {settingsMicDevices.map((dev) => (
                        <option key={dev.deviceId} value={dev.deviceId}>
                          {dev.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await requestMicAccessForDeviceList();
                        setSettingsMicPerm(res.permission);
                        setSettingsMicDevices(res.devices);
                        if (res.error) setMicTestError(res.error);
                      }}
                      className="h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      Refresh Devices
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleSettingsMicTest}
                      className={`h-9 px-3.5 rounded-lg text-xs font-medium flex items-center gap-1.5 ${
                        micTestActive
                          ? "bg-rose-600 text-white"
                          : "bg-indigo-600 hover:bg-indigo-500 text-white"
                      }`}
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>{micTestActive ? "Stop Mic Test" : "Test Microphone"}</span>
                    </button>
                  </div>
                </div>

                <AudioWaveformBar
                  source="microphone"
                  isRecording={micTestActive}
                  isMuted={false}
                  isPaused={false}
                  hasActiveAudio={micTestActive}
                  spectrumBins={micTestBins}
                  liveRmsLevel={micTestRms}
                />

                {micTestError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400">{micTestError}</p>
                )}
              </section>

              {/* Section 2: Recording Preferences */}
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-3">
                <div className="flex items-center gap-2 border-b border-zinc-100 dark:border-zinc-800 pb-3">
                  <Sliders className="w-4 h-4 text-indigo-500" />
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Recording Preferences
                  </h2>
                </div>

                <div className="divide-y divide-zinc-100 dark:divide-zinc-800 text-xs">
                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-medium text-zinc-900 dark:text-zinc-100">Appearance</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Switch light and dark workspace themes
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDarkMode(!darkMode)}
                      className="w-32 h-8 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 font-medium flex items-center justify-center gap-1.5"
                    >
                      {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                      <span>{darkMode ? "Dark Mode" : "Light Mode"}</span>
                    </button>
                  </div>

                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-medium text-zinc-900 dark:text-zinc-100">
                        Auto-Summarize After Stopping
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Automatically extract summary, decisions, and action items when meeting ends
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !autoSummarize;
                        setAutoSummarize(next);
                        if (auth?.currentUser && db) {
                          syncUserProfileToFirestore(auth.currentUser, {
                            username: currentUser.username,
                            autoSummarize: next,
                            defaultCaptureSource,
                          }).catch(() => {});
                        }
                      }}
                      className={`w-32 h-8 rounded-md border text-xs font-medium ${
                        autoSummarize
                          ? "border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
                          : "border-zinc-200 dark:border-zinc-800 text-zinc-500"
                      }`}
                    >
                      {autoSummarize ? "Enabled" : "Disabled"}
                    </button>
                  </div>

                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-medium text-zinc-900 dark:text-zinc-100">
                        Default Capture Method
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Highlighted default source inside Start New Meeting
                      </p>
                    </div>
                    <select
                      value={defaultCaptureSource}
                      onChange={(e) => {
                        const nextSource = e.target.value as CaptureSource;
                        setDefaultCaptureSource(nextSource);
                        if (auth?.currentUser && db) {
                          syncUserProfileToFirestore(auth.currentUser, {
                            username: currentUser.username,
                            autoSummarize,
                            defaultCaptureSource: nextSource,
                          }).catch(() => {});
                        }
                      }}
                      className="w-32 h-8 px-2 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 text-xs"
                    >
                      <option value="microphone">Microphone</option>
                      <option value="tab">Browser Tab</option>
                    </select>
                  </div>

                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-medium text-zinc-900 dark:text-zinc-100">
                        Default PDF Export Behavior
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Default action when exporting: open in browser viewer tab or save file directly
                      </p>
                    </div>
                    <select
                      value={pdfExportMode}
                      onChange={(e) => setPdfExportMode(e.target.value as "download" | "preview")}
                      className="w-36 h-8 px-2 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 text-xs"
                    >
                      <option value="download">Direct Download</option>
                      <option value="preview">Browser PDF Viewer</option>
                    </select>
                  </div>
                </div>
              </section>

              {/* Section 2.5: Meeting Templates Management */}
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-4">
                <div className="flex items-center gap-2 border-b border-zinc-100 dark:border-zinc-800 pb-3">
                  <FileText className="w-4 h-4 text-indigo-500" />
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Meeting Templates
                  </h2>
                </div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  Manage common meeting structures and presets for your sessions.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {templates.map((tpl) => (
                    <div
                      key={tpl.id}
                      className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {tpl.name}
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-2">
                          {tpl.description}
                        </p>
                        <p className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400">
                          Prefix: {tpl.suggestedTitlePrefix}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteTemplate(tpl.id)}
                        className="p-1 rounded text-zinc-400 hover:text-rose-500 transition-colors"
                        aria-label="Delete template"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Add Custom Template Form */}
                <form onSubmit={handleAddTemplate} className="space-y-3 pt-3 border-t border-zinc-100 dark:border-zinc-800">
                  <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                    Add Custom Meeting Template
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      placeholder="Template Name (e.g. Design Review)"
                      value={newTplName}
                      onChange={(e) => setNewTplName(e.target.value)}
                      className="px-3 py-2 text-xs border border-zinc-200 dark:border-zinc-800 rounded-lg bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100"
                    />
                    <input
                      type="text"
                      placeholder="Short Description"
                      value={newTplDesc}
                      onChange={(e) => setNewTplDesc(e.target.value)}
                      className="px-3 py-2 text-xs border border-zinc-200 dark:border-zinc-800 rounded-lg bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100"
                    />
                    <input
                      type="text"
                      placeholder="Title Prefix (e.g. Design Review)"
                      value={newTplPrefix}
                      onChange={(e) => setNewTplPrefix(e.target.value)}
                      className="px-3 py-2 text-xs border border-zinc-200 dark:border-zinc-800 rounded-lg bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium transition-colors"
                  >
                    Save New Template
                  </button>
                </form>
              </section>

              {/* Section 3: Data & Privacy Controls */}
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-4">
                <div className="flex items-center gap-2 border-b border-zinc-100 dark:border-zinc-800 pb-3">
                  <Shield className="w-4 h-4 text-indigo-500" />
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Data &amp; Privacy Controls
                  </h2>
                </div>

                <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Audio capture requires explicit participant consent and browser permission on every session. Meetings remain private to your account unless you explicitly enable a read-only share link.
                </p>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleExportAllJson}
                    disabled={meetings.length === 0}
                    className="px-3.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {exportStatus === "json"
                        ? "Archive Downloaded"
                        : `Export All Data (JSON · ${meetings.length})`}
                    </span>
                  </button>

                  {confirmDeleteAll ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleDeleteAllMeetings}
                        disabled={deletingAllBusy}
                        className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium"
                      >
                        {deletingAllBusy
                          ? "Deleting..."
                          : "Confirm Permanent Delete All"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteAll(false)}
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteAll(true)}
                      disabled={meetings.length === 0}
                      className="px-3.5 py-2 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete All Meetings &amp; Share Links</span>
                    </button>
                  )}
                </div>
              </section>

              {/* Section 4: Account Settings */}
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-4">
                <div className="flex items-center justify-between gap-4 border-b border-zinc-100 dark:border-zinc-800 pb-3">
                  <div className="flex items-center gap-2">
                    <User className="w-4 h-4 text-indigo-500" />
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Account Settings
                    </h2>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-zinc-500">
                    Joined {currentUser.createdAt}
                  </span>
                </div>

                {userQuotaState && (
                  <div className="p-3 rounded-lg border border-indigo-500/20 bg-indigo-500/[0.05] flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-medium text-zinc-900 dark:text-zinc-100">
                        Daily AI Token Quota ({userQuotaState.source === "custom" ? "Custom Limit" : userQuotaState.source === "system_bulk" ? "System Policy" : "Standard Plan"})
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {userQuotaState.used} used today · {Math.max(0, userQuotaState.limit - userQuotaState.used)} remaining (resets at 00:00 UTC)
                      </p>
                    </div>
                    <span className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                      {userQuotaState.used} / {userQuotaState.limit} tokens
                    </span>
                  </div>
                )}

                <form onSubmit={handleUpdateAccount} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Display Name
                      </label>
                      <input
                        type="text"
                        value={updateUsername}
                        onChange={(e) => setUpdateUsername(e.target.value)}
                        className="w-full h-9 text-xs px-3 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Email Address
                      </label>
                      <input
                        type="email"
                        readOnly
                        value={currentUser.email}
                        className="w-full h-9 text-xs px-3 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-100 dark:bg-zinc-900/60 text-zinc-500 cursor-not-allowed"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Current Password
                      </label>
                      <div className="relative">
                        <input
                          type={showCurrentPassword ? "text" : "password"}
                          placeholder="Required for password change"
                          value={currentPasswordInput}
                          onChange={(e) => setCurrentPasswordInput(e.target.value)}
                          className="w-full h-9 text-xs pl-3 pr-8 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                        />
                        <button
                          type="button"
                          onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                          className="absolute right-2.5 top-2.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                          title={showCurrentPassword ? "Hide password" : "Show password"}
                        >
                          {showCurrentPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        New Password
                      </label>
                      <div className="relative">
                        <input
                          type={showNewPassword ? "text" : "password"}
                          placeholder="Optional (min 6 chars)"
                          value={newPasswordInput}
                          onChange={(e) => setNewPasswordInput(e.target.value)}
                          className="w-full h-9 text-xs pl-3 pr-8 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPassword(!showNewPassword)}
                          className="absolute right-2.5 top-2.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                          title={showNewPassword ? "Hide password" : "Show password"}
                        >
                          {showNewPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="h-9 px-3.5 rounded-lg text-xs font-medium border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 flex items-center gap-1.5"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign Out</span>
                    </button>
                    <button
                      type="submit"
                      className="h-9 px-5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium"
                    >
                      Save Account Changes
                    </button>
                  </div>
                </form>
              </section>
            </div>
          )}
        </main>

        {/* WORKSPACE FOOTER */}
        <footer className="border-t border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#0D0D10] px-4 sm:px-6 py-5 mt-8 no-print">
          <div className="max-w-[1280px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500 dark:text-zinc-400">
            <div className="flex items-center gap-2.5">
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                Vinxa Live
              </span>
              <span aria-hidden="true">·</span>
              <span>Signed in as {currentUser.username}</span>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.onClick) item.onClick();
                    else navigateToView(item.id as WorkspaceView);
                  }}
                  className="hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </footer>
      </div>

      {/* ASK YOUR MEETINGS DRAWER */}
      <AskMeetingsDrawer
        isOpen={showAskMeetingsDrawer}
        onClose={() => setShowAskMeetingsDrawer(false)}
        meetings={askMeetingsArchive}
        userUid={currentUser?.uid}
        userEmail={currentUser?.email}
        quotaState={userQuotaState}
        onPrepareMeetings={prepareAskMeetingsArchive}
        onOpenMeeting={async (meetingId, focus) => {
          const foundInMem = meetings.find((m) => m.id === meetingId);
          if (foundInMem) {
            handleOpenMeetingItem(foundInMem, focus);
            setShowAskMeetingsDrawer(false);
            return;
          }
          if (sessionIdRef.current && sessionIdRef.current === meetingId) {
            openLiveRoom(meetingId);
            setShowAskMeetingsDrawer(false);
            return;
          }
          // Fallback fetch from Firestore/backend store if referenced meeting is older or only stored server-side
          let fetched: MeetingRecord | null = null;
          if (currentUser && db) {
            fetched = await fetchMeetingByIdFromFirestore(currentUser.uid, meetingId).catch(
              () => null
            );
          }
          if (!fetched) {
            const apiRes = await fetchMeetingByIdApi(meetingId).catch(() => null);
            fetched = apiRes?.meeting || null;
          }
          if (fetched) {
            handleOpenMeetingItem(fetched, focus);
            setShowAskMeetingsDrawer(false);
          }
        }}
        onStartMeeting={openStartMeetingPopup}
      />

      {/* START NEW MEETING MODAL */}
      <StartMeetingModal
        isOpen={showStartModal}
        initialTitle={launchTitle}
        defaultSource={defaultCaptureSource}
        defaultMicDeviceId={defaultMicDeviceId}
        busySource={launchBusySource}
        errorMessage={launchError}
        pendingTabStep={pendingTabStep}
        onConfirmPendingTabAllowMic={handleConfirmPendingTabAllowMic}
        onConfirmPendingTabOnly={handleConfirmPendingTabOnly}
        onRetryPendingTabMicCheck={handleRetryPendingTabMicCheck}
        onCancelPendingTabStep={handleCancelPendingTabStep}
        onClose={() => {
          if (launchBusySource === null) {
            clearPendingTabCapture(true);
            setPendingTabStep(null);
            setShowStartModal(false);
          }
        }}
        onClearError={() => setLaunchError("")}
        onStartTabCapture={handleStartTabCapture}
        onStartMicCapture={handleStartMicCapture}
      />

      {/* REAL CRYPTOGRAPHIC SHARE READ-ONLY LINK MODAL */}
      {showShareModal && selectedMeeting && (
        <div className="fixed inset-0 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="rounded-xl max-w-md w-full p-6 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Share2 className="w-4 h-4 text-indigo-500" />
                <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                  Share Read-Only Meeting Notes
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowShareModal(false)}
                className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {shareError && (
              <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs">
                {shareError}
              </div>
            )}

            {selectedMeeting.shareEnabled && selectedMeeting.shareToken ? (
              <>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  Read-only sharing is active. Anyone with this link can view the summary, decisions, action items, and transcript. You can revoke access at any time.
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={`${window.location.origin}/shared/${selectedMeeting.shareToken}`}
                    className="w-full text-xs px-3 py-2 border border-zinc-200 dark:border-zinc-800 rounded-lg font-mono bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(
                        `${window.location.origin}/shared/${selectedMeeting.shareToken}`
                      );
                      setShareLinkCopied(true);
                    }}
                    className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 shrink-0"
                  >
                    {shareLinkCopied ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{shareLinkCopied ? "Copied" : "Copy"}</span>
                  </button>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-zinc-100 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedMeeting.shareToken) {
                        setShowShareModal(false);
                        window.history.pushState(
                          {},
                          "",
                          `/shared/${selectedMeeting.shareToken}`
                        );
                        setSharedRouteToken(selectedMeeting.shareToken);
                      }
                    }}
                    className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Shared Page</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRevokeShare(selectedMeeting.id)}
                    disabled={shareBusy}
                    className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium"
                  >
                    {shareBusy ? "Revoking..." : "Revoke Share Link"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  This meeting is currently private to your account. Generate a unique cryptographic read-only link to share the notes safely.
                </p>
                <button
                  type="button"
                  onClick={() => handleEnableShare(selectedMeeting)}
                  disabled={shareBusy}
                  className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-2"
                >
                  {shareBusy ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Generating Link...</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Create Read-Only Share Link</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <VinxaApp />
    </ErrorBoundary>
  );
}
