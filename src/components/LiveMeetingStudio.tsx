import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  CheckCircle2,
  Clock,
  FileText,
  HelpCircle,
  Languages,
  ListChecks,
  Mic,
  MicOff,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  Square,
  Star,
  Trash2,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import { AudioWaveformBar } from "./AudioWaveformBar";
import { SpeakerPill } from "./SpeakerPill";
import type { WsConnectionState } from "../services/meetingCaptureClient";
import type {
  CaptureSource,
  CaptureSourcesSnapshot,
  DetectedParticipant,
  InterimTranscriptState,
  LiveIntelligence,
  RecordingLifecycleState,
  SourceTrackState,
  SpeakerIdentificationSource,
  TranscriptItem,
} from "../types/meeting";

interface LiveMeetingStudioProps {
  meetingTitle: string;
  onChangeTitle: (title: string) => void;
  captureSource: CaptureSource;
  sourceLabel: string;
  captureSources?: CaptureSourcesSnapshot;
  hasActiveAudio: boolean;
  spectrumBins: number[];
  liveRmsLevel: number;
  recordingState: RecordingLifecycleState;
  isMuted: boolean;
  streamEndedReason: string;
  interruptionReason?: string;
  recordingSeconds: number;
  wsState: WsConnectionState;
  wsReconnectAttempt: number;
  inFlightChunks: number;
  studioError: string;
  speakers: string[];
  transcript: TranscriptItem[];
  interimTranscript: InterimTranscriptState | null;
  intelligence: LiveIntelligence;
  detectedRoster?: DetectedParticipant[];
  meetingPlatform?: string;
  detectedParticipantCount?: number;
  activeVisualSpeaker?: string;
  liveIntelligenceLoading?: boolean;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onReshareTab: () => void;
  onRetryWs: () => void;
  onStopMeeting: () => void;
  onRenameSpeaker: (
    itemId: string,
    oldName: string,
    newName: string,
    scope: "all" | "single"
  ) => void;
  onToggleHighlight: (itemId: string, highlighted: boolean) => void;
  onAddManualUtterance: (speaker: string, text: string) => void;
  onResumeAudio?: () => void;
  onConnectMic?: () => Promise<void>;
  onScanTabParticipants?: () => void;
  onAddParticipantName?: (name: string) => void;
  onDeleteRoom?: () => void;
}

function formatDuration(totalSecs: number): string {
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  if (hrs > 0) {
    return `${hrs.toString().padStart(2, "0")}:${mins
      .toString()
      .padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  }
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

export const LiveMeetingStudio: React.FC<LiveMeetingStudioProps> = ({
  meetingTitle,
  onChangeTitle,
  captureSource,
  sourceLabel,
  captureSources,
  hasActiveAudio,
  spectrumBins,
  liveRmsLevel,
  recordingState,
  isMuted,
  streamEndedReason,
  interruptionReason,
  recordingSeconds,
  wsState,
  wsReconnectAttempt,
  inFlightChunks,
  studioError,
  speakers,
  transcript,
  interimTranscript,
  intelligence,
  detectedRoster = [],
  meetingPlatform = "",
  detectedParticipantCount = 0,
  activeVisualSpeaker = "",
  liveIntelligenceLoading = false,
  onTogglePause,
  onToggleMute,
  onReshareTab,
  onRetryWs,
  onStopMeeting,
  onRenameSpeaker,
  onToggleHighlight,
  onAddManualUtterance,
  onResumeAudio,
  onConnectMic,
  onScanTabParticipants,
  onAddParticipantName,
  onDeleteRoom,
}) => {
  const [manualText, setManualText] = useState("");
  const [manualSpeaker, setManualSpeaker] = useState("");
  const [newParticipantName, setNewParticipantName] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [confirmDeleteRoom, setConfirmDeleteRoom] = useState(false);
  const [connectingMicBusy, setConnectingMicBusy] = useState(false);
  const [scanningTabBusy, setScanningTabBusy] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<
    "participants" | "transcript" | "intelligence"
  >("transcript");
  const [transcriptDisplayMode, setTranscriptDisplayMode] = useState<
    "both" | "original" | "english"
  >("both");
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const isPaused = recordingState === "paused";
  const isFinalizing =
    recordingState === "stopping" || recordingState === "processing";
  const isActivelyRecording =
    recordingState === "recording" ||
    recordingState === "reconnecting" ||
    recordingState === "connecting";

  const spokenTranscript = transcript.filter((t) => !t.isSystemNote);
  const lastSpokenItem = spokenTranscript[spokenTranscript.length - 1];
  const activeSpeakerName = lastSpokenItem?.speaker || "";
  const isSoundActive = !isPaused && !isMuted && hasActiveAudio && liveRmsLevel >= 0.0028;

  const formatTrackState = (state: SourceTrackState | undefined, requested: boolean): string => {
    if (!requested) return "Not Used";
    switch (state) {
      case "active":
        return "Active";
      case "paused":
        return "Paused";
      case "muted":
        return "Muted";
      case "denied":
        return "Denied";
      case "revoked":
        return "Revoked";
      case "unavailable":
        return "Unavailable";
      case "disconnected":
        return "Disconnected";
      case "requesting":
        return "Requesting";
      default:
        return "Off";
    }
  };

  const trackStateClasses = (state: SourceTrackState | undefined, requested: boolean): string => {
    if (!requested) {
      return "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 text-zinc-500 dark:text-zinc-400";
    }
    switch (state) {
      case "active":
        return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
      case "paused":
      case "muted":
      case "requesting":
        return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
      case "denied":
      case "revoked":
      case "unavailable":
      case "disconnected":
        return "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300";
      default:
        return "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400";
    }
  };

  const effectiveTabState: SourceTrackState =
    captureSource !== "tab"
      ? "off"
      : captureSources?.tab.state || (isPaused ? "paused" : hasActiveAudio ? "active" : "off");

  const effectiveMicState: SourceTrackState =
    captureSources?.microphone.state ||
    (captureSource === "microphone"
      ? isPaused
        ? "paused"
        : isMuted
        ? "muted"
        : hasActiveAudio
        ? "active"
        : "off"
      : "off");

  const isCombinedRecording = Boolean(
    captureSource === "tab" &&
      captureSources?.combinedActive &&
      effectiveTabState === "active" &&
      effectiveMicState === "active" &&
      hasActiveAudio &&
      !isPaused &&
      !isMuted
  );

  const micAttachedForMute =
    captureSource === "microphone" ||
    effectiveMicState === "active" ||
    effectiveMicState === "muted";

  const waveformMuted =
    captureSource === "microphone"
      ? isMuted
      : effectiveTabState !== "active" && isMuted;

  const handleConnectMicClick = async () => {
    if (!onConnectMic || connectingMicBusy) return;
    setConnectingMicBusy(true);
    try {
      await onConnectMic();
    } finally {
      setConnectingMicBusy(false);
    }
  };

  useEffect(() => {
    if (!manualSpeaker && speakers.length > 0) {
      setManualSpeaker(speakers[0]);
    }
  }, [speakers, manualSpeaker]);

  useEffect(() => {
    if (!autoScroll || !scrollContainerRef.current) return;
    const el = scrollContainerRef.current;
    el.scrollTop = el.scrollHeight;
  }, [transcript.length, interimTranscript?.text, inFlightChunks, autoScroll]);

  const handleTranscriptScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAutoScroll(distanceFromBottom < 48);
  };

  const jumpToLatest = () => {
    if (!scrollContainerRef.current) return;
    scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    setAutoScroll(true);
  };

  const handleSubmitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = manualText.trim();
    if (!clean) return;
    onAddManualUtterance(manualSpeaker || speakers[0] || "Speaker 1", clean);
    setManualText("");
  };

  const speakerCounts = spokenTranscript.reduce<Record<string, number>>((acc, item) => {
    acc[item.speaker] = (acc[item.speaker] || 0) + 1;
    return acc;
  }, {});

  const formatIdentitySourceLabel = (
    source?: SpeakerIdentificationSource
  ): string => {
    switch (source) {
      case "mic":
        return "You · Mic";
      case "tab_visual":
        return meetingPlatform && meetingPlatform !== "Unknown"
          ? meetingPlatform
          : "Tab Screen";
      case "voice_match":
        return "Voice Match";
      case "self_intro":
        return "Self-Intro";
      case "manual":
        return "Named";
      default:
        return "";
    }
  };

  const rosterByName = new Map<string, DetectedParticipant>();
  for (const participant of detectedRoster) {
    if (participant?.name) {
      rosterByName.set(participant.name.toLowerCase(), participant);
    }
  }

  const orderedParticipantNames: string[] = [];
  const seenParticipantKeys = new Set<string>();
  for (const name of speakers) {
    const key = name.toLowerCase();
    if (name && name !== "Uncertain Speaker" && !seenParticipantKeys.has(key)) {
      seenParticipantKeys.add(key);
      orderedParticipantNames.push(name);
    }
  }
  for (const participant of detectedRoster) {
    const key = participant.name.toLowerCase();
    if (participant.name && !seenParticipantKeys.has(key)) {
      seenParticipantKeys.add(key);
      orderedParticipantNames.push(participant.name);
    }
  }

  const totalDetectedParticipants = Math.max(
    orderedParticipantNames.length,
    detectedParticipantCount
  );

  const handleScanTabClick = () => {
    if (!onScanTabParticipants || scanningTabBusy) return;
    setScanningTabBusy(true);
    onScanTabParticipants();
    setTimeout(() => setScanningTabBusy(false), 1200);
  };

  const handleAddParticipantSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newParticipantName.trim();
    if (!clean || !onAddParticipantName) return;
    onAddParticipantName(clean);
    setNewParticipantName("");
  };

  const statusBadge = (() => {
    switch (recordingState) {
      case "requesting_permission":
        return {
          label: "Requesting Access",
          classes: "border-indigo-500/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
          dot: "bg-indigo-500",
        };
      case "connecting":
        return {
          label: "Connecting",
          classes: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
          dot: "bg-amber-500",
        };
      case "reconnecting":
        return {
          label: `Reconnecting (${wsReconnectAttempt})...`,
          classes: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
          dot: "bg-amber-500",
        };
      case "paused":
        return {
          label: "Paused",
          classes: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
          dot: "bg-amber-500",
        };
      case "stopping":
        return {
          label: "Stopping",
          classes: "border-indigo-500/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
          dot: "bg-indigo-500",
        };
      case "processing":
        return {
          label: "Processing Notes",
          classes: "border-indigo-500/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
          dot: "bg-indigo-500",
        };
      case "completed":
        return {
          label: "Completed",
          classes: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
          dot: "bg-emerald-500",
        };
      case "error":
        return {
          label: streamEndedReason ? "Source Ended" : "Stream Error",
          classes: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
          dot: "bg-rose-500",
        };
      case "recording":
        return {
          label: "Recording",
          classes: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
          dot: "bg-rose-500",
        };
      default:
        return {
          label: "Idle",
          classes: "border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300",
          dot: "bg-zinc-400",
        };
    }
  })();

  return (
    <div className="flex-1 flex flex-col gap-4">
      {/* Unified Studio Top Bar */}
      <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium whitespace-nowrap shrink-0 ${statusBadge.classes}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${statusBadge.dot}`} />
            <span>{statusBadge.label}</span>
          </span>

          <input
            type="text"
            value={meetingTitle}
            onChange={(e) => onChangeTitle(e.target.value)}
            disabled={isFinalizing}
            aria-label="Meeting title"
            className="flex-1 min-w-[180px] max-w-md px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-sm font-semibold text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
          />

          <div className="flex flex-wrap items-center gap-1.5">
            <div
              title={
                captureSource === "tab"
                  ? `Tab Audio (${captureSources?.tab.label || "Browser Tab"}): ${formatTrackState(effectiveTabState, true)}`
                  : "Tab sharing is not requested in Microphone-only mode"
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs whitespace-nowrap max-w-[200px] ${trackStateClasses(
                effectiveTabState,
                captureSource === "tab"
              )}`}
            >
              <Monitor className="w-3.5 h-3.5 shrink-0" />
              <span className="font-medium truncate">
                Tab:{" "}
                {captureSource === "tab"
                  ? formatTrackState(effectiveTabState, true)
                  : "Off"}
              </span>
            </div>

            <div
              title={`Microphone (${captureSources?.microphone.label || sourceLabel || "Microphone"}): ${formatTrackState(effectiveMicState, true)}`}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs whitespace-nowrap max-w-[220px] ${trackStateClasses(
                effectiveMicState,
                true
              )}`}
            >
              {effectiveMicState === "muted" ||
              effectiveMicState === "denied" ||
              effectiveMicState === "revoked" ||
              effectiveMicState === "disconnected" ? (
                <MicOff className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Mic className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="font-medium truncate">
                Mic: {formatTrackState(effectiveMicState, true)}
              </span>
            </div>

            {isCombinedRecording && (
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
                <span>Combined Tab + Mic</span>
              </span>
            )}
          </div>

          <span
            className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap ${
              wsState === "connected"
                ? "text-emerald-600 dark:text-emerald-400"
                : wsState === "reconnecting" || wsState === "connecting" || wsState === "failed"
                ? "text-amber-600 dark:text-amber-400"
                : "text-zinc-500 dark:text-zinc-400"
            }`}
          >
            {wsState === "connected" ? (
              <Wifi className="w-3 h-3" />
            ) : (
              <WifiOff className="w-3 h-3" />
            )}
            <span>
              {wsState === "connected"
                ? "Near-Real-Time Stream"
                : wsState === "reconnecting"
                ? `Reconnecting (${wsReconnectAttempt}) · HTTP Fallback`
                : wsState === "connecting"
                ? "Connecting Stream..."
                : wsState === "failed"
                ? "HTTP Chunked Mode"
                : "Offline"}
            </span>
          </span>
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs font-mono tabular-nums font-medium text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-zinc-400" />
            <span>{formatDuration(recordingSeconds)}</span>
          </div>

          {(streamEndedReason || (!hasActiveAudio && (recordingState === "recording" || recordingState === "paused"))) ? (
            <button
              type="button"
              onClick={onResumeAudio || (captureSource === "tab" ? onReshareTab : undefined)}
              disabled={isFinalizing}
              className="px-3 py-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              {captureSource === "tab" ? (
                <Monitor className="w-3.5 h-3.5" />
              ) : (
                <Mic className="w-3.5 h-3.5" />
              )}
              <span>
                {captureSource === "tab" ? "Re-share Tab Audio" : "Resume Microphone"}
              </span>
            </button>
          ) : (
            <>
              {micAttachedForMute && (
                <button
                  type="button"
                  onClick={onToggleMute}
                  disabled={isFinalizing || Boolean(streamEndedReason)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 ${
                    isMuted
                      ? "bg-rose-600 border-rose-600 text-white"
                      : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  {isMuted ? (
                    <MicOff className="w-3.5 h-3.5" />
                  ) : (
                    <Mic className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {captureSource === "tab"
                      ? isMuted
                        ? "Unmute Mic"
                        : "Mute Mic"
                      : isMuted
                      ? "Unmute"
                      : "Mute"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onTogglePause}
                disabled={isFinalizing || Boolean(streamEndedReason)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 ${
                  isPaused
                    ? "bg-amber-600 border-amber-600 text-white"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                }`}
              >
                {isPaused ? (
                  <Play className="w-3.5 h-3.5" />
                ) : (
                  <Pause className="w-3.5 h-3.5" />
                )}
                <span>{isPaused ? "Resume" : "Pause"}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onStopMeeting}
            disabled={isFinalizing}
            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-medium rounded-lg text-xs transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            {isFinalizing ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>
                  {recordingState === "stopping" ? "Stopping..." : "Processing Notes..."}
                </span>
              </>
            ) : (
              <>
                <Square className="w-3.5 h-3.5 fill-white" />
                <span>Stop Meeting</span>
              </>
            )}
          </button>

          {onDeleteRoom && !isFinalizing && (
            confirmDeleteRoom ? (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteRoom(false);
                    onDeleteRoom();
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium whitespace-nowrap"
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteRoom(false)}
                  className="px-2 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteRoom(true)}
                className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-400 hover:text-rose-500 hover:border-rose-500/30 transition-colors"
                title="Delete live room"
                aria-label="Delete live room"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )
          )}
        </div>
      </div>

      {/* Explicit Recovery Banners */}
      {streamEndedReason && (
        <div
          role="alert"
          className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200 text-xs flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              {streamEndedReason} Your captured transcript is safe.{" "}
              {captureSource === "tab"
                ? "Re-share the meeting tab to continue or click Stop Meeting to finalize notes."
                : "Resume your microphone to continue or click Stop Meeting to finalize notes."}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onResumeAudio || (captureSource === "tab" ? onReshareTab : undefined)}
              className="px-3 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white font-medium whitespace-nowrap flex items-center gap-1.5"
            >
              {captureSource === "tab" ? <Monitor className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              <span>{captureSource === "tab" ? "Re-share Tab" : "Resume Microphone"}</span>
            </button>
            <button
              type="button"
              onClick={onStopMeeting}
              className="px-2.5 py-1 rounded-md border border-amber-600/40 text-amber-900 dark:text-amber-100 font-medium whitespace-nowrap hover:bg-amber-500/20"
            >
              Stop &amp; Save
            </button>
          </div>
        </div>
      )}

      {interruptionReason && !streamEndedReason && (
        <div
          role="status"
          className="p-3.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-800 dark:text-indigo-200 text-xs flex items-center gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{interruptionReason} Capture will resume automatically when your device returns audio focus.</span>
        </div>
      )}

      {studioError ? (
        <div
          role="alert"
          className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{studioError}</span>
          </div>
          {wsState === "failed" && !isFinalizing && (
            <button
              type="button"
              onClick={onRetryWs}
              className="px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Live Stream</span>
            </button>
          )}
        </div>
      ) : wsState === "failed" ? (
        <div
          role="status"
          className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200 text-xs flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              Near-real-time HTTP chunked transcription is active (WebSocket stream unavailable).
            </span>
          </div>
          {!isFinalizing && (
            <button
              type="button"
              onClick={onRetryWs}
              className="px-3 py-1.5 rounded-md border border-amber-600/30 bg-amber-600 hover:bg-amber-500 text-white font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Live Stream</span>
            </button>
          )}
        </div>
      ) : null}

      {/* Mobile Panel Switcher */}
      <div className="lg:hidden grid grid-cols-3 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
        <button
          type="button"
          onClick={() => setMobilePanel("participants")}
          className={`py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
            mobilePanel === "participants"
              ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
              : "text-zinc-500 dark:text-zinc-400"
          }`}
        >
          Participants ({totalDetectedParticipants})
        </button>
        <button
          type="button"
          onClick={() => setMobilePanel("transcript")}
          className={`py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
            mobilePanel === "transcript"
              ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
              : "text-zinc-500 dark:text-zinc-400"
          }`}
        >
          Transcript ({spokenTranscript.length})
        </button>
        <button
          type="button"
          onClick={() => setMobilePanel("intelligence")}
          className={`py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
            mobilePanel === "intelligence"
              ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
              : "text-zinc-500 dark:text-zinc-400"
          }`}
        >
          AI Notes
        </button>
      </div>

      {/* Unified 3-Panel Studio Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 items-stretch min-h-[520px]">
        {/* LEFT PANEL: Participants & Audio Signal */}
        <section
          className={`lg:col-span-3 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col overflow-hidden ${
            mobilePanel === "participants" ? "flex" : "hidden lg:flex"
          }`}
        >
          <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                Participants
              </h3>
              {meetingPlatform && meetingPlatform !== "Unknown" && (
                <span className="text-[10px] font-medium text-indigo-600 dark:text-indigo-400 truncate">
                  · {meetingPlatform}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {captureSource === "tab" &&
                effectiveTabState === "active" &&
                onScanTabParticipants &&
                !isFinalizing && (
                  <button
                    type="button"
                    onClick={handleScanTabClick}
                    title="Scan shared tab screen for participant names"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[10px] font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    <RefreshCw
                      className={`w-2.5 h-2.5 ${scanningTabBusy ? "animate-spin" : ""}`}
                    />
                    <span>Scan Tab</span>
                  </button>
                )}
              <span className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
                {totalDetectedParticipants} detected
              </span>
            </div>
          </div>

          <div className="p-3.5 border-b border-zinc-200 dark:border-zinc-800/80 space-y-2.5">
            <AudioWaveformBar
              source={captureSource}
              isRecording={isActivelyRecording}
              isMuted={waveformMuted}
              isPaused={isPaused}
              hasActiveAudio={hasActiveAudio}
              spectrumBins={spectrumBins}
              liveRmsLevel={liveRmsLevel}
            />

            {/* Separate Live Audio Source Indicators */}
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Monitor className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                    Tab Audio
                  </span>
                </div>
                <span
                  className={`font-medium whitespace-nowrap ${
                    effectiveTabState === "active"
                      ? captureSources?.tab.soundDetected
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-indigo-600 dark:text-indigo-400"
                      : effectiveTabState === "paused"
                      ? "text-amber-600 dark:text-amber-400"
                      : effectiveTabState === "revoked" || effectiveTabState === "disconnected"
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-zinc-400 dark:text-zinc-500"
                  }`}
                >
                  {captureSource !== "tab"
                    ? "Off (Mic Mode)"
                    : effectiveTabState === "active"
                    ? captureSources?.tab.soundDetected
                      ? "Active · Remote Sound"
                      : "Active · Listening"
                    : formatTrackState(effectiveTabState, true)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
                <div className="flex items-center gap-1.5 min-w-0">
                  {effectiveMicState === "muted" ||
                  effectiveMicState === "denied" ||
                  effectiveMicState === "revoked" ||
                  effectiveMicState === "disconnected" ? (
                    <MicOff className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                  ) : (
                    <Mic className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  )}
                  <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                    {captureSources?.microphone.label || (captureSource === "microphone" ? sourceLabel : "Microphone")}
                  </span>
                </div>
                <span
                  className={`font-medium whitespace-nowrap ${
                    effectiveMicState === "active"
                      ? captureSources?.microphone.soundDetected
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-indigo-600 dark:text-indigo-400"
                      : effectiveMicState === "paused" || effectiveMicState === "muted"
                      ? "text-amber-600 dark:text-amber-400"
                      : effectiveMicState === "denied" ||
                        effectiveMicState === "revoked" ||
                        effectiveMicState === "unavailable" ||
                        effectiveMicState === "disconnected"
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-zinc-400 dark:text-zinc-500"
                  }`}
                >
                  {effectiveMicState === "active"
                    ? captureSources?.microphone.soundDetected
                      ? "Active · Voice"
                      : "Active · Listening"
                    : formatTrackState(effectiveMicState, true)}
                </span>
              </div>

              {captureSource === "tab" &&
                effectiveTabState === "active" &&
                effectiveMicState !== "active" &&
                effectiveMicState !== "muted" &&
                effectiveMicState !== "paused" &&
                onConnectMic &&
                !isFinalizing && (
                  <button
                    type="button"
                    onClick={handleConnectMicClick}
                    disabled={connectingMicBusy}
                    className="w-full py-1.5 px-2.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    {connectingMicBusy ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <Mic className="w-3 h-3" />
                    )}
                    <span>
                      {effectiveMicState === "disconnected" || effectiveMicState === "revoked"
                        ? "Reconnect Microphone"
                        : "Add Microphone Voice"}
                    </span>
                  </button>
                )}
            </div>

            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">
              Click any speaker label below or in the transcript to rename across the session.
            </p>
          </div>

          <div className="flex-1 p-3.5 overflow-y-auto space-y-2">
            {orderedParticipantNames.length === 0 ? (
              <div className="py-8 text-center space-y-1.5">
                <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  No speakers detected yet
                </p>
                <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  {captureSource === "tab"
                    ? "Names capture automatically from your Google Meet/Zoom tab and voice."
                    : "Speakers appear automatically as voices are transcribed."}
                </p>
              </div>
            ) : (
              orderedParticipantNames.map((speaker) => {
                const rosterEntry = rosterByName.get(speaker.toLowerCase());
                const turns = speakerCounts[speaker] || 0;
                const matchesVisualSpeaker = Boolean(
                  activeVisualSpeaker &&
                    activeVisualSpeaker.toLowerCase() === speaker.toLowerCase()
                );
                const isLatestSpeaker =
                  (activeSpeakerName === speaker && isSoundActive) ||
                  matchesVisualSpeaker;
                const sourceHint = formatIdentitySourceLabel(rosterEntry?.source);
                return (
                  <div
                    key={speaker}
                    className={`p-2.5 rounded-lg border transition-colors flex items-center justify-between gap-2 ${
                      isLatestSpeaker
                        ? "border-indigo-500/40 bg-indigo-500/[0.06]"
                        : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <SpeakerPill
                          speaker={speaker}
                          editable={!isFinalizing}
                          onRename={(oldName, newName, scope) =>
                            onRenameSpeaker("panel", oldName, newName, scope)
                          }
                        />
                        {sourceHint && (
                          <span className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400 whitespace-nowrap shrink-0">
                            {sourceHint}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
                        {turns} {turns === 1 ? "turn" : "turns"}
                        {isLatestSpeaker ? " · Speaking now" : ""}
                      </p>
                    </div>
                  </div>
                );
              })
            )}

            {onAddParticipantName && !isFinalizing && (
              <form
                onSubmit={handleAddParticipantSubmit}
                className="pt-2 border-t border-zinc-200/80 dark:border-zinc-800 flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={newParticipantName}
                  onChange={(e) => setNewParticipantName(e.target.value)}
                  placeholder="Add participant name..."
                  className="flex-1 min-w-0 px-2.5 py-1 text-[11px] rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
                <button
                  type="submit"
                  disabled={!newParticipantName.trim()}
                  className="px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 text-[11px] font-medium text-zinc-700 dark:text-zinc-200"
                >
                  Add
                </button>
              </form>
            )}
          </div>
        </section>

        {/* CENTER PANEL: Live Transcript */}
        <section
          className={`lg:col-span-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col overflow-hidden ${
            mobilePanel === "transcript" ? "flex" : "hidden lg:flex"
          }`}
        >
          <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                Live Transcript
              </h3>
              <span
                title="Transcribes any spoken language and translates non-English speech to English in real time"
                className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-indigo-500/25 bg-indigo-500/[0.08] text-[10px] font-medium text-indigo-700 dark:text-indigo-300 whitespace-nowrap"
              >
                <Languages className="w-2.5 h-2.5" />
                <span>All Languages · Live EN</span>
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <div
                className="flex items-center gap-0.5 p-0.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-[10px] font-medium"
                role="group"
                aria-label="Transcript language display"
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
                    onClick={() => setTranscriptDisplayMode(mode.id)}
                    className={`px-1.5 py-0.5 rounded transition-colors ${
                      transcriptDisplayMode === mode.id
                        ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs"
                        : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              {inFlightChunks > 0 && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-indigo-600 dark:text-indigo-400 font-medium">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  <span>Transcribing...</span>
                </span>
              )}
              <span className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
                {spokenTranscript.length} lines
              </span>
            </div>
          </div>

          <div
            ref={scrollContainerRef}
            onScroll={handleTranscriptScroll}
            className="flex-1 p-4 overflow-y-auto space-y-3 relative max-h-[540px]"
          >
            {transcript.length === 0 && !interimTranscript ? (
              <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center px-6 space-y-2">
                {captureSource === "tab" ? (
                  <Monitor className="w-7 h-7 text-indigo-500" />
                ) : (
                  <Mic className="w-7 h-7 text-indigo-500" />
                )}
                <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  {captureSource === "tab"
                    ? "Capturing audio from shared browser tab"
                    : "Listening through microphone"}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 max-w-xs leading-relaxed">
                  Speech in any language streams live in under 2 seconds in its original script alongside simultaneous English translation.
                </p>
              </div>
            ) : (
              <>
                {transcript.map((item) => {
                  const originalLine = (item.originalText || item.text || "").trim();
                  const englishLine = (item.englishText || "").trim();
                  const hasTranslation = Boolean(
                    !item.isSystemNote &&
                      englishLine &&
                      originalLine &&
                      englishLine.toLowerCase() !== originalLine.toLowerCase()
                  );
                  return (
                  <div
                    key={item.id}
                    className={`rounded-lg p-3 border ${
                      item.isSystemNote
                        ? "border-zinc-200/80 dark:border-zinc-800/80 bg-zinc-50 dark:bg-zinc-900/40 text-zinc-500 dark:text-zinc-400"
                        : item.highlighted
                        ? "border-amber-500/40 bg-amber-500/[0.06]"
                        : "border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/40 dark:bg-zinc-900/60"
                    } space-y-1.5`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                        <SpeakerPill
                          speaker={item.speaker}
                          editable={!item.isSystemNote && !isFinalizing}
                          onRename={(oldName, newName, scope) =>
                            onRenameSpeaker(item.id, oldName, newName, scope)
                          }
                        />
                        {item.detectedLanguage && !item.isSystemNote && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-indigo-500/25 bg-indigo-500/[0.08] text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                            <Languages className="w-2.5 h-2.5" />
                            <span>{item.detectedLanguage}</span>
                          </span>
                        )}
                        {item.uncertainSpeaker && !item.isSystemNote && (
                          <span
                            title="Overlapping or ambiguous speaker — click speaker label to assign"
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                          >
                            Uncertain speaker
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {!item.isSystemNote && (
                          <button
                            type="button"
                            onClick={() =>
                              onToggleHighlight(item.id, !Boolean(item.highlighted))
                            }
                            disabled={isFinalizing}
                            title={
                              item.highlighted
                                ? "Remove highlight"
                                : "Highlight important moment"
                            }
                            className={`p-0.5 rounded transition-colors ${
                              item.highlighted
                                ? "text-amber-500"
                                : "text-zinc-400 hover:text-amber-500"
                            }`}
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                item.highlighted ? "fill-amber-500" : ""
                              }`}
                            />
                          </button>
                        )}
                        <span className="font-mono tabular-nums text-[11px] text-zinc-400">
                          {item.timestamp}
                        </span>
                      </div>
                    </div>
                    {transcriptDisplayMode === "english" ? (
                      <p className="text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
                        {englishLine || originalLine}
                      </p>
                    ) : transcriptDisplayMode === "original" || !hasTranslation ? (
                      <p className="text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
                        {originalLine}
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        <div>
                          <span className="inline-block text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-0.5">
                            {item.detectedLanguage
                              ? `Original (${item.detectedLanguage})`
                              : "Original"}
                          </span>
                          <p className="text-xs leading-relaxed text-zinc-900 dark:text-zinc-100">
                            {originalLine}
                          </p>
                        </div>
                        <div className="pt-1.5 border-t border-zinc-200/70 dark:border-zinc-800/80">
                          <span className="inline-block text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-0.5">
                            English
                          </span>
                          <p className="text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                            {englishLine}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                  );
                })}

                {/* Interim Streaming Transcript Preview */}
                {interimTranscript && (() => {
                  const interimOrig = (
                    interimTranscript.originalText ||
                    interimTranscript.text ||
                    ""
                  ).trim();
                  const interimEng = (interimTranscript.englishText || "").trim();
                  const interimHasTranslation = Boolean(
                    interimEng &&
                      interimOrig &&
                      interimEng.toLowerCase() !== interimOrig.toLowerCase()
                  );
                  return (
                    <div className="rounded-lg p-3 border border-dashed border-indigo-500/40 bg-indigo-500/[0.05] space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium text-indigo-600 dark:text-indigo-400">
                            {interimTranscript.speaker}
                            {interimTranscript.uncertainSpeaker ? " (Uncertain)" : ""} · Streaming...
                          </span>
                          {interimTranscript.detectedLanguage && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-indigo-500/25 bg-indigo-500/10 text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                              <Languages className="w-2.5 h-2.5" />
                              <span>{interimTranscript.detectedLanguage}</span>
                            </span>
                          )}
                        </div>
                        <span className="font-mono tabular-nums text-zinc-400">
                          {interimTranscript.timestamp}
                        </span>
                      </div>
                      {transcriptDisplayMode === "english" ? (
                        <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300 italic">
                          {interimEng || interimOrig}
                        </p>
                      ) : transcriptDisplayMode === "original" || !interimHasTranslation ? (
                        <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300 italic">
                          {interimOrig}
                        </p>
                      ) : (
                        <div className="space-y-1">
                          <p className="text-xs leading-relaxed text-zinc-700 dark:text-zinc-200 italic">
                            <span className="not-italic text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mr-1.5">
                              {interimTranscript.detectedLanguage || "Original"}:
                            </span>
                            {interimOrig}
                          </p>
                          <p className="text-xs leading-relaxed text-indigo-700/90 dark:text-indigo-300 italic pt-1 border-t border-indigo-500/20">
                            <span className="not-italic text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mr-1.5">
                              English:
                            </span>
                            {interimEng}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </>
            )}

            {inFlightChunks > 0 && !interimTranscript && (
              <div className="rounded-lg p-3 border border-dashed border-indigo-500/30 bg-indigo-500/[0.04] flex items-center gap-2 text-xs text-indigo-600 dark:text-indigo-400">
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Processing incoming audio segment...</span>
              </div>
            )}
          </div>

          {!autoScroll && transcript.length > 0 && (
            <div className="px-4 py-1.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 flex justify-center">
              <button
                type="button"
                onClick={jumpToLatest}
                className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
              >
                <ArrowDown className="w-3 h-3" />
                <span>Resume auto-scroll</span>
              </button>
            </div>
          )}

          {/* Optional Manual Note Input */}
          <form
            onSubmit={handleSubmitManual}
            className="p-2.5 border-t border-zinc-200 dark:border-zinc-800/80 flex items-center gap-2"
          >
            <input
              type="text"
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              disabled={isFinalizing}
              placeholder="Insert a manual timestamped note..."
              className="flex-1 px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="submit"
              disabled={!manualText.trim() || isFinalizing}
              className="px-3 py-1.5 bg-zinc-900 dark:bg-zinc-100 disabled:opacity-40 text-white dark:text-zinc-900 rounded-md text-xs font-medium flex items-center gap-1 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </form>
        </section>

        {/* RIGHT PANEL: AI Meeting Intelligence */}
        <section
          className={`lg:col-span-4 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] flex flex-col overflow-hidden ${
            mobilePanel === "intelligence" ? "flex" : "hidden lg:flex"
          }`}
        >
          <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ListChecks className="w-4 h-4 text-indigo-500" />
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                AI Meeting Intelligence
              </h3>
            </div>
            {intelligence.updatedAt && (
              <span className="font-mono tabular-nums text-[11px] text-zinc-400">
                {intelligence.updatedAt}
              </span>
            )}
          </div>

          <div className="flex-1 p-4 overflow-y-auto space-y-5 max-h-[590px]">
            {intelligence.keyPoints.length === 0 &&
            intelligence.topics.length === 0 &&
            intelligence.decisions.length === 0 &&
            intelligence.unresolvedQuestions.length === 0 &&
            intelligence.emergingActionItems.length === 0 ? (
              <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center px-4 space-y-2">
                {liveIntelligenceLoading ? (
                  <RefreshCw className="w-6 h-6 text-indigo-500 animate-spin" />
                ) : (
                  <Send className="w-6 h-6 text-zinc-400" />
                )}
                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {liveIntelligenceLoading || spokenTranscript.length > 0
                    ? "Analyzing transcript for live insights..."
                    : "Live insights populate as conversation unfolds"}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  Key points, topics, confirmed decisions, open questions, and action items appear here strictly grounded in the transcript.
                </p>
              </div>
            ) : (
              <>
                {intelligence.topics.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Topics
                    </h4>
                    <div className="flex flex-wrap gap-1.5 text-xs text-zinc-700 dark:text-zinc-300">
                      {intelligence.topics.map((topic, i) => (
                        <React.Fragment key={i}>
                          {i > 0 && <span aria-hidden="true">·</span>}
                          <span>{topic}</span>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                )}

                {intelligence.keyPoints.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Key Discussion Points
                    </h4>
                    <ul className="space-y-1.5">
                      {intelligence.keyPoints.map((pt, i) => (
                        <li
                          key={i}
                          className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed flex items-start gap-2"
                        >
                          <span className="text-indigo-500 mt-1 shrink-0">•</span>
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="space-y-2">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Decisions Identified
                  </h4>
                  {intelligence.decisions.length === 0 ? (
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 italic">
                      No confirmed decisions detected yet.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {intelligence.decisions.map((dec, i) => (
                        <li
                          key={i}
                          className="p-2.5 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.06] text-xs text-zinc-800 dark:text-zinc-200 flex items-start gap-2"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                          <span>{dec}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {intelligence.unresolvedQuestions.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Questions &amp; Open Points
                    </h4>
                    <ul className="space-y-1.5">
                      {intelligence.unresolvedQuestions.map((q, i) => (
                        <li
                          key={i}
                          className="p-2.5 rounded-lg border border-amber-500/20 bg-amber-500/[0.06] text-xs text-zinc-800 dark:text-zinc-200 flex items-start gap-2"
                        >
                          <HelpCircle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                          <span>{q}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="space-y-2">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Emerging Action Items
                  </h4>
                  {intelligence.emergingActionItems.length === 0 ? (
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 italic">
                      No action items identified yet.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {intelligence.emergingActionItems.map((act, i) => (
                        <li
                          key={i}
                          className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 space-y-1"
                        >
                          <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                            {act.task}
                          </p>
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
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{act.deadline}</span>
                            {act.uncertain && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-amber-600 dark:text-amber-400">
                                  Needs confirmation
                                </span>
                              </>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
