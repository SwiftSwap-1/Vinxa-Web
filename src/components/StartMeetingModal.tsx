import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Mic,
  Monitor,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  detectPlatformCapabilities,
  getPermissionRecoveryInstructions,
  isMicCaptureSupported,
  listAudioInputDevices,
  queryMicrophonePermission,
  requestMicAccessForDeviceList,
  watchMicrophonePermission,
  type AudioInputDeviceOption,
} from "../services/meetingCaptureClient";
import { getStoredMeetingTemplates } from "../services/meetingTemplates";
import type { CaptureSource, MeetingTemplate, PermissionStatus } from "../types/meeting";

export interface PendingTabCaptureStep {
  stage: "explain_mic_permission" | "mic_fallback_choice";
  title: string;
  tabLabel: string;
  micPermission: PermissionStatus;
  micDeviceId?: string;
  micDeviceLabel?: string;
  reason?: string;
}

interface StartMeetingModalProps {
  isOpen: boolean;
  initialTitle: string;
  defaultSource: CaptureSource;
  defaultMicDeviceId?: string;
  busySource: CaptureSource | null;
  errorMessage: string;
  pendingTabStep?: PendingTabCaptureStep | null;
  onConfirmPendingTabAllowMic?: () => Promise<void>;
  onConfirmPendingTabOnly?: () => Promise<void>;
  onRetryPendingTabMicCheck?: () => Promise<void>;
  onCancelPendingTabStep?: () => void;
  onClose: () => void;
  onClearError: () => void;
  onStartTabCapture: (
    title: string,
    micDeviceId?: string,
    micDeviceLabel?: string
  ) => Promise<void>;
  onStartMicCapture: (
    title: string,
    deviceId?: string,
    deviceLabel?: string
  ) => Promise<void>;
}

export const StartMeetingModal: React.FC<StartMeetingModalProps> = ({
  isOpen,
  initialTitle,
  defaultSource,
  defaultMicDeviceId = "",
  busySource,
  errorMessage,
  pendingTabStep = null,
  onConfirmPendingTabAllowMic,
  onConfirmPendingTabOnly,
  onRetryPendingTabMicCheck,
  onCancelPendingTabStep,
  onClose,
  onClearError,
  onStartTabCapture,
  onStartMicCapture,
}) => {
  const [title, setTitle] = useState(initialTitle);
  const [localError, setLocalError] = useState("");
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [micPermission, setMicPermission] = useState<PermissionStatus>("unknown");
  const [micDevices, setMicDevices] = useState<AudioInputDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(defaultMicDeviceId);
  const [detectingMics, setDetectingMics] = useState(false);
  const [templates, setTemplates] = useState<MeetingTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");

  const platformCaps = detectPlatformCapabilities();
  const tabSupported = platformCaps.supportsTabAudio;
  const micSupported = isMicCaptureSupported();

  useEffect(() => {
    if (!isOpen) return;
    setTitle(initialTitle);
    setLocalError("");
    setConsentConfirmed(false);
    setSelectedDeviceId(defaultMicDeviceId);
    const loadedTemplates = getStoredMeetingTemplates();
    setTemplates(loadedTemplates);
    setSelectedTemplateId("");

    let active = true;
    const loadMicState = async () => {
      const perm = await queryMicrophonePermission();
      if (!active) return;
      const devices = await listAudioInputDevices();
      if (!active) return;
      if (perm === "granted" && devices.length === 0) {
        setMicPermission("unavailable");
      } else {
        setMicPermission(perm);
      }
      setMicDevices(devices);
      if (devices.length > 0) {
        setSelectedDeviceId((prev) =>
          prev && devices.some((d) => d.deviceId === prev) ? prev : devices[0].deviceId
        );
      }
    };
    loadMicState();

    const unwatchPerm = watchMicrophonePermission(async (nextPerm) => {
      if (!active) return;
      const devices = await listAudioInputDevices();
      if (!active) return;
      setMicDevices(devices);
      if (nextPerm === "granted" && devices.length === 0) {
        setMicPermission("unavailable");
      } else {
        setMicPermission(nextPerm);
      }
      if (devices.length > 0) {
        setSelectedDeviceId((prev) =>
          prev && devices.some((d) => d.deviceId === prev) ? prev : devices[0].deviceId
        );
      }
    });

    const handleDeviceChange = async () => {
      const perm = await queryMicrophonePermission();
      const devices = await listAudioInputDevices();
      if (!active) return;
      setMicDevices(devices);
      if (perm === "granted" && devices.length === 0) {
        setMicPermission("unavailable");
      } else {
        setMicPermission(perm);
      }
      if (devices.length > 0) {
        setSelectedDeviceId((prev) =>
          prev && devices.some((d) => d.deviceId === prev) ? prev : devices[0].deviceId
        );
      }
    };
    navigator.mediaDevices?.addEventListener?.("devicechange", handleDeviceChange);

    return () => {
      active = false;
      unwatchPerm();
      navigator.mediaDevices?.removeEventListener?.("devicechange", handleDeviceChange);
    };
  }, [isOpen, initialTitle, defaultMicDeviceId]);

  if (!isOpen) return null;

  const activeError = errorMessage || localError;

  const validateBeforeStart = (): string | null => {
    const trimmed = title.trim();
    if (!trimmed) {
      setLocalError("Please enter a meeting title before starting capture.");
      return null;
    }
    if (!consentConfirmed) {
      setLocalError(
        "Please confirm participant recording consent before requesting audio permissions or starting recording."
      );
      return null;
    }
    setLocalError("");
    onClearError();
    return trimmed;
  };

  const handleApplyTemplate = (template: MeetingTemplate) => {
    setSelectedTemplateId(template.id);
    const dateStr = new Date().toLocaleDateString([], {
      month: "numeric",
      day: "numeric",
      year: "numeric",
    });
    setTitle(`${template.suggestedTitlePrefix} — ${dateStr}`);
    if (localError) setLocalError("");
  };

  const handleDetectMicrophones = async () => {
    setDetectingMics(true);
    setLocalError("");
    onClearError();
    const res = await requestMicAccessForDeviceList();
    setMicPermission(res.permission);
    setMicDevices(res.devices);
    if (res.devices.length > 0) {
      setSelectedDeviceId((prev) =>
        res.devices.some((d) => d.deviceId === prev) ? prev : res.devices[0].deviceId
      );
    }
    if (res.error) {
      setLocalError(res.error);
    }
    setDetectingMics(false);
  };

  const handleStartTab = async () => {
    const finalTitle = validateBeforeStart();
    if (!finalTitle) return;
    const chosen = micDevices.find((d) => d.deviceId === selectedDeviceId);
    await onStartTabCapture(
      finalTitle,
      selectedDeviceId || undefined,
      chosen?.label
    );
  };

  const handleStartMic = async () => {
    const finalTitle = validateBeforeStart();
    if (!finalTitle) return;
    const chosen = micDevices.find((d) => d.deviceId === selectedDeviceId);
    await onStartMicCapture(finalTitle, selectedDeviceId || undefined, chosen?.label);
  };

  const handleModalClose = () => {
    if (busySource !== null) return;
    if (pendingTabStep && onCancelPendingTabStep) {
      onCancelPendingTabStep();
    }
    onClose();
  };

  const permissionBadge = (() => {
    switch (micPermission) {
      case "granted":
        return {
          label: "Granted",
          className: "text-emerald-600 dark:text-emerald-400",
        };
      case "denied":
        return {
          label: "Denied",
          className: "text-rose-600 dark:text-rose-400",
        };
      case "revoked":
        return {
          label: "Revoked",
          className: "text-rose-600 dark:text-rose-400",
        };
      case "unavailable":
        return {
          label: "Unavailable",
          className: "text-amber-600 dark:text-amber-400",
        };
      case "unsupported":
        return {
          label: "Unsupported",
          className: "text-amber-600 dark:text-amber-400",
        };
      default:
        return {
          label: "Requested on Start",
          className: "text-zinc-500 dark:text-zinc-400",
        };
    }
  })();

  const isMicBlockedState =
    micPermission === "denied" ||
    micPermission === "revoked" ||
    micPermission === "unavailable" ||
    micPermission === "unsupported";

  return (
    <div className="fixed inset-0 bg-zinc-950/65 backdrop-blur-xs flex items-center justify-center z-50 p-4">
      <div className="rounded-xl max-w-3xl w-full border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Start New Meeting
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Review audio sources, confirm recording consent, and choose how Vinxa captures audio.
            </p>
          </div>
          <button
            type="button"
            onClick={handleModalClose}
            disabled={busySource !== null}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50"
            aria-label="Close start meeting dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {pendingTabStep ? (
            <div className="rounded-xl border border-indigo-500/35 bg-indigo-500/[0.04] dark:bg-indigo-500/[0.08] p-5 space-y-4">
              <div className="flex items-start gap-3">
                <span className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Monitor className="w-4 h-4" />
                </span>
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium">
                      <CheckCircle2 className="w-3 h-3" />
                      Tab Audio Ready
                    </span>
                    <span className="text-xs font-mono text-zinc-600 dark:text-zinc-400 truncate">
                      {pendingTabStep.tabLabel}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {pendingTabStep.stage === "explain_mic_permission"
                      ? "Allow Microphone to Capture Your Voice?"
                      : pendingTabStep.micPermission === "denied" ||
                        pendingTabStep.micPermission === "revoked"
                      ? "Microphone Permission Denied — Continue with Tab Audio Only?"
                      : "Microphone Unavailable — Continue with Tab Audio Only?"}
                  </h3>
                </div>
              </div>

              {pendingTabStep.stage === "explain_mic_permission" ? (
                <div className="space-y-2 text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                  <p>
                    Remote participants from your shared browser tab are connected. To also record and transcribe{" "}
                    <strong className="font-semibold text-zinc-900 dark:text-white">
                      your own voice
                    </strong>{" "}
                    in the same synchronized meeting timeline, Vinxa needs permission to use your microphone
                    {pendingTabStep.micDeviceLabel ? ` (${pendingTabStep.micDeviceLabel})` : ""}.
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Echo cancellation stays enabled on your microphone so remote tab audio does not echo back. You can also continue with Tab Audio only.
                  </p>
                </div>
              ) : (
                <div className="space-y-3 text-xs">
                  <div className="p-3 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200 flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-semibold">
                        Only remote browser tab audio will be captured right now. Your voice will not be recorded unless microphone access is granted.
                      </p>
                      <p className="leading-relaxed">
                        {pendingTabStep.reason ||
                          getPermissionRecoveryInstructions(
                            "microphone",
                            pendingTabStep.micPermission
                          )}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {activeError && (
                <div
                  role="alert"
                  className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{activeError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {pendingTabStep.stage === "explain_mic_permission" ? (
                  <button
                    type="button"
                    onClick={onConfirmPendingTabAllowMic}
                    disabled={busySource !== null}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5"
                  >
                    {busySource === "tab" ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Mic className="w-3.5 h-3.5" />
                    )}
                    <span>Allow Microphone &amp; Start Recording</span>
                  </button>
                ) : (
                  onRetryPendingTabMicCheck && (
                    <button
                      type="button"
                      onClick={onRetryPendingTabMicCheck}
                      disabled={busySource !== null}
                      className="px-3.5 py-2 border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-medium flex items-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busySource === "tab" ? "animate-spin" : ""}`} />
                      <span>Retry Microphone Check</span>
                    </button>
                  )
                )}

                <button
                  type="button"
                  onClick={onConfirmPendingTabOnly}
                  disabled={busySource !== null}
                  className="px-4 py-2 bg-zinc-900 dark:bg-zinc-100 hover:bg-zinc-800 dark:hover:bg-zinc-200 disabled:opacity-50 text-white dark:text-zinc-900 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>Continue with Tab Audio Only</span>
                </button>

                <button
                  type="button"
                  onClick={onCancelPendingTabStep}
                  disabled={busySource !== null}
                  className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Meeting Templates Picker */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Meeting Templates (Optional)</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {templates.map((tpl) => {
                    const isSelected = selectedTemplateId === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleApplyTemplate(tpl)}
                        className={`p-2.5 rounded-lg border text-left transition-all flex flex-col justify-between gap-1 ${
                          isSelected
                            ? "border-indigo-500 bg-indigo-500/10 text-indigo-900 dark:text-indigo-200 ring-1 ring-indigo-500/50"
                            : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/50 text-zinc-800 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-zinc-700"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-semibold truncate">{tpl.name}</span>
                          {isSelected && (
                            <CheckCircle2 className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
                          )}
                        </div>
                        <p className="text-[10px] text-zinc-500 dark:text-zinc-400 line-clamp-1">
                          {tpl.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Meeting Title */}
              <div className="space-y-1.5">
                <label
                  htmlFor="meeting-capture-title"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Meeting Title
                </label>
                <input
                  id="meeting-capture-title"
                  type="text"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (localError) setLocalError("");
                  }}
                  placeholder="e.g., Q2 Product Architecture Review"
                  className="w-full px-3.5 py-2.5 text-sm border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  autoFocus
                />
              </div>

              {/* Mandatory Participant Recording Consent Prompt */}
              <label className="flex items-start gap-3 p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentConfirmed}
                  onChange={(e) => {
                    setConsentConfirmed(e.target.checked);
                    if (localError) setLocalError("");
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-zinc-300 dark:border-zinc-700 text-indigo-600 focus:ring-indigo-500 shrink-0"
                />
                <div className="space-y-0.5 text-xs">
                  <p className="font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span>Participant Recording Consent Required</span>
                  </p>
                  <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    I confirm that all meeting participants have been informed and consent to live audio capture and transcription. Browser permissions are only requested after you choose an audio mode and click Start.
                  </p>
                </div>
              </label>

              {/* Selected Microphone Device (Shared for Tab+Mic & Mic-Only) */}
              <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Mic className="w-3.5 h-3.5 text-indigo-500" />
                    <label
                      htmlFor="mic-device-select"
                      className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                    >
                      Microphone Device
                    </label>
                    <span className={`text-[11px] font-medium ${permissionBadge.className}`}>
                      · {permissionBadge.label}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleDetectMicrophones}
                    disabled={!micSupported || detectingMics}
                    className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${detectingMics ? "animate-spin" : ""}`} />
                    <span>
                      {micPermission === "granted" ? "Refresh Microphones" : "Check Microphones"}
                    </span>
                  </button>
                </div>

                {(micDevices.length > 0 && micDevices.some((d) => !d.label.startsWith("Microphone "))) ||
                micPermission === "granted" ? (
                  <select
                    id="mic-device-select"
                    value={selectedDeviceId}
                    onChange={(e) => setSelectedDeviceId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    {micDevices.length === 0 ? (
                      <option value="">System Default Microphone</option>
                    ) : (
                      micDevices.map((dev) => (
                        <option key={dev.deviceId} value={dev.deviceId}>
                          {dev.label}
                        </option>
                      ))
                    )}
                  </select>
                ) : (
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Your default microphone will be used, or click &ldquo;Check Microphones&rdquo; to pick a specific headset/mic.
                  </p>
                )}

                {isMicBlockedState && (
                  <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">
                    {getPermissionRecoveryInstructions("microphone", micPermission)}
                  </div>
                )}
              </div>

              {activeError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{activeError}</span>
                </div>
              )}

              {/* Two Clear Recording Methods */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Method A: Record Browser Tab (Combined Remote Tab + Local Mic) */}
                <div
                  className={`rounded-xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                    defaultSource === "tab"
                      ? "border-indigo-500/60 bg-indigo-500/[0.03] dark:bg-indigo-500/[0.05]"
                      : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/40"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="w-9 h-9 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                          <Monitor className="w-4 h-4" />
                        </span>
                        <div>
                          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            Record Browser Tab
                          </h3>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            Google Meet · Zoom Web · Teams Web
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400 shrink-0">
                        Tab + Mic
                      </span>
                    </div>

                    <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                      Captures <strong>remote participants</strong> from the shared browser tab and <strong>your own voice</strong> through your selected microphone in one synchronized session.
                    </p>

                    <ol className="space-y-1.5 text-[11px] text-zinc-600 dark:text-zinc-400 border-t border-zinc-200/80 dark:border-zinc-800 pt-3">
                      <li className="flex items-start gap-2">
                        <span className="font-mono text-indigo-600 dark:text-indigo-400 shrink-0">1.</span>
                        <span>Keep your online call open in another browser tab.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="font-mono text-indigo-600 dark:text-indigo-400 shrink-0">2.</span>
                        <span>Click below, pick that tab, and enable{" "}
                          <strong className="text-zinc-800 dark:text-zinc-200">
                            &ldquo;Also share tab audio&rdquo;
                          </strong>.
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="font-mono text-indigo-600 dark:text-indigo-400 shrink-0">3.</span>
                        <span>Your microphone combines cleanly with echo cancellation (or you can run Tab Audio only if mic is unavailable).</span>
                      </li>
                    </ol>
                  </div>

                  <div className="space-y-2 pt-1">
                    {!tabSupported && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400">
                        {platformCaps.isMobile
                          ? "Browser tab audio sharing is unavailable on mobile browsers. Use Microphone capture on mobile phones."
                          : "Tab audio sharing is unavailable in this browser. Use desktop Chrome or Edge."}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={handleStartTab}
                      disabled={!tabSupported || busySource !== null}
                      className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      {busySource === "tab" ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Preparing Tab &amp; Mic...</span>
                        </>
                      ) : (
                        <>
                          <Monitor className="w-3.5 h-3.5" />
                          <span>Select Tab &amp; Start Recording</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Method B: Record with Microphone (Local Audio Only) */}
                <div
                  className={`rounded-xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                    defaultSource === "microphone"
                      ? "border-indigo-500/60 bg-indigo-500/[0.03] dark:bg-indigo-500/[0.05]"
                      : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/40"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="w-9 h-9 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                          <Mic className="w-4 h-4" />
                        </span>
                        <div>
                          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            Record with Microphone
                          </h3>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            In-person · Classrooms · Interviews
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
                        Local Mic Only
                      </span>
                    </div>

                    <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                      Captures <strong>your voice and nearby speakers</strong> using only your selected microphone above. Browser tab sharing is never requested in this mode.
                    </p>

                    <div className="space-y-1.5 text-[11px] text-zinc-600 dark:text-zinc-400 border-t border-zinc-200/80 dark:border-zinc-800 pt-3">
                      <p>
                        • Respects your selected input device above.
                      </p>
                      <p>
                        • Verifies live microphone audio flow before marking the room as Recording.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2 pt-1">
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {micPermission === "granted"
                        ? "Microphone permission already granted."
                        : isMicBlockedState
                        ? "Microphone access must be allowed in browser settings before starting."
                        : "Browser microphone permission is requested after clicking Start."}
                    </p>
                    <button
                      type="button"
                      onClick={handleStartMic}
                      disabled={!micSupported || busySource !== null}
                      className="w-full py-2.5 px-4 bg-zinc-900 dark:bg-zinc-100 hover:bg-zinc-800 dark:hover:bg-zinc-200 disabled:opacity-50 text-white dark:text-zinc-900 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      {busySource === "microphone" ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Verifying Microphone...</span>
                        </>
                      ) : (
                        <>
                          <Mic className="w-3.5 h-3.5" />
                          <span>Start Microphone Recording</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

