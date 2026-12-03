import React, { useState, useEffect, useRef } from "react";
import {
  Mic,
  Video as VideoIcon,
  Share2,
  FileText,
  Search,
  Users,
  Clock,
  CheckCircle2,
  AlertCircle,
  Download,
  Copy,
  Trash2,
  ArrowLeft,
  Send,
  Plus,
  Shield,
  Settings,
  ChevronRight,
  ChevronDown,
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
  BookUser,
  Bell,
  FileCheck,
  Sliders,
  Menu,
  HelpCircle,
  Monitor
} from "lucide-react";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential
} from "firebase/auth";
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot
} from "firebase/firestore";
import { logEvent } from "firebase/analytics";
import {
  auth,
  db,
  googleProvider,
  getFirebaseAnalytics,
  OperationType,
  handleFirestoreError
} from "./firebase";
import { SpeakerPill } from "./components/SpeakerPill";
import { SummarySkeleton } from "./components/SummarySkeleton";
import { BrandMark } from "./components/BrandMark";
import { FloatingAssistant } from "./components/FloatingAssistant";
import { AskMeetingsDrawer } from "./components/AskMeetingsDrawer";
import { LandingPage } from "./components/LandingPage";
import { StartMeetingModal } from "./components/StartMeetingModal";
import { LiveMeetingStudio } from "./components/LiveMeetingStudio";
import {
  AudioCapturePipeline,
  MeetingCaptureSocket,
  acquireMicrophoneStream,
  acquireTabAudioStream,
  type AcquiredCaptureStream,
  type WsConnectionState
} from "./services/meetingCaptureClient";
import type {
  ActionItem,
  CaptureSource,
  LiveIntelligence,
  MeetingRecord,
  MeetingSummaryReport,
  ServerWsMessage,
  TranscriptItem
} from "./types/meeting";
import { exportMeetingToPdf } from "./utils/exportMeetingPdf";

interface UserAccount {
  uid: string;
  username: string;
  email: string;
  createdAt: string;
}

interface ContactPerson {
  id: string;
  name: string;
  role: string;
  email: string;
}

const DEFAULT_CONTACTS: ContactPerson[] = [
  { id: "c1", name: "Priya Sharma", role: "Engineering Lead", email: "priya@vinxalive.app" },
  { id: "c2", name: "Alex Chen", role: "Systems Architect", email: "alex@vinxalive.app" },
  { id: "c3", name: "Neha Verma", role: "Product Manager", email: "neha@vinxalive.app" },
  { id: "c4", name: "Rahul Mehta", role: "Product Designer", email: "rahul@vinxalive.app" }
];

const PRESET_MEETINGS: MeetingRecord[] = [
  {
    id: "preset-1",
    title: "Vinxa Live — Architecture & Product Sync",
    date: "2026-12-02 10:30 AM",
    duration: "14:25",
    participants: ["Aditya", "Priya Sharma", "Rahul Mehta", "Neha Verma"],
    transcript: [
      {
        id: "t1",
        speaker: "Neha Verma",
        text: "Good morning team. Let's review the product roadmap for Vinxa Live before our release.",
        timestamp: "10:30:12"
      },
      {
        id: "t2",
        speaker: "Aditya",
        text: "Morning. Secure sign-in and cloud meeting sync are fully operational across sessions.",
        timestamp: "10:30:45"
      },
      {
        id: "t3",
        speaker: "Rahul Mehta",
        text: "The Bento workspace layout and inline speaker renaming keep the review flow super clean.",
        timestamp: "10:31:20"
      },
      {
        id: "t4",
        speaker: "Priya Sharma",
        text: "Automated meeting summarization and structured action extraction are ready for review.",
        timestamp: "10:32:05"
      }
    ],
    summary:
      "Reviewed Vinxa Live account security, real-time transcription pipeline, and cloud meeting persistence.",
    keyTopics: ["Account Security", "Cloud Sync", "Real-Time Transcription", "Speaker Identification"],
    decisions: [
      "Approved email and Google account authentication.",
      "Confirmed cloud persistence for meeting transcripts and summaries."
    ],
    actionItems: [
      { id: "a1", task: "Verify login persistence across sessions", assignee: "Aditya", deadline: "Today, 14:00", completed: true },
      { id: "a2", task: "Prepare product walkthrough script", assignee: "Neha Verma", deadline: "Today, 16:00", completed: false }
    ],
    sentiment: "Productive"
  }
];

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
  // Auth state
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);

  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [showAuthPortal, setShowAuthPortal] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [signupUsername, setSignupUsername] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [signupConfirm, setSignupConfirm] = useState("");
  const [authError, setAuthError] = useState("");

  // Settings Modal (User Info, Preferences, Support)
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"user" | "preferences" | "terms" | null>("user");
  const [showAskMeetingsDrawer, setShowAskMeetingsDrawer] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [exportStatus, setExportStatus] = useState<"" | "pdf" | "md">("");
  const [updateUsername, setUpdateUsername] = useState("");
  const [currentPasswordInput, setCurrentPasswordInput] = useState("");
  const [newPasswordInput, setNewPasswordInput] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [settingsSuccess, setSettingsSuccess] = useState("");
  const [syncNotice, setSyncNotice] = useState("");
  const [autoSummarize, setAutoSummarize] = useState(true);
  const [defaultCaptureSource, setDefaultCaptureSource] = useState<"microphone" | "tab">("microphone");

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem("vinxa_dark_mode");
    return saved ? JSON.parse(saved) : true;
  });

  useEffect(() => {
    localStorage.setItem("vinxa_dark_mode", JSON.stringify(darkMode));
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  // Navigation & View State
  const [currentView, setCurrentView] = useState<
    "dashboard" | "live" | "review" | "history" | "tasks" | "contacts"
  >("dashboard");
  const [meetings, setMeetings] = useState<MeetingRecord[]>(PRESET_MEETINGS);
  const [selectedMeeting, setSelectedMeeting] = useState<MeetingRecord | null>(null);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Contacts & Task Filter State
  const [contacts, setContacts] = useState<ContactPerson[]>(() => {
    const saved = localStorage.getItem("vinxa_contacts");
    return saved ? JSON.parse(saved) : DEFAULT_CONTACTS;
  });
  const [newContactName, setNewContactName] = useState("");
  const [newContactRole, setNewContactRole] = useState("");
  const [newContactEmail, setNewContactEmail] = useState("");
  const [taskFilter, setTaskFilter] = useState<"all" | "open" | "completed">("all");

  useEffect(() => {
    localStorage.setItem("vinxa_contacts", JSON.stringify(contacts));
  }, [contacts]);

  // Start New Meeting Modal & Capture Session State
  const [showStartModal, setShowStartModal] = useState(false);
  const [launchTitle, setLaunchTitle] = useState("");
  const [launchBusySource, setLaunchBusySource] = useState<CaptureSource | null>(null);
  const [launchError, setLaunchError] = useState("");
  const [liveAlert, setLiveAlert] = useState<{ title: string; source: CaptureSource } | null>(null);

  // Live Meeting Studio State
  const [meetingTitle, setMeetingTitle] = useState(
    () => `Team Sync — ${new Date().toLocaleDateString()}`
  );
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [captureSource, setCaptureSource] = useState<CaptureSource>("microphone");
  const [sourceLabel, setSourceLabel] = useState<string>("Microphone");
  const [activeAudioStream, setActiveAudioStream] = useState<MediaStream | null>(null);
  const [liveRmsLevel, setLiveRmsLevel] = useState<number>(0);
  const [wsState, setWsState] = useState<WsConnectionState>("idle");
  const [inFlightChunks, setInFlightChunks] = useState(0);
  const [streamEndedReason, setStreamEndedReason] = useState("");
  const [studioError, setStudioError] = useState("");

  const [speakers, setSpeakers] = useState<string[]>([]);
  const [transcript, setTranscript] = useState<TranscriptItem[]>([]);
  const [liveIntelligence, setLiveIntelligence] = useState<LiveIntelligence>({
    keyPoints: [],
    topics: [],
    decisions: [],
    unresolvedQuestions: [],
    emergingActionItems: [],
    updatedAt: ""
  });

  // Review Report View State
  const [reviewTranscriptView, setReviewTranscriptView] = useState<"chronological" | "by-speaker">(
    "chronological"
  );
  const [reviewSpeakerFilter, setReviewSpeakerFilter] = useState<string>("All");
  const [qaQuestion, setQaQuestion] = useState("");
  const [qaAnswer, setQaAnswer] = useState("");
  const [qaLoading, setQaLoading] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [filterSentiment, setFilterSentiment] = useState("All");
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareLinkCopied, setShareLinkCopied] = useState(false);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pipelineRef = useRef<AudioCapturePipeline | null>(null);
  const socketRef = useRef<MeetingCaptureSocket | null>(null);
  const sessionIdRef = useRef<string>("");
  const lastChunkSeqRef = useRef<number>(0);
  const finalizeResolverRef = useRef<((msg: Extract<ServerWsMessage, { type: "session:finalized" }>) => void) | null>(null);

  const meetingTitleRef = useRef(meetingTitle);
  const captureSourceRef = useRef(captureSource);
  const transcriptRef = useRef(transcript);
  const speakersRef = useRef(speakers);
  const isRecordingRef = useRef(isRecording);
  const isPausedRef = useRef(isPaused);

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
    isRecordingRef.current = isRecording;
  }, [isRecording]);

  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  useEffect(() => {
    if (!liveAlert) return;
    const timeout = setTimeout(() => setLiveAlert(null), 6500);
    return () => clearTimeout(timeout);
  }, [liveAlert]);

  useEffect(() => {
    return () => {
      pipelineRef.current?.stop().catch(() => {});
      socketRef.current?.close();
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        const displayUsername = fbUser.displayName || fbUser.email?.split("@")[0] || "User";
        const formattedCreated = fbUser.metadata.creationTime
          ? new Date(fbUser.metadata.creationTime).toLocaleDateString()
          : new Date().toLocaleDateString();
        const account: UserAccount = {
          uid: fbUser.uid,
          username: displayUsername,
          email: fbUser.email || "",
          createdAt: formattedCreated
        };
        setCurrentUser(account);
        setUpdateUsername(account.username);

        try {
          await setDoc(
            doc(db, "users", fbUser.uid),
            {
              uid: fbUser.uid,
              username: displayUsername,
              email: fbUser.email || "",
              updatedAt: new Date().toISOString()
            },
            { merge: true }
          );
          setSyncNotice("");
        } catch (error) {
          console.warn("Unable to sync profile:", error);
        }
      } else {
        setCurrentUser(null);
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!authReady || !currentUser) {
      setMeetings(PRESET_MEETINGS);
      return;
    }

    const meetingsQuery = query(
      collection(db, "meetings"),
      where("ownerId", "==", currentUser.uid)
    );

    const unsubscribe = onSnapshot(
      meetingsQuery,
      (snapshot) => {
        const docs: (MeetingRecord & { createdAtMs?: number })[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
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
            captureSource: data.captureSource,
            keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints : [],
            unresolvedQuestions: Array.isArray(data.unresolvedQuestions)
              ? data.unresolvedQuestions
              : [],
            uncertainties: Array.isArray(data.uncertainties) ? data.uncertainties : [],
            createdAtMs: typeof data.createdAtMs === "number" ? data.createdAtMs : 0
          };
        });
        docs.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
        setMeetings(docs.length > 0 ? docs : PRESET_MEETINGS);
        setSyncNotice("");
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, "meetings");
        } catch {
          setSyncNotice(
            "Cloud sync is currently restricted for this account. Session changes remain active locally."
          );
        }
      }
    );

    return () => unsubscribe();
  }, [authReady, currentUser]);

  useEffect(() => {
    if (isRecording && !isPaused && !streamEndedReason && !isFinalizing) {
      timerRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } else if (timerRef.current) {
      clearInterval(timerRef.current);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isRecording, isPaused, streamEndedReason, isFinalizing]);

  const formatTime = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  // Auth Handlers
  const formatAuthError = (err: any) => {
    const code = err?.code || "";
    if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") {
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
    if (code === "auth/operation-not-allowed") {
      return "This sign-in method is currently unavailable. Please try Google Sign-In or contact support.";
    }
    if (code === "auth/popup-closed-by-user") {
      return "Sign-in popup was closed before completing.";
    }
    return err?.message || "Authentication failed. Please try again.";
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");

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
      const cred = await createUserWithEmailAndPassword(auth, signupEmail.trim(), signupPassword);
      await updateProfile(cred.user, { displayName: signupUsername.trim() });
      const analytics = getFirebaseAnalytics();
      if (analytics) {
        logEvent(analytics, "sign_up", { method: "email" });
      }
      setCurrentUser({
        uid: cred.user.uid,
        username: signupUsername.trim(),
        email: cred.user.email || signupEmail.trim(),
        createdAt: new Date().toLocaleDateString()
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

  const handleGoogleSignIn = async () => {
    setAuthError("");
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

    if (!currentUser || !auth.currentUser) return;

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
          const credential = EmailAuthProvider.credential(auth.currentUser.email, currentPasswordInput);
          await reauthenticateWithCredential(auth.currentUser, credential);
        }
        await updatePassword(auth.currentUser, newPasswordInput);
      }

      await updateProfile(auth.currentUser, { displayName: updateUsername.trim() });

      try {
        await setDoc(
          doc(db, "users", currentUser.uid),
          {
            uid: currentUser.uid,
            username: updateUsername.trim(),
            email: currentUser.email,
            updatedAt: new Date().toISOString()
          },
          { merge: true }
        );
      } catch (fsErr) {
        try {
          handleFirestoreError(fsErr, OperationType.WRITE, `users/${currentUser.uid}`);
        } catch {
          // Handled gracefully
        }
      }

      setCurrentUser({
        ...currentUser,
        username: updateUsername.trim()
      });
      setSettingsSuccess("Account details updated successfully.");
      setCurrentPasswordInput("");
      setNewPasswordInput("");
    } catch (err: any) {
      setSettingsError(formatAuthError(err));
    }
  };

  const handleLogout = async () => {
    await pipelineRef.current?.stop().catch(() => {});
    pipelineRef.current = null;
    socketRef.current?.close();
    socketRef.current = null;
    setActiveAudioStream(null);
    setIsRecording(false);
    isRecordingRef.current = false;
    setIsPaused(false);
    isPausedRef.current = false;
    await signOut(auth);
    setCurrentUser(null);
    setShowSettingsModal(false);
    setShowAuthPortal(false);
    setCurrentView("dashboard");
  };

  const openSettings = (tab: "user" | "preferences" | "terms" | null = "user") => {
    setSettingsTab(tab);
    setSettingsError("");
    setSettingsSuccess("");
    setShowSettingsModal(true);
    setMobileMenuOpen(false);
  };

  // Start New Meeting Modal & Unified Capture Engine
  const openStartMeetingPopup = (presetTitle?: string) => {
    setLaunchTitle(presetTitle || `Team Sync — ${new Date().toLocaleDateString()}`);
    setLaunchError("");
    setLaunchBusySource(null);
    setShowStartModal(true);
  };

  const handleServerWsMessage = (msg: ServerWsMessage) => {
    if (msg.type === "session:started") {
      setStudioError("");
      return;
    }
    if (msg.type === "session:synced") {
      if (msg.transcript.length > 0) {
        setTranscript(msg.transcript);
        setSpeakers(msg.speakers);
      }
      if (msg.intelligence) {
        setLiveIntelligence(msg.intelligence);
      }
      return;
    }
    if (msg.type === "processing:state") {
      setInFlightChunks(msg.inFlightChunks);
      return;
    }
    if (msg.type === "transcript:append") {
      setTranscript((prev) => {
        const existingIds = new Set(prev.map((item) => item.id));
        const additions = msg.utterances.filter((u) => !existingIds.has(u.id));
        return additions.length > 0 ? [...prev, ...additions] : prev;
      });
      setSpeakers(msg.speakers);
      return;
    }
    if (msg.type === "speakers:updated") {
      setSpeakers(msg.speakers);
      setTranscript(msg.transcript);
      return;
    }
    if (msg.type === "intelligence:update") {
      setLiveIntelligence(msg.intelligence);
      return;
    }
    if (msg.type === "session:finalized") {
      if (finalizeResolverRef.current) {
        const resolve = finalizeResolverRef.current;
        finalizeResolverRef.current = null;
        resolve(msg);
      }
      return;
    }
    if (msg.type === "error") {
      setStudioError(msg.message);
    }
  };

  const attachAudioPipeline = async (acquired: AcquiredCaptureStream, source: CaptureSource) => {
    if (pipelineRef.current) {
      await pipelineRef.current.stop().catch(() => {});
      pipelineRef.current = null;
    }

    setActiveAudioStream(acquired.audioStream);
    setSourceLabel(acquired.sourceLabel);
    setStreamEndedReason("");

    const pipeline = new AudioCapturePipeline({
      acquired,
      onChunk: (chunk) => {
        lastChunkSeqRef.current = chunk.seq;
        socketRef.current?.send({
          type: "audio:chunk",
          sessionId: sessionIdRef.current,
          seq: chunk.seq,
          timestamp: chunk.timestamp,
          mimeType: chunk.mimeType,
          audioBase64: chunk.audioBase64
        });
      },
      onLevel: (rms) => {
        setLiveRmsLevel(rms);
      },
      onStreamEnded: (reason) => {
        setStreamEndedReason(reason);
        setActiveAudioStream(null);
        setLiveRmsLevel(0);
        const timeStr = new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit"
        });
        setTranscript((prev) => [
          ...prev,
          {
            id: "sys-end-" + Date.now(),
            speaker: "System",
            text:
              source === "tab"
                ? "Browser tab audio sharing ended. Re-share tab audio or click Stop Meeting to finalize notes."
                : "Microphone input disconnected.",
            timestamp: timeStr,
            isSystemNote: true
          }
        ]);
      }
    });

    await pipeline.start();
    pipelineRef.current = pipeline;
  };

  const beginLiveSessionWithStream = async (
    title: string,
    source: CaptureSource,
    acquired: AcquiredCaptureStream
  ) => {
    // Clean up any leftover session
    await pipelineRef.current?.stop().catch(() => {});
    socketRef.current?.close();

    const sessionId = `session-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    sessionIdRef.current = sessionId;
    lastChunkSeqRef.current = 0;

    setMeetingTitle(title);
    meetingTitleRef.current = title;
    setCaptureSource(source);
    captureSourceRef.current = source;
    setSpeakers([]);
    speakersRef.current = [];
    setTranscript([]);
    transcriptRef.current = [];
    setLiveIntelligence({
      keyPoints: [],
      topics: [],
      decisions: [],
      unresolvedQuestions: [],
      emergingActionItems: [],
      updatedAt: ""
    });
    setInFlightChunks(0);
    setRecordingSeconds(0);
    setIsPaused(false);
    isPausedRef.current = false;
    setIsMicMuted(false);
    setIsFinalizing(false);
    setStudioError("");
    setStreamEndedReason("");

    const socket = new MeetingCaptureSocket({
      sessionId,
      getSyncPayload: () => ({
        title: meetingTitleRef.current,
        source: captureSourceRef.current,
        transcript: transcriptRef.current,
        speakers: speakersRef.current,
        lastSeq: lastChunkSeqRef.current
      }),
      onMessage: handleServerWsMessage,
      onStateChange: setWsState
    });
    socketRef.current = socket;
    socket.connect();

    await attachAudioPipeline(acquired, source);

    setIsRecording(true);
    isRecordingRef.current = true;
    setShowStartModal(false);
    setLiveAlert({ title, source });
    setCurrentView("live");
  };

  const handleStartTabCapture = async (title: string) => {
    setLaunchBusySource("tab");
    setLaunchError("");
    try {
      const acquired = await acquireTabAudioStream();
      await beginLiveSessionWithStream(title, "tab", acquired);
    } catch (err: any) {
      setLaunchError(err?.message || "Unable to start browser tab audio capture.");
    } finally {
      setLaunchBusySource(null);
    }
  };

  const handleStartMicCapture = async (
    title: string,
    deviceId?: string,
    _deviceLabel?: string
  ) => {
    setLaunchBusySource("microphone");
    setLaunchError("");
    try {
      const acquired = await acquireMicrophoneStream(deviceId);
      await beginLiveSessionWithStream(title, "microphone", acquired);
    } catch (err: any) {
      setLaunchError(err?.message || "Unable to start microphone capture.");
    } finally {
      setLaunchBusySource(null);
    }
  };

  const handleReshareTabAudio = async () => {
    setStudioError("");
    try {
      const acquired = await acquireTabAudioStream();
      await attachAudioPipeline(acquired, "tab");
      setIsPaused(false);
      isPausedRef.current = false;
    } catch (err: any) {
      setStudioError(err?.message || "Could not re-share browser tab audio.");
    }
  };

  const handleTogglePause = () => {
    const next = !isPaused;
    setIsPaused(next);
    isPausedRef.current = next;
    pipelineRef.current?.setPaused(next);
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
      title: nextTitle
    });
  };

  const handleAddManualUtterance = (speaker: string, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const utterance: TranscriptItem = {
      id: "note-" + Date.now(),
      speaker,
      text: clean,
      timestamp: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      })
    };
    setTranscript((prev) => [...prev, utterance]);
    if (!speakers.includes(speaker)) {
      setSpeakers((prev) => [...prev, speaker]);
    }
    socketRef.current?.send({
      type: "manual:utterance",
      sessionId: sessionIdRef.current,
      utterance
    });
  };

  // Inline Speaker Renaming (Live Studio + Review)
  const handleRenameLiveSpeaker = (
    itemId: string,
    oldName: string,
    newName: string,
    scope: "all" | "single"
  ) => {
    const cleanNew = newName.trim();
    if (!cleanNew || cleanNew === oldName) return;

    setTranscript((prev) =>
      prev.map((item) => {
        if (scope === "all" ? item.speaker === oldName : item.id === itemId) {
          return { ...item, speaker: cleanNew };
        }
        return item;
      })
    );
    if (scope === "all") {
      setSpeakers((prev) => Array.from(new Set(prev.map((s) => (s === oldName ? cleanNew : s)))));
    } else if (!speakers.includes(cleanNew)) {
      setSpeakers((prev) => [...prev, cleanNew]);
    }

    socketRef.current?.send({
      type: "speaker:rename",
      sessionId: sessionIdRef.current,
      oldName,
      newName: cleanNew,
      scope,
      itemId: scope === "single" ? itemId : undefined
    });
  };

  const handleRenameReviewSpeaker = async (
    itemId: string,
    oldName: string,
    newName: string,
    scope: "all" | "single"
  ) => {
    if (!selectedMeeting) return;
    const cleanNew = newName.trim();
    if (!cleanNew || cleanNew === oldName) return;

    const updatedTranscript = selectedMeeting.transcript.map((item) => {
      if (scope === "all" ? item.speaker === oldName : item.id === itemId) {
        return { ...item, speaker: cleanNew };
      }
      return item;
    });
    const updatedParticipants =
      scope === "all"
        ? Array.from(
            new Set(
              selectedMeeting.participants.map((p) => (p === oldName ? cleanNew : p))
            )
          )
        : Array.from(new Set([...selectedMeeting.participants, cleanNew]));

    const updatedMeeting: MeetingRecord = {
      ...selectedMeeting,
      transcript: updatedTranscript,
      participants: updatedParticipants
    };

    setSelectedMeeting(updatedMeeting);
    setMeetings((prev) => prev.map((m) => (m.id === updatedMeeting.id ? updatedMeeting : m)));

    if (currentUser && updatedMeeting.id !== "preset-1") {
      try {
        await updateDoc(doc(db, "meetings", updatedMeeting.id), {
          transcript: updatedTranscript,
          participants: updatedParticipants
        });
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.UPDATE, `meetings/${updatedMeeting.id}`);
        } catch {
          setSyncNotice("Speaker updated locally. Cloud sync is currently restricted.");
        }
      }
    }
  };

  const handleStopLiveMeeting = async () => {
    if (isFinalizing) return;
    setIsFinalizing(true);
    setIsRecording(false);
    isRecordingRef.current = false;
    setIsPaused(false);
    isPausedRef.current = false;
    setLiveAlert(null);

    // 1. Stop audio tracks & flush remaining buffered audio to WS
    await pipelineRef.current?.stop().catch(() => {});
    pipelineRef.current = null;
    setActiveAudioStream(null);
    setLiveRmsLevel(0);

    const finalDuration = formatTime(recordingSeconds);
    const activeSource = captureSourceRef.current;
    const activeTitle = meetingTitleRef.current.trim() || "Untitled Meeting";

    // 2. Ask server WebSocket session to drain remaining audio chunks & finalize report
    let finalTranscript = [...transcriptRef.current];
    let finalSpeakers = [...speakersRef.current];
    let finalReport: MeetingSummaryReport | null = null;

    if (socketRef.current && (socketRef.current.isOpen() || wsState === "connected")) {
      const wsResult = await new Promise<
        Extract<ServerWsMessage, { type: "session:finalized" }> | null
      >((resolve) => {
        const timeout = setTimeout(() => {
          finalizeResolverRef.current = null;
          resolve(null);
        }, 25000);

        finalizeResolverRef.current = (msg) => {
          clearTimeout(timeout);
          resolve(msg);
        };

        socketRef.current?.send({
          type: "session:stop",
          sessionId: sessionIdRef.current,
          autoSummarize
        });
      });

      if (wsResult) {
        finalTranscript = wsResult.transcript;
        finalSpeakers = wsResult.speakers;
        finalReport = wsResult.report;
      }
    }

    socketRef.current?.close();
    socketRef.current = null;
    setWsState("idle");
    setInFlightChunks(0);

    // HTTP fallback finalization if WS didn't respond and transcript has spoken turns
    if (!finalReport && autoSummarize && finalTranscript.some((t) => !t.isSystemNote)) {
      try {
        const res = await fetch("/api/gemini/summarize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: activeTitle,
            transcript: finalTranscript,
            participants: finalSpeakers
          })
        });
        const data = await res.json();
        if (res.ok) {
          finalReport = data as MeetingSummaryReport;
        } else {
          finalReport = {
            summary: `Summary could not be generated: ${data?.error || "Server error."}`,
            keyTopics: liveIntelligence.topics,
            keyPoints: liveIntelligence.keyPoints,
            decisions: liveIntelligence.decisions,
            unresolvedQuestions: liveIntelligence.unresolvedQuestions,
            actionItems: liveIntelligence.emergingActionItems,
            uncertainties: [data?.error || "Summary generation failed."],
            sentiment: "Informational"
          };
        }
      } catch (err: any) {
        finalReport = {
          summary: `Summary could not be generated: ${err?.message || "Network error."}`,
          keyTopics: liveIntelligence.topics,
          keyPoints: liveIntelligence.keyPoints,
          decisions: liveIntelligence.decisions,
          unresolvedQuestions: liveIntelligence.unresolvedQuestions,
          actionItems: liveIntelligence.emergingActionItems,
          uncertainties: ["Unable to reach summary endpoint."],
          sentiment: "Informational"
        };
      }
    }

    if (!finalReport) {
      finalReport = {
        summary: finalTranscript.some((t) => !t.isSystemNote)
          ? "Session captured. Auto-summarization was disabled."
          : "No spoken audio was detected during this recording session.",
        keyTopics: liveIntelligence.topics,
        keyPoints: liveIntelligence.keyPoints,
        decisions: liveIntelligence.decisions,
        unresolvedQuestions: liveIntelligence.unresolvedQuestions,
        actionItems: liveIntelligence.emergingActionItems,
        uncertainties: finalTranscript.some((t) => !t.isSystemNote)
          ? []
          : ["No spoken audio captured; decisions and action items could not be extracted."],
        sentiment: "Informational"
      };
    }

    const derivedSpeakers =
      finalSpeakers.length > 0
        ? finalSpeakers
        : Array.from(
            new Set(finalTranscript.filter((t) => !t.isSystemNote).map((t) => t.speaker))
          );

    const newRecord: MeetingRecord = {
      id: "meeting-" + Date.now(),
      title: activeTitle,
      date: new Date().toLocaleString(),
      duration: finalDuration,
      participants: derivedSpeakers,
      transcript: finalTranscript,
      summary: finalReport.summary,
      keyTopics: finalReport.keyTopics || [],
      keyPoints: finalReport.keyPoints || [],
      decisions: finalReport.decisions || [],
      unresolvedQuestions: finalReport.unresolvedQuestions || [],
      uncertainties: finalReport.uncertainties || [],
      actionItems: (finalReport.actionItems || []).map((item, idx) => ({
        id: "act-" + idx + "-" + Date.now(),
        task: item.task,
        assignee: item.assignee || "Unassigned (not specified)",
        deadline: item.deadline || "Not specified",
        completed: false,
        uncertain: Boolean(item.uncertain)
      })),
      sentiment: finalReport.sentiment || "Productive",
      captureSource: activeSource
    };

    setIsFinalizing(false);
    setIsSummarizing(false);
    setReviewTranscriptView("chronological");
    setReviewSpeakerFilter("All");
    setSelectedMeeting(newRecord);
    setCurrentView("review");

    if (currentUser) {
      try {
        await setDoc(doc(db, "meetings", newRecord.id), {
          ...newRecord,
          ownerId: currentUser.uid,
          createdAtMs: Date.now()
        });
        const analytics = getFirebaseAnalytics();
        if (analytics) {
          logEvent(analytics, "meeting_saved", { duration_seconds: recordingSeconds });
        }
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.CREATE, `meetings/${newRecord.id}`);
        } catch {
          setSyncNotice(
            "Meeting saved for this session. Cloud sync requires write permissions."
          );
        }
      }
    }

    setMeetings((prev) => {
      const withoutPreset = prev.filter((m) => m.id !== "preset-1");
      return [newRecord, ...withoutPreset];
    });
  };

  const handleAddContact = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContactName.trim()) return;
    const contact: ContactPerson = {
      id: "c-" + Date.now(),
      name: newContactName.trim(),
      role: newContactRole.trim() || "Collaborator",
      email: newContactEmail.trim() || "member@vinxalive.app"
    };
    setContacts((prev) => [contact, ...prev]);
    setNewContactName("");
    setNewContactRole("");
    setNewContactEmail("");
  };

  const handleDeleteContact = (id: string) => {
    setContacts((prev) => prev.filter((c) => c.id !== id));
  };

  const toggleActionItem = async (meetingId: string, actionId: string) => {
    const target =
      meetings.find((m) => m.id === meetingId) ||
      (selectedMeeting?.id === meetingId ? selectedMeeting : null);
    if (!target) return;

    const updatedItems = target.actionItems.map((item) =>
      item.id === actionId ? { ...item, completed: !item.completed } : item
    );
    const updatedMeeting = { ...target, actionItems: updatedItems };

    if (selectedMeeting?.id === meetingId) {
      setSelectedMeeting(updatedMeeting);
    }
    setMeetings((prev) => prev.map((m) => (m.id === meetingId ? updatedMeeting : m)));

    if (currentUser && meetingId !== "preset-1") {
      try {
        await updateDoc(doc(db, "meetings", meetingId), {
          actionItems: updatedItems
        });
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.UPDATE, `meetings/${meetingId}`);
        } catch {
          // Handled gracefully
        }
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

    const speakerSections = Array.from(bySpeaker.entries())
      .map(
        ([spk, entries]) =>
          `### ${spk} (${entries.length} turns)\n${entries
            .map((e) => `- [${e.timestamp}] ${e.text}`)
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
            `- [${a.completed ? "x" : " "}] ${a.task} (@${a.assignee} · Deadline: ${a.deadline}${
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
    ? meeting.transcript.map((t) => `[${t.timestamp}] **${t.speaker}:** ${t.text}`).join("\n\n")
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

  const handleExportPdf = (meeting: MeetingRecord) => {
    exportMeetingToPdf(meeting);
    setExportStatus("pdf");
    setTimeout(() => setExportStatus(""), 2500);
  };

  const handleDeleteMeeting = async (id: string) => {
    if (currentUser && id !== "preset-1") {
      try {
        await deleteDoc(doc(db, "meetings", id));
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.DELETE, `meetings/${id}`);
        } catch {
          setSyncNotice("Unable to delete from cloud storage.");
        }
      }
    }
    setMeetings((prev) => prev.filter((m) => m.id !== id));
    setConfirmDeleteId(null);
    if (selectedMeeting?.id === id) {
      setSelectedMeeting(null);
      setCurrentView("dashboard");
    }
  };

  const handleAskMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qaQuestion.trim() || !selectedMeeting) return;

    setQaLoading(true);
    setQaAnswer("");
    try {
      const res = await fetch("/api/gemini/qa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: qaQuestion,
          transcript: selectedMeeting.transcript,
          summary: selectedMeeting.summary
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setQaAnswer(data?.error || "Unable to answer question right now.");
      } else {
        setQaAnswer(data.answer || "No response received.");
      }
    } catch {
      setQaAnswer("Unable to reach meeting search service.");
    } finally {
      setQaLoading(false);
    }
  };

  const filteredMeetings = meetings.filter((m) => {
    const matchesSearch =
      m.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.summary.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.participants.some((p) => p.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesSentiment = filterSentiment === "All" || m.sentiment === filterSentiment;
    return matchesSearch && matchesSentiment;
  });

  const allActionItems = meetings.flatMap((m) =>
    m.actionItems.map((act) => ({ ...act, meetingId: m.id, meetingTitle: m.title }))
  );
  const completedTasksCount = allActionItems.filter((a) => a.completed).length;
  const openTasksCount = allActionItems.length - completedTasksCount;
  const filteredActionItems = allActionItems.filter((item) => {
    if (taskFilter === "open") return !item.completed;
    if (taskFilter === "completed") return item.completed;
    return true;
  });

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
    if (!showAuthPortal) {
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
        <div className="max-w-md w-full mb-3">
          <button
            type="button"
            onClick={() => {
              setAuthError("");
              setShowAuthPortal(false);
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to overview</span>
          </button>
        </div>
        <div className="max-w-md w-full bg-white dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800/90 rounded-xl p-7 space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <BrandMark className="w-8 h-8 shrink-0" />
              <div>
                <h1 className="text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                  Vinxa Live
                </h1>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Live Meeting & Notes Workspace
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
              }}
              className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                authMode === "login"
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

          {authError && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-300 rounded-lg text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{authError}</span>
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
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                  <input
                    type="password"
                    placeholder="Enter password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-medium rounded-lg text-sm transition-colors"
              >
                {authBusy ? "Signing in..." : "Sign In"}
              </button>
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
                    placeholder="Aditya Gupta"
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
                    type="password"
                    placeholder="Create password"
                    value={signupPassword}
                    onChange={(e) => setSignupPassword(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                  <input
                    type="password"
                    placeholder="Confirm password"
                    value={signupConfirm}
                    onChange={(e) => setSignupConfirm(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={authBusy}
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
            disabled={authBusy}
            className="w-full py-2.5 bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 disabled:opacity-60 text-zinc-800 dark:text-zinc-200 font-medium rounded-lg text-sm border border-zinc-200 dark:border-zinc-800 transition-colors flex items-center justify-center gap-2"
          >
            <Shield className="w-4 h-4 text-indigo-500" />
            <span>Continue with Google</span>
          </button>

          <p className="text-[11px] text-center text-zinc-500 dark:text-zinc-500 pt-2 border-t border-zinc-200 dark:border-zinc-800/80">
            Encrypted workspace with automatic cloud backup
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 flex selection:bg-indigo-500 selection:text-white">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-60 shrink-0 flex-col border-r border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#0D0D10] no-print">
        <div className="h-14 px-4 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center">
          <button
            type="button"
            onClick={() => setCurrentView("dashboard")}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <BrandMark className="w-7 h-7 shrink-0" />
            <span className="font-semibold text-sm tracking-tight text-zinc-900 dark:text-zinc-100">
              Vinxa Live
            </span>
          </button>
        </div>

        <div className="p-3 flex-1 space-y-1">
          <button
            type="button"
            onClick={() => setCurrentView("dashboard")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              currentView === "dashboard"
                ? "bg-zinc-100 dark:bg-zinc-800/90 text-zinc-900 dark:text-zinc-100"
                : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/70 dark:hover:bg-zinc-900 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            <LayoutGrid className="w-4 h-4 shrink-0" />
            <span>Dashboard</span>
          </button>

          <button
            type="button"
            onClick={() => setCurrentView("history")}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              currentView === "history"
                ? "bg-zinc-100 dark:bg-zinc-800/90 text-zinc-900 dark:text-zinc-100"
                : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/70 dark:hover:bg-zinc-900 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <History className="w-4 h-4 shrink-0" />
              <span>Meetings</span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-zinc-400">
              {meetings.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCurrentView("tasks")}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              currentView === "tasks"
                ? "bg-zinc-100 dark:bg-zinc-800/90 text-zinc-900 dark:text-zinc-100"
                : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/70 dark:hover:bg-zinc-900 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <ListChecks className="w-4 h-4 shrink-0" />
              <span>Action Items</span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-zinc-400">
              {openTasksCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCurrentView("contacts")}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              currentView === "contacts"
                ? "bg-zinc-100 dark:bg-zinc-800/90 text-zinc-900 dark:text-zinc-100"
                : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/70 dark:hover:bg-zinc-900 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <BookUser className="w-4 h-4 shrink-0" />
              <span>Contacts</span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-zinc-400">
              {contacts.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowAskMeetingsDrawer(true)}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              showAskMeetingsDrawer
                ? "bg-indigo-600/10 text-indigo-600 dark:text-indigo-400"
                : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/70 dark:hover:bg-zinc-900 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <MessageSquare className="w-4 h-4 shrink-0" />
              <span>Ask Meetings</span>
            </span>
          </button>

          {isRecording && (
            <button
              type="button"
              onClick={() => setCurrentView("live")}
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
        </div>

        <div className="p-3 border-t border-zinc-200 dark:border-zinc-800/80 space-y-2">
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
              onClick={() => openSettings(null)}
              className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
              title="Settings"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Settings</span>
            </button>
            <button
              type="button"
              onClick={() => setDarkMode(!darkMode)}
              className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
              title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
              aria-label="Toggle color theme"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-rose-500 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
              title="Sign Out"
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
          {/* Left: Brand on mobile/tablet & Desktop Workspace Nav Links */}
          <div className="flex items-center gap-5 min-w-0">
            <button
              type="button"
              onClick={() => {
                setCurrentView("dashboard");
                setMobileMenuOpen(false);
              }}
              className="lg:hidden flex items-center gap-2 shrink-0 whitespace-nowrap"
            >
              <BrandMark className="w-7 h-7 shrink-0" />
              <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                Vinxa Live
              </span>
            </button>

            {/* Desktop Breadcrumb */}
            <div className="hidden lg:flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
              <button
                type="button"
                onClick={() => setCurrentView("dashboard")}
                className="hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              >
                Workspace
              </button>
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                {currentView === "dashboard"
                  ? "Dashboard"
                  : currentView === "history"
                  ? "Meetings"
                  : currentView === "tasks"
                  ? "Action Items"
                  : currentView === "contacts"
                  ? "Contacts"
                  : currentView === "live"
                  ? meetingTitle
                  : selectedMeeting?.title || "Meeting Review"}
              </span>
            </div>

            {/* Tablet Compact Nav */}
            <nav className="hidden md:flex lg:hidden items-center gap-2 text-xs font-medium">
              <button
                type="button"
                onClick={() => setCurrentView("dashboard")}
                className={`px-2.5 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  currentView === "dashboard"
                    ? "text-zinc-900 dark:text-zinc-100 bg-zinc-100 dark:bg-zinc-800/80"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                }`}
              >
                Dashboard
              </button>
              <button
                type="button"
                onClick={() => setCurrentView("history")}
                className={`px-2.5 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  currentView === "history"
                    ? "text-zinc-900 dark:text-zinc-100 bg-zinc-100 dark:bg-zinc-800/80"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                }`}
              >
                Meetings
              </button>
              <button
                type="button"
                onClick={() => setCurrentView("tasks")}
                className={`px-2.5 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  currentView === "tasks"
                    ? "text-zinc-900 dark:text-zinc-100 bg-zinc-100 dark:bg-zinc-800/80"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                }`}
              >
                Action Items
              </button>
              <button
                type="button"
                onClick={() => setCurrentView("contacts")}
                className={`px-2.5 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  currentView === "contacts"
                    ? "text-zinc-900 dark:text-zinc-100 bg-zinc-100 dark:bg-zinc-800/80"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                }`}
              >
                Contacts
              </button>
              <button
                type="button"
                onClick={() => setShowAskMeetingsDrawer(true)}
                className={`px-2.5 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  showAskMeetingsDrawer
                    ? "text-indigo-600 dark:text-indigo-400 bg-indigo-500/10"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Ask Meetings</span>
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openSettings("user")}
              className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors whitespace-nowrap"
              title="Account & Workspace Settings"
            >
              <span className="w-5 h-5 rounded-md bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-[11px] font-semibold">
                {currentUser.username.charAt(0).toUpperCase()}
              </span>
              <span className="max-w-[120px] truncate">{currentUser.username}</span>
            </button>

            <button
              type="button"
              onClick={() => openSettings("preferences")}
              className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
              title="Workspace Settings"
              aria-label="Open Settings"
            >
              <Settings className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setDarkMode(!darkMode)}
              className="hidden sm:inline-flex lg:hidden p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400"
              aria-label="Toggle theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {isRecording ? (
              <button
                type="button"
                onClick={() => {
                  setCurrentView("live");
                  setMobileMenuOpen(false);
                }}
                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <span>Live</span>
                <span className="font-mono tabular-nums">{formatTime(recordingSeconds)}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  openStartMeetingPopup();
                }}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <VideoIcon className="w-3.5 h-3.5" />
                <span className="hidden xs:inline sm:inline">Start New Meeting</span>
                <span className="sm:hidden">New</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="md:hidden p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#0D0D10] px-4 py-3 space-y-1.5 no-print">
            <button
              type="button"
              onClick={() => {
                setCurrentView("dashboard");
                setMobileMenuOpen(false);
              }}
              className={`w-full min-h-[44px] px-3 rounded-lg flex items-center justify-between text-xs font-medium ${
                currentView === "dashboard"
                  ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                  : "text-zinc-600 dark:text-zinc-400"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <LayoutGrid className="w-4 h-4" />
                <span>Dashboard</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => {
                setCurrentView("history");
                setMobileMenuOpen(false);
              }}
              className={`w-full min-h-[44px] px-3 rounded-lg flex items-center justify-between text-xs font-medium ${
                currentView === "history"
                  ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                  : "text-zinc-600 dark:text-zinc-400"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <History className="w-4 h-4" />
                <span>Meetings</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-zinc-400">{meetings.length}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCurrentView("tasks");
                setMobileMenuOpen(false);
              }}
              className={`w-full min-h-[44px] px-3 rounded-lg flex items-center justify-between text-xs font-medium ${
                currentView === "tasks"
                  ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                  : "text-zinc-600 dark:text-zinc-400"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <ListChecks className="w-4 h-4" />
                <span>Action Items</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-zinc-400">{openTasksCount}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCurrentView("contacts");
                setMobileMenuOpen(false);
              }}
              className={`w-full min-h-[44px] px-3 rounded-lg flex items-center justify-between text-xs font-medium ${
                currentView === "contacts"
                  ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                  : "text-zinc-600 dark:text-zinc-400"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <BookUser className="w-4 h-4" />
                <span>Contacts</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-zinc-400">{contacts.length}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setShowAskMeetingsDrawer(true);
              }}
              className="w-full min-h-[44px] px-3 rounded-lg flex items-center justify-between text-xs font-medium text-indigo-600 dark:text-indigo-400"
            >
              <span className="flex items-center gap-2.5">
                <MessageSquare className="w-4 h-4" />
                <span>Ask Your Meetings</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 opacity-60" />
            </button>

            <div className="pt-2 mt-2 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                  {currentUser.username}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                  {currentUser.email}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setDarkMode(!darkMode)}
                  className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400"
                  aria-label="Toggle theme"
                >
                  {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="px-3 py-2 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-medium flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Workspace Viewport */}
        <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 flex flex-col">
          {/* Live Meeting Started Alert Banner */}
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
                    Capturing via {liveAlert.source === "tab" ? "Browser Tab Audio" : "Microphone"}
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

          {/* 1. USER WORKSPACE DASHBOARD VIEW */}
          {currentView === "dashboard" && (
            <div className="space-y-4">
              {/* Personal Welcome & Quick Launch Header */}
              <section className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div className="space-y-1.5 max-w-2xl">
                  <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    {new Date().toLocaleDateString(undefined, {
                      weekday: "long",
                      month: "short",
                      day: "numeric",
                      year: "numeric"
                    })}
                  </p>
                  <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 [text-wrap:balance]">
                    Welcome back, {currentUser.username}
                  </h1>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Start a live meeting room, follow up on your open action items, or search across saved notes.
                  </p>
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
                    <span>Ask Meetings</span>
                  </button>
                </div>
              </section>

              {/* 4-Column Personal Workspace Overview Strip */}
              <section className="grid grid-cols-2 lg:grid-cols-4 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800/80 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setCurrentView("history")}
                  className="p-4 sm:p-5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/40 transition-colors"
                >
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Saved Meetings</p>
                  <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                    {meetings.length}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                    {meetings.reduce((sum, m) => sum + m.transcript.length, 0)} utterances recorded
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setCurrentView("tasks")}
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
                  onClick={() => setCurrentView("contacts")}
                  className="p-4 sm:p-5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/40 transition-colors"
                >
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Team Contacts</p>
                  <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                    {contacts.length}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Saved in team directory
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => openSettings("preferences")}
                  className="p-4 sm:p-5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/40 transition-colors"
                >
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Default Capture</p>
                  <p className="mt-1 text-lg sm:text-xl font-semibold text-zinc-900 dark:text-zinc-100 capitalize">
                    {defaultCaptureSource === "microphone" ? "Microphone" : "Browser Tab"}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Auto-summary {autoSummarize ? "enabled" : "off"}
                  </p>
                </button>
              </section>

              {/* Main Workspace Bento Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* Recent Meetings (7 cols) */}
                <section className="lg:col-span-7 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col">
                  <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
                      <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        Recent Meetings
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCurrentView("history")}
                      className="text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 flex items-center gap-1 whitespace-nowrap"
                    >
                      <span>All Meetings</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {meetings.length === 0 ? (
                    <div className="p-10 text-center space-y-3">
                      <VideoIcon className="w-7 h-7 text-zinc-400 mx-auto" />
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        No meetings recorded yet. Start your first conference to capture notes.
                      </p>
                      <button
                        type="button"
                        onClick={() => openStartMeetingPopup()}
                        className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium"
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
                              onClick={() => {
                                setSelectedMeeting(meeting);
                                setCurrentView("review");
                              }}
                              className="text-left text-sm font-semibold text-zinc-900 dark:text-zinc-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors line-clamp-1"
                            >
                              {meeting.title}
                            </button>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                                {meeting.duration}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleExportPdf(meeting)}
                                className="px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                                title="Export meeting PDF"
                              >
                                PDF
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                            <span className="font-mono tabular-nums">{meeting.date}</span>
                            <span aria-hidden="true">·</span>
                            <span>{meeting.sentiment}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {meeting.participants.length} speakers
                            </span>
                          </div>

                          <p
                            onClick={() => {
                              setSelectedMeeting(meeting);
                              setCurrentView("review");
                            }}
                            className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2 cursor-pointer"
                          >
                            {meeting.summary}
                          </p>

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {meeting.participants.slice(0, 4).map((p, idx) => (
                              <SpeakerPill key={idx} speaker={p} editable={false} />
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Right Column: Action Queue + Quick Connect Team (5 cols) */}
                <div className="lg:col-span-5 space-y-4">
                  <section className="rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col">
                    <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <ListChecks className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
                        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          Your Action Queue
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCurrentView("tasks")}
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
                          No action items yet. Start a conference to track tasks automatically.
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                        {allActionItems.slice(0, 5).map((act) => (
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
                                <p
                                  className={`text-xs font-medium leading-snug ${
                                    act.completed
                                      ? "line-through text-zinc-400 dark:text-zinc-500"
                                      : "text-zinc-900 dark:text-zinc-100"
                                  }`}
                                >
                                  {act.task}
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                                  <span>@{act.assignee}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">{act.deadline}</span>
                                </div>
                              </div>
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                const m = meetings.find((item) => item.id === act.meetingId);
                                if (m) {
                                  setSelectedMeeting(m);
                                  setCurrentView("review");
                                }
                              }}
                              className="text-[11px] font-medium text-zinc-500 hover:text-indigo-600 dark:hover:text-indigo-400 whitespace-nowrap shrink-0 pt-0.5"
                            >
                              Open
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Quick Connect Team */}
                  <section className="rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col">
                    <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
                        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          Quick Connect
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCurrentView("contacts")}
                        className="text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 flex items-center gap-1 whitespace-nowrap"
                      >
                        <span>Directory</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                      {contacts.slice(0, 4).map((person) => (
                        <div
                          key={person.id}
                          className="px-5 py-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                              {person.name}
                            </p>
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                              {person.role}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => openStartMeetingPopup(`1:1 with ${person.name}`)}
                            className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap shrink-0"
                          >
                            Meet Now
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              </div>
            </div>
          )}

          {/* 2. UNIFIED LIVE MEETING STUDIO */}
          {currentView === "live" && (
            <LiveMeetingStudio
              meetingTitle={meetingTitle}
              onChangeTitle={handleTitleChangeInStudio}
              captureSource={captureSource}
              sourceLabel={sourceLabel}
              activeStream={activeAudioStream}
              liveRmsLevel={liveRmsLevel}
              isRecording={isRecording}
              isPaused={isPaused}
              isMuted={isMicMuted}
              isFinalizing={isFinalizing}
              streamEndedReason={streamEndedReason}
              recordingSeconds={recordingSeconds}
              wsState={wsState}
              inFlightChunks={inFlightChunks}
              studioError={studioError}
              speakers={speakers}
              transcript={transcript}
              intelligence={liveIntelligence}
              onTogglePause={handleTogglePause}
              onToggleMute={handleToggleMute}
              onReshareTab={handleReshareTabAudio}
              onStopMeeting={handleStopLiveMeeting}
              onRenameSpeaker={handleRenameLiveSpeaker}
              onAddManualUtterance={handleAddManualUtterance}
            />
          )}

          {/* 3. POST-MEETING REPORT & REVIEW VIEW */}
          {currentView === "review" && selectedMeeting && (
            <div className="space-y-4 print-container">
              {/* Top Action Bar */}
              <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-wrap items-center justify-between gap-3 no-print">
                <button
                  type="button"
                  onClick={() => setCurrentView("dashboard")}
                  className="flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Dashboard</span>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowShareModal(true);
                      setShareLinkCopied(false);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Share Read-Only</span>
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
                  <button
                    type="button"
                    onClick={() => handleExportPdf(selectedMeeting)}
                    disabled={isSummarizing}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {exportStatus === "pdf" ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    <span>{exportStatus === "pdf" ? "PDF Exported" : "Export PDF"}</span>
                  </button>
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
                  </div>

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
                        <span className="font-medium text-zinc-700 dark:text-zinc-300">Topics:</span>
                        {selectedMeeting.keyTopics.map((topic, idx) => (
                          <React.Fragment key={idx}>
                            {idx > 0 && <span aria-hidden="true">·</span>}
                            <span>{topic}</span>
                          </React.Fragment>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Decisions, Action Items & Deadlines Grid */}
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
                      <div className="flex items-center gap-2 border-b border-zinc-100 dark:border-zinc-800/80 pb-3">
                        <ListChecks className="w-4 h-4 text-indigo-500" />
                        <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                          Action Items &amp; Deadlines
                        </h3>
                      </div>
                      {selectedMeeting.actionItems.length === 0 ? (
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 italic py-2">
                          No action items were identified in the transcript.
                        </p>
                      ) : (
                        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                          {selectedMeeting.actionItems.map((act) => (
                            <li key={act.id} className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-2.5 text-xs">
                              <input
                                type="checkbox"
                                checked={act.completed}
                                onChange={() => toggleActionItem(selectedMeeting.id, act.id)}
                                className="mt-0.5 h-4 w-4 text-indigo-600 rounded border-zinc-300 dark:border-zinc-700 focus:ring-indigo-500 no-print"
                              />
                              <div className="min-w-0 flex-1">
                                <p
                                  className={`font-medium ${
                                    act.completed
                                      ? "line-through text-zinc-400"
                                      : "text-zinc-900 dark:text-zinc-100"
                                  }`}
                                >
                                  {act.task}
                                </p>
                                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                                  <span>@{act.assignee}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">{act.deadline}</span>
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
                          ))}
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
                                  <span className="text-amber-500 font-semibold shrink-0">?</span>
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
                    {qaLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    <span>Ask</span>
                  </button>
                </form>
                {qaAnswer && (
                  <div className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                    {qaAnswer}
                  </div>
                )}
              </div>

              {/* Full Transcript & Speaker-Wise Conversation View */}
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

                  <div className="flex items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 no-print">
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
                            reviewSpeakerFilter === "All" || t.speaker === reviewSpeakerFilter
                        )
                        .map((t) => (
                          <div key={t.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <SpeakerPill
                                speaker={t.speaker}
                                editable={!t.isSystemNote}
                                onRename={(oldName, newName, scope) =>
                                  handleRenameReviewSpeaker(t.id, oldName, newName, scope)
                                }
                              />
                              <span className="text-zinc-400 font-mono tabular-nums text-[11px]">
                                {t.timestamp}
                              </span>
                            </div>
                            <p className="text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                              {t.text}
                            </p>
                          </div>
                        ))}
                    </div>
                  </>
                ) : (
                  <div className="space-y-4 max-h-[480px] overflow-y-auto pr-1">
                    {Array.from(
                      selectedMeeting.transcript
                        .filter((t) => !t.isSystemNote)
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
                          {entries.map((entry) => (
                            <li
                              key={entry.id}
                              className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed flex items-start gap-2.5"
                            >
                              <span className="font-mono tabular-nums text-[11px] text-zinc-400 shrink-0 mt-0.5">
                                {entry.timestamp}
                              </span>
                              <span>{entry.text}</span>
                            </li>
                          ))}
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
                    Search transcripts, filter by tone, and review saved meeting notes.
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
                    placeholder="Search meetings by title, speaker, or keyword..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-white dark:bg-[#111114] text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-x-auto">
                  {["All", "Productive", "Strategic", "Technical", "Casual"].map((sent) => (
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
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredMeetings.length === 0 ? (
                  <div className="col-span-2 p-12 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] text-center space-y-2">
                    <FileText className="w-8 h-8 text-zinc-400 mx-auto" />
                    <p className="font-medium text-sm text-zinc-700 dark:text-zinc-300">
                      No meetings match your search.
                    </p>
                  </div>
                ) : (
                  filteredMeetings.map((meeting) => (
                    <div
                      key={meeting.id}
                      className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col justify-between gap-4 group"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                          <span>{meeting.sentiment}</span>
                          <span className="font-mono tabular-nums">{meeting.duration}</span>
                        </div>
                        <h3
                          onClick={() => {
                            setSelectedMeeting(meeting);
                            setCurrentView("review");
                          }}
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
                          <button
                            type="button"
                            onClick={() => handleExportPdf(meeting)}
                            className="px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1"
                            title="Export full meeting report as PDF"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>PDF</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedMeeting(meeting);
                              setCurrentView("review");
                            }}
                            className="px-3 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-800 dark:text-zinc-200"
                          >
                            Open Notes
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
            </div>
          )}

          {/* 5. ACTION ITEMS VIEW */}
          {currentView === "tasks" && (
            <div className="space-y-4">
              <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                    Action Items
                  </h1>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Track follow-ups and owner deadlines across all recorded meetings.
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
                  filteredActionItems.map((act) => (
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
                          <p
                            className={`text-sm font-medium ${
                              act.completed
                                ? "line-through text-zinc-400 dark:text-zinc-500"
                                : "text-zinc-900 dark:text-zinc-100"
                            }`}
                          >
                            {act.task}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                            <span>@{act.assignee}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{act.deadline}</span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{act.meetingTitle}</span>
                          </div>
                        </div>
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          const m = meetings.find((item) => item.id === act.meetingId);
                          if (m) {
                            setSelectedMeeting(m);
                            setCurrentView("review");
                          }
                        }}
                        className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
                      >
                        Open Note
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 6. CONTACTS DIRECTORY VIEW */}
          {currentView === "contacts" && (
            <div className="space-y-4">
              <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                    Contacts
                  </h1>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Team members saved here help organize meeting participants and action item assignees.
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

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <form
                  onSubmit={handleAddContact}
                  className="lg:col-span-4 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-3"
                >
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Add Contact
                  </h2>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Name
                    </label>
                    <input
                      type="text"
                      placeholder="e.g., Samira Kapoor"
                      value={newContactName}
                      onChange={(e) => setNewContactName(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Role
                    </label>
                    <input
                      type="text"
                      placeholder="e.g., Design Lead"
                      value={newContactRole}
                      onChange={(e) => setNewContactRole(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Email
                    </label>
                    <input
                      type="email"
                      placeholder="e.g., samira@company.com"
                      value={newContactEmail}
                      onChange={(e) => setNewContactEmail(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium"
                  >
                    Save Contact
                  </button>
                </form>

                <div className="lg:col-span-8 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
                  {contacts.map((person) => (
                    <div
                      key={person.id}
                      className="px-5 py-4 flex items-center justify-between gap-4"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <SpeakerPill speaker={person.name} editable={false} />
                          <span className="text-xs text-zinc-500 dark:text-zinc-400">
                            {person.role}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                          {person.email}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openStartMeetingPopup(`1:1 with ${person.name}`)}
                          className="px-3 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-800 dark:text-zinc-200"
                        >
                          Meet Now
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteContact(person.id)}
                          className="p-1.5 text-zinc-400 hover:text-rose-500 transition-colors"
                          title="Remove contact"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </main>

        {/* WORKSPACE FOOTER */}
        <footer className="border-t border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#0D0D10] px-4 sm:px-6 py-5 mt-8 no-print">
          <div className="max-w-[1280px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500 dark:text-zinc-400">
            <div className="flex items-center gap-2.5">
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">Vinxa Live</span>
              <span aria-hidden="true">·</span>
              <span>Signed in as {currentUser.username}</span>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => setCurrentView("dashboard")}
                className="hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              >
                Dashboard
              </button>
              <button
                type="button"
                onClick={() => setCurrentView("history")}
                className="hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              >
                Meetings
              </button>
              <button
                type="button"
                onClick={() => setCurrentView("tasks")}
                className="hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              >
                Action Items
              </button>
              <button
                type="button"
                onClick={() => openSettings("preferences")}
                className="hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              >
                Preferences
              </button>
              <button
                type="button"
                onClick={() => openSettings("user")}
                className="hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              >
                Account
              </button>
            </div>
          </div>
        </footer>
      </div>

      {/* ASK YOUR MEETINGS DRAWER */}
      <AskMeetingsDrawer
        isOpen={showAskMeetingsDrawer}
        onClose={() => setShowAskMeetingsDrawer(false)}
        meetings={meetings}
        onOpenMeeting={(meetingId) => {
          const found = meetings.find((m) => m.id === meetingId);
          if (found) {
            setSelectedMeeting(found);
            setCurrentView("review");
            setShowAskMeetingsDrawer(false);
          }
        }}
        onStartMeeting={openStartMeetingPopup}
      />

      {/* FLOATING MOVABLE AI ASSISTANT */}
      <FloatingAssistant
        context={{
          activeView: currentView,
          meetingTitle:
            currentView === "live"
              ? meetingTitle
              : selectedMeeting?.title,
          participants:
            currentView === "live"
              ? speakers
              : selectedMeeting?.participants,
          summary:
            currentView === "live"
              ? liveIntelligence.keyPoints.join(" · ")
              : selectedMeeting?.summary,
          actionItems: selectedMeeting?.actionItems,
          transcript:
            currentView === "live"
              ? transcript
              : selectedMeeting?.transcript
        }}
      />

      {/* START NEW MEETING MODAL (Browser Tab Audio vs Microphone) */}
      <StartMeetingModal
        isOpen={showStartModal}
        initialTitle={launchTitle}
        defaultSource={defaultCaptureSource}
        busySource={launchBusySource}
        errorMessage={launchError}
        onClose={() => {
          if (launchBusySource === null) setShowStartModal(false);
        }}
        onClearError={() => setLaunchError("")}
        onStartTabCapture={handleStartTabCapture}
        onStartMicCapture={handleStartMicCapture}
      />

      {/* WEBSITE & ACCOUNT SETTINGS MODAL (Aligned Column-Wise Options -> Single Open Box) */}
      {showSettingsModal && currentUser && (
        <div className="fixed inset-0 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="rounded-xl max-w-lg w-full border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden flex flex-col max-h-[88vh] shadow-2xl">
            <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Settings className="w-4 h-4 text-indigo-500 shrink-0" />
                <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                  Workspace Settings
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                aria-label="Close settings"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Column-Wise Settings Options */}
            <div className="p-5 overflow-y-auto flex flex-col gap-2.5">
              {/* Option 1: User Info */}
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden bg-zinc-50/50 dark:bg-zinc-900/40">
                <button
                  type="button"
                  onClick={() => setSettingsTab((prev) => (prev === "user" ? null : "user"))}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors"
                  aria-expanded={settingsTab === "user"}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span className="w-9 h-9 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 flex items-center justify-center text-indigo-500 shrink-0">
                      <User className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-tight">
                        User Info
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                        Profile details, display name, password & sign out
                      </p>
                    </div>
                  </div>
                  {settingsTab === "user" ? (
                    <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
                  )}
                </button>

                {settingsTab === "user" && (
                  <div className="p-4 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-4">
                    <div className="px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 grid grid-cols-[1fr_auto] items-center gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {currentUser.username}
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                          {currentUser.email}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                        Joined {currentUser.createdAt}
                      </span>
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
                            className="w-full h-9 text-xs px-3 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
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

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                            Current Password
                          </label>
                          <input
                            type="password"
                            placeholder="Required for changes"
                            value={currentPasswordInput}
                            onChange={(e) => setCurrentPasswordInput(e.target.value)}
                            className="w-full h-9 text-xs px-3 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                            New Password
                          </label>
                          <input
                            type="password"
                            placeholder="Optional (min 6 chars)"
                            value={newPasswordInput}
                            onChange={(e) => setNewPasswordInput(e.target.value)}
                            className="w-full h-9 text-xs px-3 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                        <button
                          type="button"
                          onClick={handleLogout}
                          className="h-9 px-3.5 rounded-lg text-xs font-medium border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>Sign Out</span>
                        </button>
                        <button
                          type="submit"
                          className="h-9 px-5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium whitespace-nowrap shrink-0"
                        >
                          Save Changes
                        </button>
                      </div>
                    </form>
                  </div>
                )}
              </div>

              {/* Option 2: Preferences */}
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden bg-zinc-50/50 dark:bg-zinc-900/40">
                <button
                  type="button"
                  onClick={() => setSettingsTab((prev) => (prev === "preferences" ? null : "preferences"))}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors"
                  aria-expanded={settingsTab === "preferences"}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span className="w-9 h-9 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 flex items-center justify-center text-indigo-500 shrink-0">
                      <Sliders className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-tight">
                        Workspace Preferences
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                        Appearance theme, auto-summary & default audio source
                      </p>
                    </div>
                  </div>
                  {settingsTab === "preferences" ? (
                    <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
                  )}
                </button>

                {settingsTab === "preferences" && (
                  <div className="p-4 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
                    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800 text-xs">
                      <div className="px-3.5 py-3 grid grid-cols-[1fr_auto] items-center gap-4">
                        <div className="min-w-0">
                          <p className="font-medium text-zinc-900 dark:text-zinc-100">Appearance</p>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            Switch light and dark themes
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDarkMode(!darkMode)}
                          className="w-28 h-8 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 font-medium flex items-center justify-center gap-1.5 shrink-0"
                        >
                          {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                          <span>{darkMode ? "Dark" : "Light"}</span>
                        </button>
                      </div>

                      <div className="px-3.5 py-3 grid grid-cols-[1fr_auto] items-center gap-4">
                        <div className="min-w-0">
                          <p className="font-medium text-zinc-900 dark:text-zinc-100">
                            Auto-Summary
                          </p>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            Summarize notes when meeting ends
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAutoSummarize(!autoSummarize)}
                          className={`w-28 h-8 rounded-md border text-xs font-medium flex items-center justify-center shrink-0 ${
                            autoSummarize
                              ? "border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
                              : "border-zinc-200 dark:border-zinc-800 text-zinc-500"
                          }`}
                        >
                          {autoSummarize ? "Enabled" : "Disabled"}
                        </button>
                      </div>

                      <div className="px-3.5 py-3 grid grid-cols-[1fr_auto] items-center gap-4">
                        <div className="min-w-0">
                          <p className="font-medium text-zinc-900 dark:text-zinc-100">
                            Default Audio
                          </p>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            Capture source for new meetings
                          </p>
                        </div>
                        <select
                          value={defaultCaptureSource}
                          onChange={(e) => setDefaultCaptureSource(e.target.value as "microphone" | "tab")}
                          className="w-28 h-8 px-2 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 text-xs shrink-0"
                        >
                          <option value="microphone">Microphone</option>
                          <option value="tab">Browser Tab</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Option 4: Terms & Support */}
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden bg-zinc-50/50 dark:bg-zinc-900/40">
                <button
                  type="button"
                  onClick={() => setSettingsTab((prev) => (prev === "terms" ? null : "terms"))}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors"
                  aria-expanded={settingsTab === "terms"}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span className="w-9 h-9 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 flex items-center justify-center text-indigo-500 shrink-0">
                      <FileCheck className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-tight">
                        Terms & Support
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                        Participant recording consent & website help contact
                      </p>
                    </div>
                  </div>
                  {settingsTab === "terms" ? (
                    <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
                  )}
                </button>

                {settingsTab === "terms" && (
                  <div className="p-4 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-3 text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                    <div className="space-y-1">
                      <p className="font-semibold text-zinc-900 dark:text-zinc-100">
                        Terms of Service
                      </p>
                      <p>
                        By using Vinxa Live, you confirm that you have consent from all meeting participants before recording, capturing, or transcribing sessions.
                      </p>
                    </div>
                    <div className="space-y-1 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                      <p className="font-semibold text-zinc-900 dark:text-zinc-100">
                        Support & Contact
                      </p>
                      <p>
                        Need help with your workspace, account recovery, or meeting exports? Reach our team at support@vinxalive.app.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}


      {/* SHAREABLE READ-ONLY LINK MODAL */}
      {showShareModal && selectedMeeting && (
        <div className="fixed inset-0 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="rounded-xl max-w-md w-full p-6 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Share2 className="w-4 h-4 text-indigo-500" />
                <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                  Share Read-Only Link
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
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Anyone with this link can view the summary, decisions, and transcript.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={`${window.location.origin}/meeting/${selectedMeeting.id}`}
                className="w-full text-xs px-3 py-2 border border-zinc-200 dark:border-zinc-800 rounded-lg font-mono bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300"
              />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(`${window.location.origin}/meeting/${selectedMeeting.id}`);
                  setShareLinkCopied(true);
                }}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 shrink-0"
              >
                {shareLinkCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{shareLinkCopied ? "Copied" : "Copy"}</span>
              </button>
            </div>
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
