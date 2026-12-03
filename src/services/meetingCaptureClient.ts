import type {
  AcousticFeatures,
  CaptureSource,
  ClientWsMessage,
  ServerWsMessage,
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

export type MicPermissionState =
  | "unknown"
  | "prompt"
  | "granted"
  | "denied"
  | "unsupported";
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

// Prevent duplicate microphone/tab streams across rapid clicks or re-acquisitions
const activeCaptureStreams = new Set<MediaStream>();

export function registerActiveCaptureStream(stream: MediaStream): void {
  activeCaptureStreams.add(stream);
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

export async function queryMicrophonePermission(): Promise<MicPermissionState> {
  if (!isMicCaptureSupported()) return "unsupported";
  try {
    if (!navigator.permissions?.query) return "unknown";
    const status = await navigator.permissions.query({
      name: "microphone" as PermissionName,
    });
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
  permission: MicPermissionState;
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

  try {
    const probeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    probeStream.getTracks().forEach((t) => t.stop());
    const devices = await listAudioInputDevices();
    return { permission: "granted", devices };
  } catch (err: any) {
    const info = mapMediaError(err, "microphone");
    const isDenied =
      err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError";
    return {
      permission: isDenied ? "denied" : "unknown",
      devices: await listAudioInputDevices(),
      error: info,
    };
  }
}

export function mapMediaError(err: any, source: CaptureSource): string {
  const name = String(err?.name || "");
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return source === "tab"
      ? "Tab sharing permission was denied or cancelled. Allow sharing when prompted and choose your meeting tab with audio enabled."
      : "Microphone permission was denied. Allow microphone access in your browser site settings and try again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return source === "tab"
      ? "No shareable browser tab or audio source was found."
      : "No microphone device was detected. Connect a microphone and try again.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return source === "tab"
      ? "Unable to read audio from the selected browser tab. Close conflicting capture apps and try again."
      : "Your microphone is currently in use by another application or phone call, or could not be opened.";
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

export async function acquireTabAudioStream(): Promise<AcquiredCaptureStream> {
  const caps = detectPlatformCapabilities();
  if (!caps.supportsTabAudio) {
    throw new Error(
      caps.isMobile
        ? "Browser tab audio sharing is not supported on mobile browsers. Please use Microphone recording on mobile."
        : "Browser tab audio capture (getDisplayMedia) is not supported in this browser. Use desktop Chrome or Edge, or select Microphone recording."
    );
  }

  stopAllActiveCaptureStreams();

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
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
        stream = await navigator.mediaDevices.getDisplayMedia({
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
  deviceId?: string
): Promise<AcquiredCaptureStream> {
  if (!isMicCaptureSupported()) {
    throw new Error(
      "Microphone audio capture (getUserMedia) is not supported in this browser."
    );
  }

  stopAllActiveCaptureStreams();

  const buildConstraints = (targetId?: string): MediaTrackConstraints => ({
    ...(targetId ? { deviceId: { exact: targetId } } : {}),
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
  });

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: buildConstraints(deviceId),
    });
  } catch (err: any) {
    if (
      deviceId &&
      (err?.name === "OverconstrainedError" || err?.name === "NotFoundError")
    ) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: buildConstraints(undefined),
        });
      } catch (fallbackErr: any) {
        throw new Error(mapMediaError(fallbackErr, "microphone"));
      }
    } else if (err?.name === "OverconstrainedError" || err?.name === "TypeError") {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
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

export class AudioCapturePipeline {
  private fullStream: MediaStream;
  private audioStream: MediaStream;
  private activeDeviceId?: string;
  private sourceLabel: string;
  private preUnlockedCtx: AudioContext | null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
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

  private segmenter = new VadChunkSegmenter();
  private seqCounter = 1;
  private paused = false;
  private muted = false;
  private interrupted = false;
  private stopped = false;

  private visibilityHandler: (() => void) | null = null;
  private deviceChangeHandler: (() => void) | null = null;
  private gestureResumeHandler: (() => void) | null = null;

  private onChunk: (chunk: AudioChunkPayload) => void;
  private onLevel?: (rms: number, isActive: boolean) => void;
  private onSpectrum?: (bins: number[]) => void;
  private onStreamEnded?: (reason: string) => void;
  private onInterruptionChange?: (interrupted: boolean, reason: string) => void;
  private onDeviceChange?: (newLabel: string) => void;

  constructor(options: {
    acquired: AcquiredCaptureStream;
    audioContext?: AudioContext | null;
    onChunk: (chunk: AudioChunkPayload) => void;
    onLevel?: (rms: number, isActive: boolean) => void;
    onSpectrum?: (bins: number[]) => void;
    onStreamEnded?: (reason: string) => void;
    onInterruptionChange?: (interrupted: boolean, reason: string) => void;
    onDeviceChange?: (newLabel: string) => void;
  }) {
    this.fullStream = options.acquired.fullStream;
    this.audioStream = options.acquired.audioStream;
    this.activeDeviceId = options.acquired.deviceId;
    this.sourceLabel = options.acquired.sourceLabel;
    this.preUnlockedCtx = options.audioContext || null;
    this.onChunk = options.onChunk;
    this.onLevel = options.onLevel;
    this.onSpectrum = options.onSpectrum;
    this.onStreamEnded = options.onStreamEnded;
    this.onInterruptionChange = options.onInterruptionChange;
    this.onDeviceChange = options.onDeviceChange;
  }

  private handleIncomingFloatFrame(input: Float32Array, sampleRate: number) {
    if (this.stopped || this.paused || this.muted || this.interrupted) {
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

    const segments = this.segmenter.pushFrame(resampled, rms);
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

  async start(): Promise<void> {
    const audioTracks = this.audioStream.getAudioTracks();
    if (audioTracks.length === 0 || audioTracks.every((t) => t.readyState !== "live")) {
      throw new Error("No live audio track available for capture.");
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

    const source = ctx.createMediaStreamSource(this.audioStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    const silence = ctx.createGain();
    silence.gain.value = 0;

    this.sourceNode = source;
    this.analyserNode = analyser;
    this.silenceGain = silence;

    source.connect(analyser);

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
        source.connect(worklet);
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
      source.connect(processor);
      processor.connect(silence);
      silence.connect(ctx.destination);
      this.processorNode = processor;
    }

    if (this.onSpectrum) {
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      let lastEmit = 0;
      const updateSpectrum = (now: number) => {
        if (this.stopped) return;
        if (now - lastEmit >= 45) {
          lastEmit = now;
          if (this.paused || this.muted || this.interrupted) {
            this.onSpectrum?.(EMPTY_SPECTRUM_BINS);
          } else {
            analyser.getByteFrequencyData(freqData);
            const usableBins = Math.min(freqData.length, WAVEFORM_BAR_COUNT);
            const next = Array.from({ length: WAVEFORM_BAR_COUNT }, (_, i) => {
              const binIndex = Math.floor((i / WAVEFORM_BAR_COUNT) * usableBins);
              const normalized = freqData[binIndex] / 255;
              return Math.max(0.12, Math.min(1, normalized * 1.25));
            });
            this.onSpectrum?.(next);
          }
        }
        this.spectrumRafId = requestAnimationFrame(updateSpectrum);
      };
      this.spectrumRafId = requestAnimationFrame(updateSpectrum);
    }

    // Dynamic MediaRecorder MIME selection for full-session recording archive
    if (typeof MediaRecorder !== "undefined") {
      try {
        const chosenType = pickSupportedRecordingMimeType((t) =>
          MediaRecorder.isTypeSupported(t)
        );
        const recorder = chosenType
          ? new MediaRecorder(this.audioStream, { mimeType: chosenType })
          : new MediaRecorder(this.audioStream);
        this.recordedMimeType = recorder.mimeType || chosenType || "audio/webm";
        this.recordedChunks = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            this.recordedChunks.push(ev.data);
          }
        };
        recorder.start(2000);
        this.mediaRecorder = recorder;
      } catch {
        this.mediaRecorder = null;
      }
    }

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
        if (this.stopped) return;
        const tracks = this.audioStream.getAudioTracks();
        if (tracks.some((t) => t.readyState === "ended")) {
          this.flushPendingSpeech(true);
          this.onStreamEnded?.("Audio input device was disconnected.");
          return;
        }
        const activeTrack = tracks[0];
        const nextLabel = activeTrack?.label?.trim();
        if (nextLabel && nextLabel !== this.sourceLabel) {
          this.sourceLabel = nextLabel;
          this.onDeviceChange?.(nextLabel);
        } else if (this.activeDeviceId) {
          const devices = await listAudioInputDevices();
          if (
            devices.length > 0 &&
            !devices.some((d) => d.deviceId === this.activeDeviceId)
          ) {
            const fallbackLabel = devices[0]?.label || nextLabel;
            if (fallbackLabel) {
              this.onDeviceChange?.(fallbackLabel);
            }
          }
        }
      };
      navigator.mediaDevices.addEventListener(
        "devicechange",
        this.deviceChangeHandler
      );
    }

    // Watch track ended / mobile mute interruptions
    for (const track of this.fullStream.getTracks()) {
      track.addEventListener("ended", () => {
        if (!this.stopped) {
          this.flushPendingSpeech(true);
          this.onStreamEnded?.(
            track.kind === "video" || track.label.toLowerCase().includes("tab")
              ? "Tab sharing ended."
              : "Audio input stream ended or microphone was unplugged."
          );
        }
      });

      if (track.kind === "audio") {
        track.addEventListener("mute", () => {
          if (!this.stopped && !this.muted) {
            this.interrupted = true;
            this.flushPendingSpeech(true);
            this.onInterruptionChange?.(
              true,
              "Microphone audio was muted or interrupted by the system."
            );
          }
        });
        track.addEventListener("unmute", () => {
          if (!this.stopped && this.interrupted) {
            this.interrupted = false;
            if (
              this.audioCtx &&
              (this.audioCtx.state === "suspended" ||
                (this.audioCtx.state as string) === "interrupted")
            ) {
              this.audioCtx.resume().catch(() => {});
            }
            this.onInterruptionChange?.(false, "");
          }
        });
      }
    }
  }

  setPaused(paused: boolean) {
    if (paused && !this.paused) {
      this.flushPendingSpeech(true);
      this.onSpectrum?.(EMPTY_SPECTRUM_BINS);
      this.onLevel?.(0, false);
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
      if (this.mediaRecorder && this.mediaRecorder.state === "paused") {
        try {
          this.mediaRecorder.resume();
        } catch {}
      }
    }
    this.paused = paused;
  }

  setMuted(muted: boolean) {
    if (muted && !this.muted) {
      this.flushPendingSpeech(true);
      this.onSpectrum?.(EMPTY_SPECTRUM_BINS);
      this.onLevel?.(0, false);
    }
    this.muted = muted;
    for (const track of this.audioStream.getAudioTracks()) {
      track.enabled = !muted;
    }
  }

  async stop(): Promise<RecordedAudioResult | null> {
    if (this.stopped) return null;
    this.stopped = true;
    this.flushPendingSpeech(true);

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
        }, 1400);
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
      cancelAnimationFrame(this.spectrumRafId);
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
      this.sourceNode?.disconnect();
    } catch {}
    try {
      this.silenceGain?.disconnect();
    } catch {}

    this.workletNode = null;
    this.processorNode = null;
    this.analyserNode = null;
    this.sourceNode = null;
    this.silenceGain = null;

    if (this.audioCtx && this.audioCtx.state !== "closed") {
      this.audioCtx.onstatechange = null;
      await this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }

    stopStreamTracks(this.fullStream);
    stopStreamTracks(this.audioStream);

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
    lastSeq: number;
  };
  private getAuthToken?: () => Promise<string | undefined>;
  private onMessage: (msg: ServerWsMessage) => void;
  private onStateChange: (state: WsConnectionState, attempt?: number) => void;
  private onReconnectExhausted?: (reason: string) => void;
  private hasStartedOnce = false;
  private hasOpenedOnce = false;

  constructor(options: {
    sessionId: string;
    getSyncPayload: () => {
      title: string;
      source: CaptureSource;
      transcript: TranscriptItem[];
      speakers: string[];
      speakerAliases?: Record<string, string>;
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
    this.openSocket();
  }

  retryConnect() {
    if (this.closedByClient) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempt = 0;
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

      const maxAttempts = this.hasOpenedOnce ? MAX_RECONNECT_ATTEMPTS : 3;
      if (this.reconnectAttempt >= maxAttempts) {
        this.outboundQueue = [];
        this.setState("failed", this.reconnectAttempt);
        this.onReconnectExhausted?.(
          "Live WebSocket stream disconnected; switched to HTTP chunked transcription fallback."
        );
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
