import type {
  AcousticFeatures,
  CaptureSource,
  CaptureSourcesSnapshot,
  ClientWsMessage,
  PermissionStatus,
  ServerWsMessage,
  SourceChannelStatus,
  SourceTrackState,
  TranscriptItem,
} from "../types/meeting";
import {
  downsampleTo16k,
  encodeWavBase64,
  encodeWavBytes,
  pickSupportedRecordingMimeType,
  SAMPLE_RATE_16K,
  VadChunkSegmenter,
} from "../utils/audioProcessing";

export type MicPermissionState = PermissionStatus;
export type WsConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "failed"
  | "closed";

export interface AudioInputDeviceOption {
  deviceId: string;
  label: string;
  groupId?: string;
}

export interface AcquiredCaptureStream {
  fullStream: MediaStream;
  audioStream: MediaStream;
  sourceLabel: string;
  deviceId?: string;
}

export interface PlatformCapabilities {
  isMobile: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isSafari: boolean;
  supportsMic: boolean;
  supportsTabAudio: boolean;
  supportsMediaRecorder: boolean;
  supportsAudioWorklet: boolean;
}

export const WAVEFORM_BAR_COUNT = 28;
export const EMPTY_SPECTRUM_BINS = Array(WAVEFORM_BAR_COUNT).fill(0.1);

export function createEmptySourcesSnapshot(mode: CaptureSource): CaptureSourcesSnapshot {
  return {
    mode,
    tab: {
      requested: mode === "tab",
      active: false,
      state: "off",
      label: mode === "tab" ? "Browser Tab Audio" : "Not Used (Mic Mode)",
      permission: mode === "tab" ? "prompt" : "unknown",
      rmsLevel: 0,
      soundDetected: false,
    },
    microphone: {
      requested: true,
      active: false,
      state: "off",
      label: "Microphone",
      permission: "unknown",
      rmsLevel: 0,
      soundDetected: false,
    },
    combinedActive: false,
  };
}

// Prevent duplicate microphone/tab streams across rapid clicks or re-acquisitions
const activeCaptureStreams = new Set<MediaStream>();

export function registerActiveCaptureStream(stream: MediaStream): void {
  activeCaptureStreams.add(stream);
}

export function getActiveCaptureStreamCount(): number {
  return activeCaptureStreams.size;
}

export function stopStreamTracks(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore individual track stop failures
      }
    });
  } finally {
    activeCaptureStreams.delete(stream);
  }
}

export function stopAllActiveCaptureStreams(): void {
  for (const stream of Array.from(activeCaptureStreams)) {
    stopStreamTracks(stream);
  }
  activeCaptureStreams.clear();
}

export function detectPlatformCapabilities(): PlatformCapabilities {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (typeof navigator !== "undefined" &&
      navigator.platform === "MacIntel" &&
      (navigator.maxTouchPoints || 0) > 1);
  const isAndroid = /Android/i.test(ua);
  const isMobile =
    isIOS ||
    isAndroid ||
    /Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const isSafari = /^((?!chrome|android).)*safari/i.test(ua);
  const supportsMic =
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function";
  const supportsTabAudio =
    !isMobile &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function";
  const supportsMediaRecorder = typeof MediaRecorder !== "undefined";
  const supportsAudioWorklet =
    typeof AudioWorkletNode !== "undefined" && typeof Blob !== "undefined";

  return {
    isMobile,
    isIOS,
    isAndroid,
    isSafari,
    supportsMic,
    supportsTabAudio,
    supportsMediaRecorder,
    supportsAudioWorklet,
  };
}

export function isTabAudioCaptureSupported(): boolean {
  return detectPlatformCapabilities().supportsTabAudio;
}

export function isMicCaptureSupported(): boolean {
  return detectPlatformCapabilities().supportsMic;
}

/**
 * Must be invoked synchronously inside a user gesture (click/tap) before any awaits
 * so iOS Safari and mobile browsers unlock AudioContext playback/capture.
 */
export function unlockAudioContextSync(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioContextClass =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioContextClass) return null;
  try {
    const ctx = new AudioContextClass();
    if (ctx.state === "suspended" || (ctx.state as string) === "interrupted") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  } catch {
    return null;
  }
}

export async function queryMicrophonePermission(
  previousState?: PermissionStatus
): Promise<PermissionStatus> {
  if (!isMicCaptureSupported()) return "unsupported";
  try {
    if (!navigator.permissions?.query) return "unknown";
    const status = await navigator.permissions.query({
      name: "microphone" as PermissionName,
    });
    if (
      previousState === "granted" &&
      (status.state === "denied" || status.state === "prompt")
    ) {
      return "revoked";
    }
    if (
      status.state === "granted" ||
      status.state === "denied" ||
      status.state === "prompt"
    ) {
      return status.state;
    }
    return "unknown";
  } catch {
    return "unknown";
  }
}

export function watchMicrophonePermission(
  onChange: (nextState: PermissionStatus) => void
): () => void {
  if (typeof navigator === "undefined" || !navigator.permissions?.query) {
    return () => {};
  }
  let cancelled = false;
  let statusObj: globalThis.PermissionStatus | null = null;
  let lastKnown: PermissionStatus = "unknown";

  const handleStateChange = () => {
    if (!statusObj || cancelled) return;
    let next: PermissionStatus = "unknown";
    if (
      lastKnown === "granted" &&
      (statusObj.state === "denied" || statusObj.state === "prompt")
    ) {
      next = "revoked";
    } else if (
      statusObj.state === "granted" ||
      statusObj.state === "denied" ||
      statusObj.state === "prompt"
    ) {
      next = statusObj.state;
    }
    lastKnown = next;
    onChange(next);
  };

  navigator.permissions
    .query({ name: "microphone" as PermissionName })
    .then((status) => {
      if (cancelled) return;
      statusObj = status;
      lastKnown =
        status.state === "granted" ||
        status.state === "denied" ||
        status.state === "prompt"
          ? status.state
          : "unknown";
      status.addEventListener?.("change", handleStateChange);
      if (!status.addEventListener) {
        status.onchange = handleStateChange;
      }
    })
    .catch(() => {});

  return () => {
    cancelled = true;
    if (statusObj) {
      statusObj.removeEventListener?.("change", handleStateChange);
      if (statusObj.onchange === handleStateChange) {
        statusObj.onchange = null;
      }
      statusObj = null;
    }
  };
}

export function getPermissionRecoveryInstructions(
  source: CaptureSource,
  status: PermissionStatus
): string {
  if (source === "tab") {
    if (status === "unavailable" || status === "unsupported") {
      return "Tab audio sharing requires desktop Chrome or Edge. On mobile or unsupported browsers, choose Record with Microphone instead.";
    }
    if (status === "revoked") {
      return "Tab sharing was stopped. Click Re-share Tab Audio, pick your meeting tab, and ensure 'Also share tab audio' is turned ON.";
    }
    return "Click Select Tab & Start Recording, choose a Chrome/Edge Tab (not a full screen without audio), and turn ON the 'Also share tab audio' switch before clicking Share.";
  }

  if (status === "unsupported") {
    return "Your browser does not support microphone capture. Open Vinxa in a recent version of Chrome, Edge, or Safari over HTTPS.";
  }
  if (status === "unavailable") {
    return "No active microphone was found or it is locked by another call/app. Connect a headset or mic, close conflicting apps, and click Refresh Devices.";
  }
  if (status === "revoked") {
    return "Microphone permission was revoked while active. Click the lock/tune icon in your browser address bar, set Microphone to 'Allow', and click Resume Microphone.";
  }
  if (status === "denied") {
    return "Microphone access is blocked in your browser. Click the lock/tune icon next to the URL in the address bar -> Site settings -> set Microphone to 'Allow', then click Check Microphones or Retry.";
  }
  return "Click Start and choose 'Allow' when your browser asks for microphone access.";
}

export function classifyMediaErrorPermission(
  err: any,
  _source: CaptureSource
): PermissionStatus {
  const name = String(err?.name || "");
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "denied";
  }
  if (
    name === "NotFoundError" ||
    name === "DevicesNotFoundError" ||
    name === "NotReadableError" ||
    name === "TrackStartError" ||
    name === "OverconstrainedError"
  ) {
    return "unavailable";
  }
  return "unknown";
}

export async function listAudioInputDevices(): Promise<AudioInputDeviceOption[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === "audioinput")
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label?.trim() || `Microphone ${idx + 1}`,
        groupId: d.groupId,
      }));
  } catch {
    return [];
  }
}

export async function requestMicAccessForDeviceList(): Promise<{
  permission: PermissionStatus;
  devices: AudioInputDeviceOption[];
  error?: string;
}> {
  if (!isMicCaptureSupported()) {
    return {
      permission: "unsupported",
      devices: [],
      error: "Microphone capture is not supported in this browser.",
    };
  }

  const currentPerm = await queryMicrophonePermission();
  if (currentPerm === "denied") {
    return {
      permission: "denied",
      devices: await listAudioInputDevices(),
      error: getPermissionRecoveryInstructions("microphone", "denied"),
    };
  }

  try {
    const probeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    probeStream.getTracks().forEach((t) => t.stop());
    const devices = await listAudioInputDevices();
    if (devices.length === 0) {
      return {
        permission: "unavailable",
        devices: [],
        error: getPermissionRecoveryInstructions("microphone", "unavailable"),
      };
    }
    return { permission: "granted", devices };
  } catch (err: any) {
    const perm = classifyMediaErrorPermission(err, "microphone");
    return {
      permission: perm,
      devices: await listAudioInputDevices(),
      error: mapMediaError(err, "microphone"),
    };
  }
}

export function mapMediaError(err: any, source: CaptureSource): string {
  const name = String(err?.name || "");
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return source === "tab"
      ? "Tab sharing permission was denied or cancelled. Allow sharing when prompted, pick your meeting tab, and turn ON 'Also share tab audio'."
      : getPermissionRecoveryInstructions("microphone", "denied");
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return source === "tab"
      ? "No shareable browser tab or audio source was found."
      : "No microphone device was detected. Connect a microphone and try again.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return source === "tab"
      ? "Unable to read audio from the selected browser tab. Close conflicting capture apps and try again."
      : "Your microphone is currently in use by another application or could not be opened.";
  }
  if (name === "OverconstrainedError") {
    return "The selected microphone is no longer available. Choose another input device and try again.";
  }
  if (name === "AbortError") {
    return "Audio capture was interrupted before it started.";
  }
  if (name === "SecurityError") {
    return "Audio capture requires a secure HTTPS connection.";
  }
  return err?.message || "Failed to initialize audio capture.";
}

export async function acquireTabAudioStream(options?: {
  preserveExistingStreams?: boolean;
  getDisplayMedia?: (constraints: DisplayMediaStreamOptions) => Promise<MediaStream>;
}): Promise<AcquiredCaptureStream> {
  const caps = detectPlatformCapabilities();
  const displayMediaFn =
    options?.getDisplayMedia ||
    (typeof navigator !== "undefined" && navigator.mediaDevices?.getDisplayMedia
      ? navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices)
      : undefined);

  if (!displayMediaFn || (!options?.getDisplayMedia && !caps.supportsTabAudio)) {
    throw new Error(
      caps.isMobile
        ? "Browser tab audio sharing is not supported on mobile browsers. Please use Microphone recording on mobile."
        : "Browser tab audio capture (getDisplayMedia) is not supported in this browser. Use desktop Chrome or Edge, or select Microphone recording."
    );
  }

  if (!options?.preserveExistingStreams) {
    stopAllActiveCaptureStreams();
  }

  let stream: MediaStream;
  try {
    stream = await displayMediaFn({
      video: { displaySurface: "browser" } as any,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      } as any,
    });
  } catch (err: any) {
    if (err?.name === "OverconstrainedError" || err?.name === "TypeError") {
      try {
        stream = await displayMediaFn({
          video: true,
          audio: true,
        });
      } catch (fallbackErr: any) {
        throw new Error(mapMediaError(fallbackErr, "tab"));
      }
    } else {
      throw new Error(mapMediaError(err, "tab"));
    }
  }

  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    stopStreamTracks(stream);
    throw new Error(
      "Tab was shared without audio. Please select your meeting tab again and enable 'Also share tab audio'."
    );
  }

  const liveAudioTracks = audioTracks.filter((t) => t.readyState === "live");
  if (liveAudioTracks.length === 0) {
    stopStreamTracks(stream);
    throw new Error("Shared tab audio track is not live.");
  }

  liveAudioTracks.forEach((t) => {
    t.enabled = true;
  });

  registerActiveCaptureStream(stream);
  const audioStream = new MediaStream(liveAudioTracks);
  const label = liveAudioTracks[0].label?.trim() || "Shared Browser Tab Audio";

  return {
    fullStream: stream,
    audioStream,
    sourceLabel: label,
  };
}

export async function acquireMicrophoneStream(
  deviceId?: string,
  options?: {
    preserveExistingStreams?: boolean;
    getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  }
): Promise<AcquiredCaptureStream> {
  const getUserMediaFn =
    options?.getUserMedia ||
    (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia
      ? navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      : undefined);

  if (!getUserMediaFn) {
    throw new Error(
      "Microphone audio capture (getUserMedia) is not supported in this browser."
    );
  }

  if (!options?.preserveExistingStreams) {
    stopAllActiveCaptureStreams();
  }

  const buildConstraints = (targetId?: string): MediaTrackConstraints => ({
    ...(targetId ? { deviceId: { exact: targetId } } : {}),
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
  });

  let stream: MediaStream;
  try {
    stream = await getUserMediaFn({
      audio: buildConstraints(deviceId),
    });
  } catch (err: any) {
    if (
      deviceId &&
      (err?.name === "OverconstrainedError" || err?.name === "NotFoundError")
    ) {
      try {
        stream = await getUserMediaFn({
          audio: buildConstraints(undefined),
        });
      } catch (fallbackErr: any) {
        throw new Error(mapMediaError(fallbackErr, "microphone"));
      }
    } else if (err?.name === "OverconstrainedError" || err?.name === "TypeError") {
      try {
        stream = await getUserMediaFn({ audio: true });
      } catch (fallbackErr: any) {
        throw new Error(mapMediaError(fallbackErr, "microphone"));
      }
    } else {
      throw new Error(mapMediaError(err, "microphone"));
    }
  }

  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    stopStreamTracks(stream);
    throw new Error("No audio track returned by microphone.");
  }

  const primaryTrack = audioTracks[0];
  if (primaryTrack.readyState !== "live") {
    stopStreamTracks(stream);
    throw new Error("Microphone audio track is unavailable or ended.");
  }
  primaryTrack.enabled = true;

  registerActiveCaptureStream(stream);
  const settings = primaryTrack.getSettings?.() || {};
  const label = primaryTrack.label?.trim() || "Default Microphone";

  return {
    fullStream: stream,
    audioStream: stream,
    sourceLabel: label,
    deviceId: settings.deviceId || deviceId,
  };
}

export type CombinedTabAcquisitionOutcome =
  | {
      stage: "ready";
      tab: AcquiredCaptureStream;
      mic: AcquiredCaptureStream;
      micPermission: "granted";
    }
  | {
      stage: "needs_mic_permission_explain";
      tab: AcquiredCaptureStream;
      micPermission: PermissionStatus;
    }
  | {
      stage: "needs_mic_fallback";
      tab: AcquiredCaptureStream;
      micPermission: PermissionStatus;
      reason: string;
    };

/**
 * Coordinates acquiring browser tab audio AND microphone audio for combined capture
 * without calling getUserMedia repeatedly when denied, and holding the tab stream cleanly
 * for user consent if microphone permission needs explanation or fallback.
 */
export async function acquireCombinedTabAndMic(options?: {
  deviceId?: string;
  knownMicPermission?: PermissionStatus;
  autoRequestMicIfPrompt?: boolean;
  getDisplayMedia?: (constraints: DisplayMediaStreamOptions) => Promise<MediaStream>;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  queryPermission?: () => Promise<PermissionStatus>;
}): Promise<CombinedTabAcquisitionOutcome> {
  const tab = await acquireTabAudioStream({
    preserveExistingStreams: false,
    getDisplayMedia: options?.getDisplayMedia,
  });

  try {
    const queryPerm =
      options?.queryPermission || (() => queryMicrophonePermission());
    const micPerm: PermissionStatus =
      options?.knownMicPermission && options.knownMicPermission !== "unknown"
        ? options.knownMicPermission
        : await queryPerm();

    if (
      micPerm === "denied" ||
      micPerm === "revoked" ||
      micPerm === "unsupported" ||
      micPerm === "unavailable"
    ) {
      return {
        stage: "needs_mic_fallback",
        tab,
        micPermission: micPerm,
        reason: getPermissionRecoveryInstructions("microphone", micPerm),
      };
    }

    if (
      (micPerm === "prompt" || micPerm === "unknown") &&
      !options?.autoRequestMicIfPrompt
    ) {
      return {
        stage: "needs_mic_permission_explain",
        tab,
        micPermission: micPerm,
      };
    }

    try {
      const mic = await acquireMicrophoneStream(options?.deviceId, {
        preserveExistingStreams: true,
        getUserMedia: options?.getUserMedia,
      });
      return {
        stage: "ready",
        tab,
        mic,
        micPermission: "granted",
      };
    } catch (micErr: any) {
      const failedPerm = classifyMediaErrorPermission(micErr, "microphone");
      const finalPerm: PermissionStatus =
        failedPerm !== "unknown" ? failedPerm : "unavailable";
      return {
        stage: "needs_mic_fallback",
        tab,
        micPermission: finalPerm,
        reason:
          micErr?.message ||
          getPermissionRecoveryInstructions("microphone", finalPerm),
      };
    }
  } catch (unexpectedErr) {
    stopStreamTracks(tab.fullStream);
    throw unexpectedErr;
  }
}

// Lightweight live microphone tester for Settings -> Microphone Settings
export async function startMicrophoneInputTest(options: {
  deviceId?: string;
  audioContext?: AudioContext | null;
  onLevel: (rms: number) => void;
  onSpectrum: (bins: number[]) => void;
}): Promise<() => Promise<void>> {
  const ctx = options.audioContext || unlockAudioContextSync();
  const acquired = await acquireMicrophoneStream(options.deviceId);
  if (!ctx) {
    stopStreamTracks(acquired.fullStream);
    throw new Error("Web Audio API is not supported in this browser.");
  }
  if (ctx.state === "suspended" || (ctx.state as string) === "interrupted") {
    await ctx.resume().catch(() => {});
  }

  const source = ctx.createMediaStreamSource(acquired.audioStream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.78;
  source.connect(analyser);

  const freqData = new Uint8Array(analyser.frequencyBinCount);
  const timeData = new Float32Array(analyser.fftSize);
  let active = true;
  let rafId = 0;

  const tick = () => {
    if (!active) return;
    analyser.getByteFrequencyData(freqData);
    analyser.getFloatTimeDomainData(timeData);

    let sumSq = 0;
    for (let i = 0; i < timeData.length; i++) {
      sumSq += timeData[i] * timeData[i];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, timeData.length));
    options.onLevel(rms);

    const usableBins = Math.min(freqData.length, WAVEFORM_BAR_COUNT);
    const bins = Array.from({ length: WAVEFORM_BAR_COUNT }, (_, i) => {
      const binIndex = Math.floor((i / WAVEFORM_BAR_COUNT) * usableBins);
      const normalized = freqData[binIndex] / 255;
      return Math.max(0.12, Math.min(1, normalized * 1.25));
    });
    options.onSpectrum(bins);
    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);

  return async () => {
    active = false;
    cancelAnimationFrame(rafId);
    try {
      source.disconnect();
    } catch {}
    if (ctx.state !== "closed") {
      await ctx.close().catch(() => {});
    }
    stopStreamTracks(acquired.fullStream);
    options.onLevel(0);
    options.onSpectrum(EMPTY_SPECTRUM_BINS);
  };
}

export interface AudioChunkPayload {
  seq: number;
  timestamp: string;
  mimeType: string;
  audioBase64: string;
  acousticFeatures: AcousticFeatures;
}

export interface RecordedAudioResult {
  blob: Blob;
  mimeType: string;
}

export interface TabFrameCapturePayload {
  imageBase64: string;
  mimeType: string;
  capturedAt: number;
  trigger: "initial" | "periodic" | "speaker_change" | "manual";
}

export interface SourceDisconnectEvent {
  source: "tab" | "microphone";
  kind: "disconnected" | "revoked" | "reconnected" | "muted" | "unmuted";
  message: string;
}

const WORKLET_PROCESSOR_CODE = `
class VinxaPcmProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const channel = input[0];
      const copy = new Float32Array(channel.length);
      copy.set(channel);
      this.port.postMessage(copy, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor('vinxa-pcm-processor', VinxaPcmProcessor);
`;

const MAX_FALLBACK_WAV_SAMPLES = SAMPLE_RATE_16K * 60 * 12; // ~12 min (~23MB) safety cap

function computeAnalyserRms(analyser: AnalyserNode | null, buf: Float32Array<ArrayBuffer>): number {
  if (!analyser) return 0;
  try {
    analyser.getFloatTimeDomainData(buf);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i++) {
      sumSq += buf[i] * buf[i];
    }
    return Math.sqrt(sumSq / Math.max(1, buf.length));
  } catch {
    return 0;
  }
}

export class AudioCapturePipeline {
  private mode: CaptureSource;
  private tabAcquired: AcquiredCaptureStream | null = null;
  private micAcquired: AcquiredCaptureStream | null = null;
  private micPermission: PermissionStatus;

  private preUnlockedCtx: AudioContext | null;
  private audioCtx: AudioContext | null = null;

  private tabSourceNode: MediaStreamAudioSourceNode | null = null;
  private tabAnalyserNode: AnalyserNode | null = null;
  private tabGainNode: GainNode | null = null;

  private micSourceNode: MediaStreamAudioSourceNode | null = null;
  private micAnalyserNode: AnalyserNode | null = null;
  private micGainNode: GainNode | null = null;

  private mixBusNode: GainNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private mixDestinationNode: MediaStreamAudioDestinationNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private workletUrl: string | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silenceGain: GainNode | null = null;

  private spectrumRafId: number | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private recordedMimeType = "";
  private fallbackPcmArchive: Int16Array[] = [];
  private fallbackPcmArchiveSamples = 0;

  private connectedTrackIds = new Set<string>();
  private tabTrackCleanup: Array<() => void> = [];
  private micTrackCleanup: Array<() => void> = [];
  private permissionUnsubscribe: (() => void) | null = null;

  private segmenter = new VadChunkSegmenter();
  private seqCounter = 1;
  private framesReceived = 0;
  private paused = false;
  private muted = false;
  private interrupted = false;
  private stopped = false;

  private tabStatus: SourceChannelStatus;
  private micStatus: SourceChannelStatus;
  private lastTabRms = 0;
  private lastMicRms = 0;
  private tabVadTimeBuf = new Float32Array(128);
  private micVadTimeBuf = new Float32Array(128);

  private tabVideoEl: HTMLVideoElement | null = null;
  private tabCanvasEl: HTMLCanvasElement | null = null;
  private tabFrameInterval: ReturnType<typeof setInterval> | null = null;
  private tabFrameInitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTabFrameCapturedAt = 0;

  private visibilityHandler: (() => void) | null = null;
  private deviceChangeHandler: (() => void) | null = null;
  private gestureResumeHandler: (() => void) | null = null;

  private onChunk: (chunk: AudioChunkPayload) => void;
  private onLevel?: (rms: number, isActive: boolean) => void;
  private onSpectrum?: (bins: number[]) => void;
  private onStreamEnded?: (reason: string) => void;
  private onInterruptionChange?: (interrupted: boolean, reason: string) => void;
  private onDeviceChange?: (newLabel: string) => void;
  private onSourcesChange?: (snapshot: CaptureSourcesSnapshot) => void;
  private onSourceEvent?: (event: SourceDisconnectEvent) => void;
  private onTabFrame?: (frame: TabFrameCapturePayload) => void;

  constructor(options: {
    mode?: CaptureSource;
    acquired?: AcquiredCaptureStream;
    tabAcquired?: AcquiredCaptureStream | null;
    micAcquired?: AcquiredCaptureStream | null;
    initialMicPermission?: PermissionStatus;
    audioContext?: AudioContext | null;
    onChunk: (chunk: AudioChunkPayload) => void;
    onLevel?: (rms: number, isActive: boolean) => void;
    onSpectrum?: (bins: number[]) => void;
    onStreamEnded?: (reason: string) => void;
    onInterruptionChange?: (interrupted: boolean, reason: string) => void;
    onDeviceChange?: (newLabel: string) => void;
    onSourcesChange?: (snapshot: CaptureSourcesSnapshot) => void;
    onSourceEvent?: (event: SourceDisconnectEvent) => void;
    onTabFrame?: (frame: TabFrameCapturePayload) => void;
  }) {
    const inferredMode: CaptureSource =
      options.mode || (options.tabAcquired ? "tab" : "microphone");
    this.mode = inferredMode;

    if (inferredMode === "tab") {
      this.tabAcquired = options.tabAcquired || options.acquired || null;
      this.micAcquired = options.micAcquired || null;
    } else {
      this.tabAcquired = null;
      this.micAcquired = options.micAcquired || options.acquired || null;
    }

    this.micPermission =
      options.initialMicPermission ||
      (this.micAcquired ? "granted" : "unknown");

    this.preUnlockedCtx = options.audioContext || null;
    this.onChunk = options.onChunk;
    this.onLevel = options.onLevel;
    this.onSpectrum = options.onSpectrum;
    this.onStreamEnded = options.onStreamEnded;
    this.onInterruptionChange = options.onInterruptionChange;
    this.onDeviceChange = options.onDeviceChange;
    this.onSourcesChange = options.onSourcesChange;
    this.onSourceEvent = options.onSourceEvent;
    this.onTabFrame = options.onTabFrame;

    this.tabStatus = {
      requested: this.mode === "tab",
      active: false,
      state: "off",
      label: this.tabAcquired?.sourceLabel || (this.mode === "tab" ? "Browser Tab Audio" : "Not Used (Mic Mode)"),
      permission: this.mode === "tab" ? (this.tabAcquired ? "granted" : "prompt") : "unknown",
      rmsLevel: 0,
      soundDetected: false,
    };

    this.micStatus = {
      requested: true,
      active: false,
      state: this.micAcquired
        ? "off"
        : this.micPermission === "denied"
        ? "denied"
        : this.micPermission === "revoked"
        ? "revoked"
        : this.micPermission === "unavailable" || this.micPermission === "unsupported"
        ? "unavailable"
        : "off",
      label: this.micAcquired?.sourceLabel || "Microphone",
      deviceId: this.micAcquired?.deviceId,
      permission: this.micPermission,
      rmsLevel: 0,
      soundDetected: false,
    };
  }

  getSourcesSnapshot(): CaptureSourcesSnapshot {
    const tabActive = this.tabStatus.state === "active";
    const micActive = this.micStatus.state === "active";
    return {
      mode: this.mode,
      tab: { ...this.tabStatus, active: tabActive },
      microphone: { ...this.micStatus, active: micActive },
      combinedActive: this.mode === "tab" && tabActive && micActive,
    };
  }

  private emitSourcesSnapshot() {
    this.onSourcesChange?.(this.getSourcesSnapshot());
  }

  private handleIncomingFloatFrame(input: Float32Array, sampleRate: number) {
    this.framesReceived += 1;
    if (this.stopped || this.paused || this.interrupted) {
      this.onLevel?.(0, false);
      return;
    }

    // In mic-only mode, muting suppresses the single channel completely.
    // In tab+mic mode, muting only zeroes micGainNode so tab audio continues!
    if (this.mode === "microphone" && this.muted) {
      this.onLevel?.(0, false);
      return;
    }

    let sumSq = 0;
    for (let i = 0; i < input.length; i++) {
      sumSq += input[i] * input[i];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, input.length));
    const isActive = rms >= this.segmenter.getDynamicThreshold();
    this.onLevel?.(rms, isActive);

    const resampled = downsampleTo16k(input, sampleRate);
    if (
      !this.mediaRecorder &&
      this.fallbackPcmArchiveSamples < MAX_FALLBACK_WAV_SAMPLES
    ) {
      this.fallbackPcmArchive.push(resampled);
      this.fallbackPcmArchiveSamples += resampled.length;
    }

    const tabRms =
      this.mode === "tab" && this.tabStatus.state === "active"
        ? computeAnalyserRms(this.tabAnalyserNode, this.tabVadTimeBuf)
        : 0;
    const micRms =
      this.micStatus.state === "active" && !this.muted
        ? this.mode === "microphone"
          ? rms
          : computeAnalyserRms(this.micAnalyserNode, this.micVadTimeBuf)
        : 0;

    const segments = this.segmenter.pushFrame(resampled, rms, {
      micRms,
      tabRms,
    });
    for (const seg of segments) {
      this.dispatchSegment(seg.pcm16, seg.acousticFeatures);
    }
  }

  private dispatchSegment(pcm16: Int16Array, acousticFeatures: AcousticFeatures) {
    const audioBase64 = encodeWavBase64(pcm16, SAMPLE_RATE_16K);
    const seq = this.seqCounter++;
    const timestamp = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

    this.onChunk({
      seq,
      timestamp,
      mimeType: "audio/wav",
      audioBase64,
      acousticFeatures,
    });
  }

  private flushPendingSpeech(forceMinOverride: boolean) {
    const seg = this.segmenter.flush(forceMinOverride);
    if (seg) {
      this.dispatchSegment(seg.pcm16, seg.acousticFeatures);
    }
  }

  private clearTabListeners() {
    while (this.tabTrackCleanup.length > 0) {
      const fn = this.tabTrackCleanup.pop();
      try {
        fn?.();
      } catch {}
    }
  }

  private clearMicListeners() {
    while (this.micTrackCleanup.length > 0) {
      const fn = this.micTrackCleanup.pop();
      try {
        fn?.();
      } catch {}
    }
  }

  private connectTabSourceToGraph(acquired: AcquiredCaptureStream) {
    if (!this.audioCtx || !this.mixBusNode) return;
    const liveAudioTracks = acquired.audioStream
      .getAudioTracks()
      .filter((t) => t.readyState === "live" && !this.connectedTrackIds.has(t.id));
    if (liveAudioTracks.length === 0) {
      throw new Error("Shared browser tab audio track is unavailable or already attached.");
    }

    liveAudioTracks.forEach((t) => this.connectedTrackIds.add(t.id));
    const uniqueStream = new MediaStream(liveAudioTracks);

    const source = this.audioCtx.createMediaStreamSource(uniqueStream);
    const analyser = this.audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.72;
    const gain = this.audioCtx.createGain();
    gain.gain.value = this.paused ? 0 : 1.0;

    source.connect(analyser);
    source.connect(gain);
    gain.connect(this.mixBusNode);

    this.tabSourceNode = source;
    this.tabAnalyserNode = analyser;
    this.tabGainNode = gain;
    this.tabStatus = {
      requested: true,
      active: true,
      state: this.paused ? "paused" : "active",
      label: acquired.sourceLabel || "Browser Tab Audio",
      permission: "granted",
      rmsLevel: 0,
      soundDetected: false,
    };

    this.clearTabListeners();
    for (const track of acquired.fullStream.getTracks()) {
      const onEnded = () => {
        if (this.stopped) return;
        this.clearTabListeners();
        this.tabStatus = {
          ...this.tabStatus,
          active: false,
          state: "revoked",
          permission: "revoked",
          rmsLevel: 0,
          soundDetected: false,
        };
        this.flushPendingSpeech(true);
        // Clean up microphone stream if tab share stopped so no hidden mic stays active
        if (this.micAcquired) {
          this.detachMicrophone("off", "Stopped because browser tab sharing ended.", false);
        }
        this.emitSourcesSnapshot();
        this.onStreamEnded?.("Browser tab sharing was stopped.");
      };
      track.addEventListener("ended", onEnded);
      this.tabTrackCleanup.push(() => track.removeEventListener("ended", onEnded));
    }
  }

  private connectMicSourceToGraph(acquired: AcquiredCaptureStream) {
    if (!this.audioCtx || !this.mixBusNode) return;
    const liveAudioTracks = acquired.audioStream
      .getAudioTracks()
      .filter((t) => t.readyState === "live" && !this.connectedTrackIds.has(t.id));
    if (liveAudioTracks.length === 0) {
      throw new Error("Microphone track is unavailable or already connected.");
    }

    liveAudioTracks.forEach((t) => this.connectedTrackIds.add(t.id));
    const uniqueStream = new MediaStream(liveAudioTracks);

    const source = this.audioCtx.createMediaStreamSource(uniqueStream);
    const analyser = this.audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.72;
    const gain = this.audioCtx.createGain();
    // Slight 0.92 weighting avoids clipping when tab + local speech overlap
    gain.gain.value = this.paused || this.muted ? 0 : this.mode === "tab" ? 0.92 : 1.0;

    source.connect(analyser);
    source.connect(gain);
    gain.connect(this.mixBusNode);

    this.micSourceNode = source;
    this.micAnalyserNode = analyser;
    this.micGainNode = gain;
    this.micPermission = "granted";

    this.micStatus = {
      requested: true,
      active: !this.muted && !this.paused,
      state: this.paused ? "paused" : this.muted ? "muted" : "active",
      label: acquired.sourceLabel || "Microphone",
      deviceId: acquired.deviceId,
      permission: "granted",
      rmsLevel: 0,
      soundDetected: false,
    };

    this.clearMicListeners();
    for (const track of acquired.fullStream.getTracks()) {
      const onEnded = async () => {
        if (this.stopped) return;
        const latestPerm = await queryMicrophonePermission("granted").catch(() => "unknown" as const);
        const nextState: SourceTrackState =
          latestPerm === "denied" || latestPerm === "revoked" ? "revoked" : "disconnected";
        const msg =
          nextState === "revoked"
            ? "Microphone permission was revoked."
            : "Microphone disconnected or unplugged.";

        if (this.mode === "tab") {
          this.detachMicrophone(nextState, `${msg} Continuing with Browser Tab Audio only.`, true);
        } else {
          this.clearMicListeners();
          this.micStatus = {
            ...this.micStatus,
            active: false,
            state: nextState,
            permission: nextState === "revoked" ? "revoked" : this.micStatus.permission,
            rmsLevel: 0,
            soundDetected: false,
          };
          this.flushPendingSpeech(true);
          this.emitSourcesSnapshot();
          this.onStreamEnded?.(msg);
        }
      };

      const onMute = () => {
        if (this.stopped || this.muted) return;
        if (this.mode === "microphone") {
          this.interrupted = true;
          this.flushPendingSpeech(true);
          this.onInterruptionChange?.(
            true,
            "Microphone audio was muted or interrupted by the system."
          );
        } else {
          this.micStatus = {
            ...this.micStatus,
            active: false,
            state: "muted",
            rmsLevel: 0,
            soundDetected: false,
          };
          this.emitSourcesSnapshot();
          this.onSourceEvent?.({
            source: "microphone",
            kind: "muted",
            message: "Microphone track was muted by the system; Tab Audio continues.",
          });
        }
      };

      const onUnmute = () => {
        if (this.stopped) return;
        if (this.mode === "microphone" && this.interrupted) {
          this.interrupted = false;
          if (
            this.audioCtx &&
            (this.audioCtx.state === "suspended" ||
              (this.audioCtx.state as string) === "interrupted")
          ) {
            this.audioCtx.resume().catch(() => {});
          }
          this.onInterruptionChange?.(false, "");
        } else if (this.mode === "tab" && !this.muted && !this.paused) {
          this.micStatus = {
            ...this.micStatus,
            active: true,
            state: "active",
          };
          this.emitSourcesSnapshot();
          this.onSourceEvent?.({
            source: "microphone",
            kind: "unmuted",
            message: "Microphone audio resumed.",
          });
        }
      };

      track.addEventListener("ended", onEnded);
      track.addEventListener("mute", onMute);
      track.addEventListener("unmute", onUnmute);
      this.micTrackCleanup.push(() => {
        track.removeEventListener("ended", onEnded);
        track.removeEventListener("mute", onMute);
        track.removeEventListener("unmute", onUnmute);
      });
    }
  }

  private disconnectMicNodesOnly() {
    this.clearMicListeners();
    if (this.micAcquired) {
      for (const track of this.micAcquired.fullStream.getTracks()) {
        this.connectedTrackIds.delete(track.id);
      }
    }
    try {
      this.micSourceNode?.disconnect();
    } catch {}
    try {
      this.micAnalyserNode?.disconnect();
    } catch {}
    try {
      this.micGainNode?.disconnect();
    } catch {}
    this.micSourceNode = null;
    this.micAnalyserNode = null;
    this.micGainNode = null;
  }

  detachMicrophone(
    nextState: SourceTrackState,
    message: string,
    emitEvent = true
  ) {
    this.disconnectMicNodesOnly();
    if (this.micAcquired) {
      stopStreamTracks(this.micAcquired.fullStream);
      stopStreamTracks(this.micAcquired.audioStream);
      this.micAcquired = null;
    }
    this.micStatus = {
      ...this.micStatus,
      active: false,
      state: nextState,
      permission: nextState === "revoked" ? "revoked" : this.micStatus.permission,
      rmsLevel: 0,
      soundDetected: false,
    };
    this.lastMicRms = 0;
    this.emitSourcesSnapshot();
    if (emitEvent && message) {
      this.onSourceEvent?.({
        source: "microphone",
        kind: nextState === "revoked" ? "revoked" : "disconnected",
        message,
      });
    }
  }

  attachMicrophone(acquired: AcquiredCaptureStream) {
    if (this.stopped || !this.audioCtx || !this.mixBusNode) {
      stopStreamTracks(acquired.fullStream);
      throw new Error("Recording pipeline is not active.");
    }
    if (this.micAcquired) {
      this.disconnectMicNodesOnly();
      stopStreamTracks(this.micAcquired.fullStream);
      stopStreamTracks(this.micAcquired.audioStream);
    }
    this.micAcquired = acquired;
    this.muted = false;
    this.connectMicSourceToGraph(acquired);
    this.emitSourcesSnapshot();
    this.onSourceEvent?.({
      source: "microphone",
      kind: "reconnected",
      message: `Microphone (${acquired.sourceLabel}) connected.`,
    });
  }

  private async verifyLiveCapture(): Promise<void> {
    if (!this.audioCtx) {
      throw new Error("AudioContext was not initialized.");
    }

    if (this.mode === "microphone") {
      const micTrack = this.micAcquired?.audioStream.getAudioTracks()[0];
      if (!micTrack || micTrack.readyState !== "live") {
        throw new Error("Microphone track is not active.");
      }
      if (micTrack.muted) {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            micTrack.removeEventListener("unmute", onUnmute);
            if (micTrack.muted || micTrack.readyState !== "live") {
              reject(
                new Error(
                  "Microphone opened, but the device is muted at the system or hardware level. Unmute your microphone and try again."
                )
              );
            } else {
              resolve();
            }
          }, 1200);
          const onUnmute = () => {
            clearTimeout(timeout);
            micTrack.removeEventListener("unmute", onUnmute);
            resolve();
          };
          micTrack.addEventListener("unmute", onUnmute);
        });
      }
    } else {
      const tabTrack = this.tabAcquired?.audioStream.getAudioTracks()[0];
      if (!tabTrack || tabTrack.readyState !== "live") {
        throw new Error("Shared browser tab audio track is not active.");
      }
    }

    // Verify Web Audio graph is running and actually delivering live PCM frames
    if (this.framesReceived < 2 || this.audioCtx.state !== "running") {
      await new Promise<void>((resolve, reject) => {
        const startTime = Date.now();
        const check = () => {
          if (this.stopped) {
            reject(new Error("Recording stopped before audio capture stabilized."));
            return;
          }
          if (
            this.audioCtx &&
            this.audioCtx.state === "running" &&
            this.framesReceived >= 2
          ) {
            resolve();
            return;
          }
          if (Date.now() - startTime > 2200) {
            if (this.audioCtx && this.audioCtx.state !== "running") {
              reject(
                new Error(
                  "Browser blocked audio processing until a user interaction. Click Start again to capture audio."
                )
              );
            } else {
              reject(
                new Error(
                  "Audio stream connected, but no live audio frames were delivered by the browser."
                )
              );
            }
            return;
          }
          setTimeout(check, 25);
        };
        check();
      });
    }
  }

  async start(): Promise<void> {
    if (this.mode === "tab") {
      const tabTracks = this.tabAcquired?.audioStream.getAudioTracks() || [];
      if (tabTracks.length === 0 || tabTracks.every((t) => t.readyState !== "live")) {
        throw new Error("No live browser tab audio track available for capture.");
      }
    } else {
      const micTracks = this.micAcquired?.audioStream.getAudioTracks() || [];
      if (micTracks.length === 0 || micTracks.every((t) => t.readyState !== "live")) {
        throw new Error("No live microphone audio track available for capture.");
      }
    }

    const ctx = this.preUnlockedCtx || unlockAudioContextSync();
    if (!ctx) {
      throw new Error("Web Audio API is unavailable in this browser.");
    }
    this.audioCtx = ctx;

    if (ctx.state === "suspended" || (ctx.state as string) === "interrupted") {
      await ctx.resume().catch(() => {});
    }

    if (
      typeof window !== "undefined" &&
      (ctx.state === "suspended" || (ctx.state as string) === "interrupted")
    ) {
      const unlockOnGesture = () => {
        if (!this.stopped && this.audioCtx && this.audioCtx.state === "suspended") {
          this.audioCtx.resume().catch(() => {});
        }
        window.removeEventListener("pointerdown", unlockOnGesture, true);
        window.removeEventListener("keydown", unlockOnGesture, true);
        this.gestureResumeHandler = null;
      };
      this.gestureResumeHandler = unlockOnGesture;
      window.addEventListener("pointerdown", unlockOnGesture, true);
      window.addEventListener("keydown", unlockOnGesture, true);
    }

    ctx.onstatechange = () => {
      if (this.stopped) return;
      const stateStr = ctx.state as string;
      if (stateStr === "interrupted") {
        this.interrupted = true;
        this.flushPendingSpeech(true);
        this.onInterruptionChange?.(
          true,
          "Browser paused audio capture (app backgrounded or OS audio interruption)."
        );
      } else if (stateStr === "suspended" && !this.paused) {
        ctx.resume().catch(() => {});
      } else if (stateStr === "running" && this.interrupted) {
        this.interrupted = false;
        this.onInterruptionChange?.(false, "");
      }
    };

    const mixBus = ctx.createGain();
    mixBus.gain.value = 1.0;

    // Gentle speech limiter prevents clipping when remote tab audio and local mic speak concurrently
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.16;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    const silence = ctx.createGain();
    silence.gain.value = 0;

    const mixDest = ctx.createMediaStreamDestination();

    mixBus.connect(compressor);
    compressor.connect(analyser);
    compressor.connect(mixDest);

    this.mixBusNode = mixBus;
    this.compressorNode = compressor;
    this.analyserNode = analyser;
    this.silenceGain = silence;
    this.mixDestinationNode = mixDest;

    // Connect active source(s) to shared mixBus without any speaker playback loopback
    if (this.mode === "tab" && this.tabAcquired) {
      this.connectTabSourceToGraph(this.tabAcquired);
      if (this.micAcquired) {
        this.connectMicSourceToGraph(this.micAcquired);
      }
    } else if (this.micAcquired) {
      this.connectMicSourceToGraph(this.micAcquired);
    }

    let usingWorklet = false;
    if (typeof AudioWorkletNode !== "undefined" && ctx.audioWorklet) {
      try {
        const blob = new Blob([WORKLET_PROCESSOR_CODE], {
          type: "application/javascript",
        });
        const workletUrl = URL.createObjectURL(blob);
        this.workletUrl = workletUrl;
        await ctx.audioWorklet.addModule(workletUrl);
        const worklet = new AudioWorkletNode(ctx, "vinxa-pcm-processor");
        worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
          if (event.data instanceof Float32Array) {
            this.handleIncomingFloatFrame(event.data, ctx.sampleRate);
          }
        };
        compressor.connect(worklet);
        worklet.connect(silence);
        silence.connect(ctx.destination);
        this.workletNode = worklet;
        usingWorklet = true;
      } catch {
        if (this.workletUrl) {
          URL.revokeObjectURL(this.workletUrl);
          this.workletUrl = null;
        }
      }
    }

    if (!usingWorklet) {
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        const input = event.inputBuffer.getChannelData(0);
        this.handleIncomingFloatFrame(input, ctx.sampleRate);
      };
      compressor.connect(processor);
      processor.connect(silence);
      silence.connect(ctx.destination);
      this.processorNode = processor;
    }

    try {
      await this.verifyLiveCapture();
    } catch (verifyErr) {
      await this.stop().catch(() => {});
      throw verifyErr;
    }

    if (typeof requestAnimationFrame === "function" && (this.onSpectrum || this.onSourcesChange)) {
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const tabTimeBuf = new Float32Array(128);
      const micTimeBuf = new Float32Array(128);
      let lastEmit = 0;
      let lastSourceEmit = 0;
      const updateSpectrum = (now: number) => {
        if (this.stopped) return;
        if (now - lastEmit >= 45) {
          lastEmit = now;
          if (
            this.paused ||
            this.interrupted ||
            (this.mode === "microphone" && this.muted)
          ) {
            this.onSpectrum?.(EMPTY_SPECTRUM_BINS);
            this.lastTabRms = 0;
            this.lastMicRms = 0;
          } else {
            analyser.getByteFrequencyData(freqData);
            const usableBins = Math.min(freqData.length, WAVEFORM_BAR_COUNT);
            const next = Array.from({ length: WAVEFORM_BAR_COUNT }, (_, i) => {
              const binIndex = Math.floor((i / WAVEFORM_BAR_COUNT) * usableBins);
              const normalized = freqData[binIndex] / 255;
              return Math.max(0.12, Math.min(1, normalized * 1.25));
            });
            this.onSpectrum?.(next);

            this.lastTabRms =
              this.tabStatus.state === "active"
                ? computeAnalyserRms(this.tabAnalyserNode, tabTimeBuf)
                : 0;
            this.lastMicRms =
              this.micStatus.state === "active" && !this.muted
                ? computeAnalyserRms(this.micAnalyserNode, micTimeBuf)
                : 0;
          }
        }
        if (now - lastSourceEmit >= 140) {
          lastSourceEmit = now;
          const prevTabSound = this.tabStatus.soundDetected;
          const prevMicSound = this.micStatus.soundDetected;
          const nextTabSound =
            this.tabStatus.state === "active" && this.lastTabRms >= 0.0025;
          const nextMicSound =
            this.micStatus.state === "active" &&
            !this.muted &&
            this.lastMicRms >= 0.0025;
          this.tabStatus = {
            ...this.tabStatus,
            rmsLevel: this.lastTabRms,
            soundDetected: nextTabSound,
          };
          this.micStatus = {
            ...this.micStatus,
            rmsLevel: this.lastMicRms,
            soundDetected: nextMicSound,
          };
          if (
            prevTabSound !== nextTabSound ||
            prevMicSound !== nextMicSound ||
            nextTabSound ||
            nextMicSound
          ) {
            this.emitSourcesSnapshot();
          }
          if (!prevTabSound && nextTabSound && this.onTabFrame) {
            void this.captureTabVideoFrameNow("speaker_change");
          }
        }
        this.spectrumRafId = requestAnimationFrame(updateSpectrum);
      };
      this.spectrumRafId = requestAnimationFrame(updateSpectrum);
    }

    // Dynamic MediaRecorder recording the mixed synchronized audio stream
    if (typeof MediaRecorder !== "undefined") {
      try {
        const recordTargetStream =
          mixDest.stream.getAudioTracks().length > 0
            ? mixDest.stream
            : this.tabAcquired?.audioStream || this.micAcquired?.audioStream;
        if (recordTargetStream) {
          const chosenType = pickSupportedRecordingMimeType((t) =>
            MediaRecorder.isTypeSupported(t)
          );
          const recorder = chosenType
            ? new MediaRecorder(recordTargetStream, { mimeType: chosenType })
            : new MediaRecorder(recordTargetStream);
          this.recordedMimeType = recorder.mimeType || chosenType || "audio/webm";
          this.recordedChunks = [];
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              this.recordedChunks.push(ev.data);
            }
          };
          recorder.start(2000);
          this.mediaRecorder = recorder;
        }
      } catch {
        this.mediaRecorder = null;
      }
    }

    // Watch OS/browser permission revocation while recording
    this.permissionUnsubscribe = watchMicrophonePermission((nextPerm) => {
      if (this.stopped) return;
      this.micPermission = nextPerm;
      if (
        (nextPerm === "revoked" || nextPerm === "denied") &&
        this.micAcquired
      ) {
        const msg = getPermissionRecoveryInstructions("microphone", "revoked");
        if (this.mode === "tab") {
          this.detachMicrophone("revoked", `Microphone permission was revoked. Continuing with Browser Tab Audio only.`, true);
        } else {
          this.micStatus = {
            ...this.micStatus,
            active: false,
            state: "revoked",
            permission: "revoked",
            rmsLevel: 0,
            soundDetected: false,
          };
          this.flushPendingSpeech(true);
          this.emitSourcesSnapshot();
          this.onStreamEnded?.(msg);
        }
      } else {
        this.micStatus = {
          ...this.micStatus,
          permission: nextPerm,
        };
        this.emitSourcesSnapshot();
      }
    });

    // Handle returning from background / screen lock on mobile browsers
    if (typeof document !== "undefined") {
      this.visibilityHandler = () => {
        if (
          document.visibilityState === "visible" &&
          !this.stopped &&
          !this.paused &&
          this.audioCtx &&
          (this.audioCtx.state === "suspended" ||
            (this.audioCtx.state as string) === "interrupted")
        ) {
          this.audioCtx.resume().catch(() => {});
        }
      };
      document.addEventListener("visibilitychange", this.visibilityHandler);
    }

    // Handle microphone hardware changes/disconnects
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.addEventListener) {
      this.deviceChangeHandler = async () => {
        if (this.stopped || !this.micAcquired) return;
        const tracks = this.micAcquired.audioStream.getAudioTracks();
        if (tracks.some((t) => t.readyState === "ended")) {
          if (this.mode === "tab") {
            this.detachMicrophone(
              "disconnected",
              "Microphone input device was disconnected. Tab audio continues.",
              true
            );
          } else {
            this.flushPendingSpeech(true);
            this.micStatus = {
              ...this.micStatus,
              active: false,
              state: "disconnected",
              rmsLevel: 0,
              soundDetected: false,
            };
            this.emitSourcesSnapshot();
            this.onStreamEnded?.("Audio input device was disconnected.");
          }
          return;
        }
        const activeTrack = tracks[0];
        const nextLabel = activeTrack?.label?.trim();
        if (nextLabel && nextLabel !== this.micStatus.label) {
          this.micStatus = {
            ...this.micStatus,
            label: nextLabel,
          };
          this.emitSourcesSnapshot();
          if (this.mode === "microphone") {
            this.onDeviceChange?.(nextLabel);
          }
        }
      };
      navigator.mediaDevices.addEventListener(
        "devicechange",
        this.deviceChangeHandler
      );
    }

    this.startTabVisualMonitor();
    this.emitSourcesSnapshot();
  }

  private getLiveTabVideoTrack(): MediaStreamTrack | null {
    const fullStream = this.tabAcquired?.fullStream as MediaStream | undefined;
    if (!fullStream || typeof fullStream.getVideoTracks !== "function") {
      return null;
    }
    const tracks = fullStream.getVideoTracks().filter((t) => t.readyState === "live");
    return tracks[0] || null;
  }

  private startTabVisualMonitor() {
    if (
      !this.onTabFrame ||
      this.mode !== "tab" ||
      typeof document === "undefined"
    ) {
      return;
    }
    const videoTrack = this.getLiveTabVideoTrack();
    if (!videoTrack) return;

    try {
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.srcObject = new MediaStream([videoTrack]);
      video.play().catch(() => {});
      this.tabVideoEl = video;
      this.tabCanvasEl = document.createElement("canvas");

      this.tabFrameInitTimer = setTimeout(() => {
        if (!this.stopped && !this.paused) {
          void this.captureTabVideoFrameNow("initial");
        }
      }, 1100);

      this.tabFrameInterval = setInterval(() => {
        if (!this.stopped && !this.paused) {
          void this.captureTabVideoFrameNow("periodic");
        }
      }, 9000);
    } catch {
      this.tabVideoEl = null;
      this.tabCanvasEl = null;
    }
  }

  async captureTabVideoFrameNow(
    trigger: "initial" | "periodic" | "speaker_change" | "manual" = "manual"
  ): Promise<TabFrameCapturePayload | null> {
    if (this.stopped || this.mode !== "tab" || typeof document === "undefined") {
      return null;
    }
    const now = Date.now();
    if (trigger !== "manual" && now - this.lastTabFrameCapturedAt < 3800) {
      return null;
    }
    const videoTrack = this.getLiveTabVideoTrack();
    if (!videoTrack || !this.tabVideoEl || !this.tabCanvasEl) {
      return null;
    }
    if (
      this.tabVideoEl.readyState < 2 ||
      this.tabVideoEl.videoWidth <= 0 ||
      this.tabVideoEl.videoHeight <= 0
    ) {
      return null;
    }

    try {
      const maxWidth = 960;
      const srcW = this.tabVideoEl.videoWidth;
      const srcH = this.tabVideoEl.videoHeight;
      const scale = srcW > maxWidth ? maxWidth / srcW : 1;
      const w = Math.max(160, Math.round(srcW * scale));
      const h = Math.max(90, Math.round(srcH * scale));
      this.tabCanvasEl.width = w;
      this.tabCanvasEl.height = h;
      const ctx2d = this.tabCanvasEl.getContext("2d");
      if (!ctx2d) return null;
      ctx2d.drawImage(this.tabVideoEl, 0, 0, w, h);
      const dataUrl = this.tabCanvasEl.toDataURL("image/jpeg", 0.68);
      const commaIdx = dataUrl.indexOf(",");
      if (commaIdx === -1) return null;
      const imageBase64 = dataUrl.slice(commaIdx + 1);
      if (!imageBase64) return null;
      this.lastTabFrameCapturedAt = now;
      const frame: TabFrameCapturePayload = {
        imageBase64,
        mimeType: "image/jpeg",
        capturedAt: now,
        trigger,
      };
      this.onTabFrame?.(frame);
      return frame;
    } catch {
      return null;
    }
  }

  setPaused(paused: boolean) {
    if (paused && !this.paused) {
      this.flushPendingSpeech(true);
      this.onSpectrum?.(EMPTY_SPECTRUM_BINS);
      this.onLevel?.(0, false);
      if (this.tabGainNode) this.tabGainNode.gain.value = 0;
      if (this.micGainNode) this.micGainNode.gain.value = 0;
      if (this.tabStatus.state === "active") {
        this.tabStatus = {
          ...this.tabStatus,
          active: false,
          state: "paused",
          rmsLevel: 0,
          soundDetected: false,
        };
      }
      if (this.micStatus.state === "active" || this.micStatus.state === "muted") {
        this.micStatus = {
          ...this.micStatus,
          active: false,
          state: "paused",
          rmsLevel: 0,
          soundDetected: false,
        };
      }
      if (this.mediaRecorder && this.mediaRecorder.state === "recording") {
        try {
          this.mediaRecorder.pause();
        } catch {}
      }
    } else if (!paused && this.paused) {
      if (
        this.audioCtx &&
        (this.audioCtx.state === "suspended" ||
          (this.audioCtx.state as string) === "interrupted")
      ) {
        this.audioCtx.resume().catch(() => {});
      }
      if (this.tabGainNode && this.tabAcquired) {
        this.tabGainNode.gain.value = 1.0;
        this.tabStatus = {
          ...this.tabStatus,
          active: true,
          state: "active",
        };
      }
      if (this.micGainNode && this.micAcquired) {
        this.micGainNode.gain.value = this.muted
          ? 0
          : this.mode === "tab"
          ? 0.92
          : 1.0;
        this.micStatus = {
          ...this.micStatus,
          active: !this.muted,
          state: this.muted ? "muted" : "active",
        };
      }
      if (this.mediaRecorder && this.mediaRecorder.state === "paused") {
        try {
          this.mediaRecorder.resume();
        } catch {}
      }
    }
    this.paused = paused;
    this.emitSourcesSnapshot();
  }

  setMuted(muted: boolean) {
    if (muted && !this.muted && this.mode === "microphone") {
      this.flushPendingSpeech(true);
      this.onSpectrum?.(EMPTY_SPECTRUM_BINS);
      this.onLevel?.(0, false);
    }
    this.muted = muted;
    if (this.micAcquired) {
      for (const track of this.micAcquired.audioStream.getAudioTracks()) {
        track.enabled = !muted;
      }
    }
    if (this.micGainNode) {
      this.micGainNode.gain.value =
        muted || this.paused ? 0 : this.mode === "tab" ? 0.92 : 1.0;
    }
    if (this.micAcquired) {
      this.micStatus = {
        ...this.micStatus,
        active: !muted && !this.paused,
        state: this.paused ? "paused" : muted ? "muted" : "active",
        rmsLevel: muted ? 0 : this.micStatus.rmsLevel,
        soundDetected: muted ? false : this.micStatus.soundDetected,
      };
      this.emitSourcesSnapshot();
    }
  }

  async stop(): Promise<RecordedAudioResult | null> {
    if (this.stopped) return null;
    this.stopped = true;
    this.flushPendingSpeech(true);

    if (this.tabFrameInitTimer) {
      clearTimeout(this.tabFrameInitTimer);
      this.tabFrameInitTimer = null;
    }
    if (this.tabFrameInterval) {
      clearInterval(this.tabFrameInterval);
      this.tabFrameInterval = null;
    }
    if (this.tabVideoEl) {
      try {
        this.tabVideoEl.pause();
        this.tabVideoEl.srcObject = null;
      } catch {}
      this.tabVideoEl = null;
    }
    this.tabCanvasEl = null;

    this.clearTabListeners();
    this.clearMicListeners();
    this.permissionUnsubscribe?.();
    this.permissionUnsubscribe = null;

    if (this.visibilityHandler && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (this.gestureResumeHandler && typeof window !== "undefined") {
      window.removeEventListener("pointerdown", this.gestureResumeHandler, true);
      window.removeEventListener("keydown", this.gestureResumeHandler, true);
      this.gestureResumeHandler = null;
    }
    if (
      this.deviceChangeHandler &&
      typeof navigator !== "undefined" &&
      navigator.mediaDevices?.removeEventListener
    ) {
      navigator.mediaDevices.removeEventListener(
        "devicechange",
        this.deviceChangeHandler
      );
      this.deviceChangeHandler = null;
    }

    let recordedResult: RecordedAudioResult | null = null;
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      const rec = this.mediaRecorder;
      recordedResult = await new Promise<RecordedAudioResult | null>((resolve) => {
        const timer = setTimeout(() => {
          if (this.recordedChunks.length > 0) {
            const blob = new Blob(this.recordedChunks, {
              type: this.recordedMimeType || "audio/webm",
            });
            resolve(
              blob.size > 0
                ? { blob, mimeType: blob.type || this.recordedMimeType }
                : null
            );
          } else {
            resolve(null);
          }
        }, 750);
        rec.onstop = () => {
          clearTimeout(timer);
          if (this.recordedChunks.length > 0) {
            const blob = new Blob(this.recordedChunks, {
              type: this.recordedMimeType || "audio/webm",
            });
            resolve(
              blob.size > 0
                ? { blob, mimeType: blob.type || this.recordedMimeType }
                : null
            );
          } else {
            resolve(null);
          }
        };
        try {
          rec.stop();
        } catch {
          clearTimeout(timer);
          resolve(null);
        }
      });
    }
    this.mediaRecorder = null;
    this.recordedChunks = [];

    // Immediately stop all active capture tracks so browser mic/tab sharing ends right away
    if (this.tabAcquired) {
      stopStreamTracks(this.tabAcquired.fullStream);
      stopStreamTracks(this.tabAcquired.audioStream);
      this.tabAcquired = null;
    }
    if (this.micAcquired) {
      stopStreamTracks(this.micAcquired.fullStream);
      stopStreamTracks(this.micAcquired.audioStream);
      this.micAcquired = null;
    }
    this.connectedTrackIds.clear();
    if (this.mixDestinationNode?.stream) {
      stopStreamTracks(this.mixDestinationNode.stream);
    }
    this.mixDestinationNode = null;
    stopAllActiveCaptureStreams();

    // WAV fallback if MediaRecorder wasn't supported or produced 0 bytes
    if (!recordedResult && this.fallbackPcmArchiveSamples > 0) {
      const merged = new Int16Array(this.fallbackPcmArchiveSamples);
      let offset = 0;
      for (const part of this.fallbackPcmArchive) {
        merged.set(part, offset);
        offset += part.length;
      }
      const wavBytes = encodeWavBytes(merged, SAMPLE_RATE_16K);
      const wavBuffer = wavBytes.buffer.slice(
        wavBytes.byteOffset,
        wavBytes.byteOffset + wavBytes.byteLength
      ) as ArrayBuffer;
      recordedResult = {
        blob: new Blob([wavBuffer], { type: "audio/wav" }),
        mimeType: "audio/wav",
      };
    }
    this.fallbackPcmArchive = [];
    this.fallbackPcmArchiveSamples = 0;

    if (this.spectrumRafId !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this.spectrumRafId);
      }
      this.spectrumRafId = null;
    }
    this.onSpectrum?.(EMPTY_SPECTRUM_BINS);
    this.onLevel?.(0, false);

    try {
      this.workletNode?.disconnect();
    } catch {}
    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }
    try {
      this.processorNode?.disconnect();
    } catch {}
    try {
      this.analyserNode?.disconnect();
    } catch {}
    try {
      this.compressorNode?.disconnect();
    } catch {}
    try {
      this.mixBusNode?.disconnect();
    } catch {}
    try {
      this.tabSourceNode?.disconnect();
    } catch {}
    try {
      this.tabAnalyserNode?.disconnect();
    } catch {}
    try {
      this.tabGainNode?.disconnect();
    } catch {}
    try {
      this.micSourceNode?.disconnect();
    } catch {}
    try {
      this.micAnalyserNode?.disconnect();
    } catch {}
    try {
      this.micGainNode?.disconnect();
    } catch {}
    try {
      this.silenceGain?.disconnect();
    } catch {}

    this.workletNode = null;
    this.processorNode = null;
    this.analyserNode = null;
    this.compressorNode = null;
    this.mixBusNode = null;
    this.tabSourceNode = null;
    this.tabAnalyserNode = null;
    this.tabGainNode = null;
    this.micSourceNode = null;
    this.micAnalyserNode = null;
    this.micGainNode = null;
    this.silenceGain = null;

    if (this.audioCtx && this.audioCtx.state !== "closed") {
      this.audioCtx.onstatechange = null;
      await Promise.race([
        this.audioCtx.close().catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 400)),
      ]);
      this.audioCtx = null;
    }

    this.tabStatus = {
      ...this.tabStatus,
      active: false,
      state: "off",
      rmsLevel: 0,
      soundDetected: false,
    };
    this.micStatus = {
      ...this.micStatus,
      active: false,
      state: "off",
      rmsLevel: 0,
      soundDetected: false,
    };
    this.emitSourcesSnapshot();

    return recordedResult;
  }
}

// --- Bounded, Heartbeat-Protected WebSocket Client ---

const MAX_RECONNECT_ATTEMPTS = 8;
const RECONNECT_DELAYS_MS = [800, 1500, 3000, 5000, 8000, 12000, 15000, 20000];
const CONNECT_TIMEOUT_MS = 10000;
const HEARTBEAT_INTERVAL_MS = 15000;
const MAX_PENDING_MESSAGES = 20;

export class MeetingCaptureSocket {
  private ws: WebSocket | null = null;
  private outboundQueue: ClientWsMessage[] = [];
  private closedByClient = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private currentState: WsConnectionState = "idle";

  private sessionId: string;
  private getSyncPayload: () => {
    title: string;
    source: CaptureSource;
    transcript: TranscriptItem[];
    speakers: string[];
    speakerAliases?: Record<string, string>;
    localSpeakerName?: string;
    participantRoster?: string[];
    lastSeq: number;
  };
  private getAuthToken?: () => Promise<string | undefined>;
  private onMessage: (msg: ServerWsMessage) => void;
  private onStateChange: (state: WsConnectionState, attempt?: number) => void;
  private onReconnectExhausted?: (reason: string) => void;
  private hasStartedOnce = false;
  private hasOpenedOnce = false;
  private hasNotifiedFallback = false;
  private backgroundRetryUsed = false;

  constructor(options: {
    sessionId: string;
    getSyncPayload: () => {
      title: string;
      source: CaptureSource;
      transcript: TranscriptItem[];
      speakers: string[];
      speakerAliases?: Record<string, string>;
      localSpeakerName?: string;
      participantRoster?: string[];
      lastSeq: number;
    };
    getAuthToken?: () => Promise<string | undefined>;
    onMessage: (msg: ServerWsMessage) => void;
    onStateChange: (state: WsConnectionState, attempt?: number) => void;
    onReconnectExhausted?: (reason: string) => void;
    hasStartedOnce?: boolean;
  }) {
    this.sessionId = options.sessionId;
    this.getSyncPayload = options.getSyncPayload;
    this.getAuthToken = options.getAuthToken;
    this.onMessage = options.onMessage;
    this.onStateChange = options.onStateChange;
    this.onReconnectExhausted = options.onReconnectExhausted;
    if (options.hasStartedOnce) {
      this.hasStartedOnce = true;
    }
  }

  private setState(state: WsConnectionState, attempt?: number) {
    this.currentState = state;
    this.onStateChange(state, attempt);
  }

  connect() {
    this.closedByClient = false;
    this.reconnectAttempt = 0;
    this.hasNotifiedFallback = false;
    this.backgroundRetryUsed = false;
    this.openSocket();
  }

  retryConnect() {
    if (this.closedByClient) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempt = 0;
    this.hasNotifiedFallback = false;
    this.backgroundRetryUsed = false;
    this.openSocket();
  }

  private clearTimers() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.connectTimeoutTimer) {
      clearTimeout(this.connectTimeoutTimer);
      this.connectTimeoutTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private startHeartbeat(ws: WebSocket) {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(
            JSON.stringify({
              type: "session:ping",
              sessionId: this.sessionId,
              ts: Date.now(),
            } satisfies ClientWsMessage)
          );
        } catch {
          // Handled by onclose
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private openSocket() {
    if (this.closedByClient) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.setState(
      this.hasStartedOnce ? "reconnecting" : "connecting",
      this.reconnectAttempt
    );

    const envWsUrl =
      typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_WS_URL
        ? String((import.meta as any).env.VITE_WS_URL).trim()
        : "";
    const wsHost = envWsUrl
      ? envWsUrl.replace(/^wss?:\/\//i, "").replace(/^https?:\/\//i, "").replace(/\/+$/, "")
      : window.location.host;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${wsHost}/ws/meeting-capture`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    this.connectTimeoutTimer = setTimeout(() => {
      if (ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close(4000, "Connection timeout");
        } catch {}
      }
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = async () => {
      if (this.connectTimeoutTimer) {
        clearTimeout(this.connectTimeoutTimer);
        this.connectTimeoutTimer = null;
      }
      if (this.closedByClient || this.ws !== ws) {
        try {
          ws.close();
        } catch {}
        return;
      }

      const authToken = this.getAuthToken
        ? await this.getAuthToken().catch(() => undefined)
        : undefined;

      if (this.closedByClient || ws.readyState !== WebSocket.OPEN) {
        return;
      }

      this.hasOpenedOnce = true;
      this.reconnectAttempt = 0;
      this.setState("connected");
      this.startHeartbeat(ws);

      const sync = this.getSyncPayload();
      if (!this.hasStartedOnce) {
        this.hasStartedOnce = true;
        ws.send(
          JSON.stringify({
            type: "session:start",
            sessionId: this.sessionId,
            title: sync.title,
            source: sync.source,
            authToken,
            speakerAliases: sync.speakerAliases,
            localSpeakerName: sync.localSpeakerName,
            participantRoster: sync.participantRoster,
          } satisfies ClientWsMessage)
        );
      } else {
        ws.send(
          JSON.stringify({
            type: "session:sync",
            sessionId: this.sessionId,
            title: sync.title,
            source: sync.source,
            transcript: sync.transcript,
            speakers: sync.speakers,
            lastSeq: sync.lastSeq,
            authToken,
            speakerAliases: sync.speakerAliases,
            localSpeakerName: sync.localSpeakerName,
            participantRoster: sync.participantRoster,
          } satisfies ClientWsMessage)
        );
      }

      while (this.outboundQueue.length > 0 && ws.readyState === WebSocket.OPEN) {
        const next = this.outboundQueue.shift();
        if (next) {
          ws.send(JSON.stringify(next));
        }
      }
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as ServerWsMessage;
        if (parsed.type === "session:pong") {
          return;
        }
        this.onMessage(parsed);
      } catch {
        // Ignore invalid frame
      }
    };

    ws.onclose = () => {
      if (this.connectTimeoutTimer) {
        clearTimeout(this.connectTimeoutTimer);
        this.connectTimeoutTimer = null;
      }
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (this.ws === ws) {
        this.ws = null;
      }

      if (this.closedByClient) {
        this.setState("closed");
        return;
      }

      const maxAttempts = this.hasOpenedOnce ? MAX_RECONNECT_ATTEMPTS : 2;
      if (this.reconnectAttempt >= maxAttempts) {
        this.outboundQueue = [];
        this.setState("failed", this.reconnectAttempt);
        if (!this.hasNotifiedFallback) {
          this.hasNotifiedFallback = true;
          this.onReconnectExhausted?.(
            this.hasOpenedOnce
              ? "Live WebSocket stream disconnected; switched to HTTP chunked transcription fallback."
              : "WebSocket stream unavailable on this host; using HTTP chunked transcription mode."
          );
        }
        // Only schedule one background recovery retry if a previously open WS dropped mid-meeting.
        if (this.hasOpenedOnce && !this.backgroundRetryUsed) {
          this.backgroundRetryUsed = true;
          this.reconnectTimer = setTimeout(() => {
            if (!this.closedByClient) {
              this.reconnectAttempt = 0;
              this.openSocket();
            }
          }, 20000);
        }
        return;
      }

      const delay =
        RECONNECT_DELAYS_MS[
          Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)
        ];
      this.reconnectAttempt += 1;
      this.setState("reconnecting", this.reconnectAttempt);
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.openSocket();
      }, delay);
    };

    ws.onerror = () => {
      // onclose drives bounded retry or failed state cleanly
    };
  }

  isOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  send(msg: ClientWsMessage) {
    if (
      this.closedByClient ||
      this.currentState === "failed" ||
      this.currentState === "closed"
    ) {
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    if (this.outboundQueue.length >= MAX_PENDING_MESSAGES) {
      this.outboundQueue.shift();
    }
    this.outboundQueue.push(msg);
  }

  close() {
    this.closedByClient = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close(1000, "Client closed session");
      } catch {}
      this.ws = null;
    }
    this.outboundQueue = [];
    this.setState("closed");
  }
}
