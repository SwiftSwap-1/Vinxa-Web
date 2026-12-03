import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Mic,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  detectPlatformCapabilities,
  isMicCaptureSupported,
  listAudioInputDevices,
  queryMicrophonePermission,
  requestMicAccessForDeviceList,
  type AudioInputDeviceOption,
  type MicPermissionState,
} from "../services/meetingCaptureClient";
import { getStoredMeetingTemplates } from "../services/meetingTemplates";
import type { CaptureSource, MeetingTemplate } from "../types/meeting";

interface StartMeetingModalProps {
  isOpen: boolean;
  initialTitle: string;
  defaultSource: CaptureSource;
  defaultMicDeviceId?: string;
  busySource: CaptureSource | null;
  errorMessage: string;
  onClose: () => void;
  onClearError: () => void;
  onStartTabCapture: (title: string) => Promise<void>;
  onStartMicCapture: (title: string, deviceId?: string, deviceLabel?: string) => Promise<void>;
}

export const StartMeetingModal: React.FC<StartMeetingModalProps> = ({
  isOpen,
  initialTitle,
  defaultSource,
  defaultMicDeviceId = "",
  busySource,
  errorMessage,
  onClose,
  onClearError,
  onStartTabCapture,
  onStartMicCapture,
}) => {
  const [title, setTitle] = useState(initialTitle);
  const [localError, setLocalError] = useState("");
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [micPermission, setMicPermission] = useState<MicPermissionState>("unknown");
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
      setMicPermission(perm);
      const devices = await listAudioInputDevices();
      if (!active) return;
      setMicDevices(devices);
      if (devices.length > 0) {
        setSelectedDeviceId((prev) =>
          prev && devices.some((d) => d.deviceId === prev) ? prev : devices[0].deviceId
        );
      }
    };
    loadMicState();

    const handleDeviceChange = async () => {
      const devices = await listAudioInputDevices();
      if (active) setMicDevices(devices);
    };
    navigator.mediaDevices?.addEventListener?.("devicechange", handleDeviceChange);

    return () => {
      active = false;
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
        "Please confirm participant recording consent before capturing audio."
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
    await onStartTabCapture(finalTitle);
  };

  const handleStartMic = async () => {
    const finalTitle = validateBeforeStart();
    if (!finalTitle) return;
    const chosen = micDevices.find((d) => d.deviceId === selectedDeviceId);
    await onStartMicCapture(finalTitle, selectedDeviceId || undefined, chosen?.label);
  };

  const permissionLabel =
    micPermission === "granted"
      ? "Permission granted"
      : micPermission === "denied"
      ? "Permission blocked"
      : micPermission === "unsupported"
      ? "Browser unsupported"
      : "Requires permission on start";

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
              Choose a structured template, confirm consent, and select your audio source.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busySource !== null}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50"
            aria-label="Close start meeting dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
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
                      {isSelected && <CheckCircle2 className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />}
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
                <span>Participant Recording Consent</span>
              </p>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                I confirm that all meeting participants have been informed and have consented to audio capture and real-time transcription for this session.
              </p>
            </div>
          </label>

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
            {/* Method A: Browser Tab Audio */}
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
                  <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
                    Audio Only
                  </span>
                </div>

                <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                  Captures remote meeting audio directly from another browser tab without recording video.
                </p>

                <ol className="space-y-1.5 text-[11px] text-zinc-600 dark:text-zinc-400 border-t border-zinc-200/80 dark:border-zinc-800 pt-3">
                  <li className="flex items-start gap-2">
                    <span className="font-mono text-indigo-600 dark:text-indigo-400 shrink-0">1.</span>
                    <span>Keep your online meeting open in a separate browser tab.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono text-indigo-600 dark:text-indigo-400 shrink-0">2.</span>
                    <span>Click below and choose that meeting tab in the browser prompt.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono text-indigo-600 dark:text-indigo-400 shrink-0">3.</span>
                    <span className="font-medium text-zinc-800 dark:text-zinc-200">
                      Turn ON &ldquo;Also share tab audio&rdquo; before confirming.
                    </span>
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
                      <span>Waiting for Tab Permission...</span>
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

            {/* Method B: Microphone Recording */}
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
                  <span
                    className={`text-[11px] font-medium whitespace-nowrap shrink-0 flex items-center gap-1 ${
                      micPermission === "granted"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : micPermission === "denied"
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-zinc-500 dark:text-zinc-400"
                    }`}
                  >
                    {micPermission === "granted" && <CheckCircle2 className="w-3 h-3" />}
                    <span>{permissionLabel}</span>
                  </span>
                </div>

                <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                  Captures local room conversations using your workstation or external microphone.
                </p>

                {/* Device Selector */}
                <div className="space-y-1.5 border-t border-zinc-200/80 dark:border-zinc-800 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="mic-device-select"
                      className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Input Microphone
                    </label>
                    <button
                      type="button"
                      onClick={handleDetectMicrophones}
                      disabled={!micSupported || detectingMics}
                      className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3 h-3 ${detectingMics ? "animate-spin" : ""}`} />
                      <span>
                        {micPermission === "granted" ? "Refresh Devices" : "Check Microphones"}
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
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 px-2.5 py-2 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700">
                      Click &ldquo;Check Microphones&rdquo; to list available audio inputs, or start directly with your default microphone.
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Browser microphone permission is requested immediately after clicking Start.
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
                      <span>Requesting Microphone...</span>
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
        </div>
      </div>
    </div>
  );
};
