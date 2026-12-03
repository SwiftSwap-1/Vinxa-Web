import type {
  CaptureSource,
  ClientWsMessage,
  ServerWsMessage,
  TranscriptItem,
} from "../types/meeting";

export type MicPermissionState = "unknown" | "prompt" | "granted" | "denied" | "unsupported";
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
}

export interface AcquiredCaptureStream {
  fullStream: MediaStream;
  audioStream: MediaStream;
  sourceLabel: string;
}

export const WAVEFORM_BAR_COUNT = 28;
export const EMPTY_SPECTRUM_BINS = Array(WAVEFORM_BAR_COUNT).fill(0.1);

export function isTabAudioCaptureSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function"
  );
}

export function isMicCaptureSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

export async function queryMicrophonePermission(): Promise<MicPermissionState> {
  if (!isMicCaptureSupported()) return "unsupported";
  try {
    if (!navigator.permissions?.query) return "unknown";
    const status = await navigator.permissions.query({
      name: "microphone" as PermissionName,
    });
    if (status.state === "granted" || status.state === "denied" || status.state === "prompt") {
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
      : "Your microphone is currently in use by another application or could not be opened.";
  }
  if (name === "OverconstrainedError") {
    return "The selected microphone is no longer available. Choose another input device and try again.";
  }
  if (name === "AbortError") {
    return "Audio capture was interrupted before it started.";
  }
  return err?.message || "Failed to initialize audio capture.";
}

export async function acquireTabAudioStream(): Promise<AcquiredCaptureStream> {
  if (!isTabAudioCaptureSupported()) {
    throw new Error(
      "Browser tab audio capture (getDisplayMedia) is not supported in this browser. Use a desktop Chromium browser (Chrome or Edge), or select Microphone recording."
    );
  }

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
    stream.getTracks().forEach((t) => t.stop());
    throw new Error(
      "Tab was shared without audio. Please select your meeting tab again and enable the 'Also share tab audio' switch."
    );
  }

  // Only keep audio tracks for streaming; stop video track only if separate, or keep reference for onended.
  // Note: stopping display video track in some Chromium builds stops the whole share, so we hold fullStream until stop().
  const audioStream = new MediaStream(audioTracks);
  const label = audioTracks[0].label?.trim() || "Shared Browser Tab Audio";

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

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: deviceId
        ? {
            deviceId: { exact: deviceId },
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          }
        : {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
    });
  } catch (err: any) {
    if (deviceId && (err?.name === "OverconstrainedError" || err?.name === "NotFoundError")) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (fallbackErr: any) {
        throw new Error(mapMediaError(fallbackErr, "microphone"));
      }
    } else {
      throw new Error(mapMediaError(err, "microphone"));
    }
  }

  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error("No active audio track returned by microphone.");
  }

  return {
    fullStream: stream,
    audioStream: stream,
    sourceLabel: audioTracks[0].label?.trim() || "Microphone",
  };
}

// Lightweight live microphone tester for Settings -> Microphone Settings
export async function startMicrophoneInputTest(options: {
  deviceId?: string;
  onLevel: (rms: number) => void;
  onSpectrum: (bins: number[]) => void;
}): Promise<() => Promise<void>> {
  const acquired = await acquireMicrophoneStream(options.deviceId);
  const AudioContextClass =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioContextClass();
  if (ctx.state === "suspended") {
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
    acquired.fullStream.getTracks().forEach((t) => t.stop());
    options.onLevel(0);
    options.onSpectrum(EMPTY_SPECTRUM_BINS);
  };
}

// --- 16kHz Mono WAV Chunk Encoder ---

function downsampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  const targetRate = 16000;
  if (inputRate === targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return out;
  }

  const ratio = inputRate / targetRate;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    const sample = s0 + (s1 - s0) * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

function encodeWavBase64(pcm: Int16Array, sampleRate = 16000): string {
  const byteLength = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + byteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + byteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, byteLength, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(offset, pcm[i], true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export interface AudioChunkPayload {
  seq: number;
  timestamp: string;
  mimeType: string;
  audioBase64: string;
}

export interface RecordedAudioResult {
  blob: Blob;
  mimeType: string;
}

export class AudioCapturePipeline {
  private fullStream: MediaStream;
  private audioStream: MediaStream;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silenceGain: GainNode | null = null;
  private spectrumRafId: number | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private recordedMimeType = "audio/webm";

  private pcmChunks: Int16Array[] = [];
  private accumulatedSamples = 0;
  private peakRmsInWindow = 0;
  private seqCounter = 1;
  private paused = false;
  private muted = false;
  private stopped = false;

  private onChunk: (chunk: AudioChunkPayload) => void;
  private onLevel?: (rms: number, isActive: boolean) => void;
  private onSpectrum?: (bins: number[]) => void;
  private onStreamEnded?: (reason: string) => void;

  // Low-latency 1.5s chunks at 16kHz (< 2s streaming cadence)
  private readonly TARGET_SAMPLES = 16000 * 1.5;
  private readonly MIN_FLUSH_SAMPLES = 16000 * 0.35;
  private readonly SPEECH_RMS_THRESHOLD = 0.008;

  constructor(options: {
    acquired: AcquiredCaptureStream;
    onChunk: (chunk: AudioChunkPayload) => void;
    onLevel?: (rms: number, isActive: boolean) => void;
    onSpectrum?: (bins: number[]) => void;
    onStreamEnded?: (reason: string) => void;
  }) {
    this.fullStream = options.acquired.fullStream;
    this.audioStream = options.acquired.audioStream;
    this.onChunk = options.onChunk;
    this.onLevel = options.onLevel;
    this.onSpectrum = options.onSpectrum;
    this.onStreamEnded = options.onStreamEnded;
  }

  async start(): Promise<void> {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    const ctx = new AudioContextClass();
    this.audioCtx = ctx;
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }

    ctx.onstatechange = () => {
      if (!this.stopped && !this.paused && ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
    };

    const source = ctx.createMediaStreamSource(this.audioStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const silence = ctx.createGain();
    silence.gain.value = 0;

    this.sourceNode = source;
    this.analyserNode = analyser;
    this.processorNode = processor;
    this.silenceGain = silence;

    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (this.stopped || this.paused || this.muted) {
        this.onLevel?.(0, false);
        return;
      }

      const input = event.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < input.length; i++) {
        sumSq += input[i] * input[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, input.length));
      const isActive = rms >= this.SPEECH_RMS_THRESHOLD;
      if (rms > this.peakRmsInWindow) {
        this.peakRmsInWindow = rms;
      }
      this.onLevel?.(rms, isActive);

      const resampled = downsampleTo16k(input, ctx.sampleRate);
      this.pcmChunks.push(resampled);
      this.accumulatedSamples += resampled.length;

      if (this.accumulatedSamples >= this.TARGET_SAMPLES) {
        this.emitBufferedChunk(false);
      }
    };

    // Single AudioContext graph handles both capture & spectrum metering cleanly
    source.connect(analyser);
    source.connect(processor);
    processor.connect(silence);
    silence.connect(ctx.destination);

    if (this.onSpectrum) {
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      let lastEmit = 0;
      const updateSpectrum = (now: number) => {
        if (this.stopped) return;
        if (now - lastEmit >= 45) {
          lastEmit = now;
          if (this.paused || this.muted) {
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

    // Start single-stream MediaRecorder for optional encrypted user Storage archive
    if (typeof MediaRecorder !== "undefined") {
      try {
        const preferredTypes = [
          "audio/webm;codecs=opus",
          "audio/webm",
          "audio/mp4",
        ];
        const chosenType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t));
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

    // Watch for browser stopping capture (user stops sharing or unplugs mic)
    for (const track of this.fullStream.getTracks()) {
      track.addEventListener("ended", () => {
        if (!this.stopped) {
          this.emitBufferedChunk(true);
          this.onStreamEnded?.(
            track.kind === "video" || track.label.toLowerCase().includes("tab")
              ? "Tab sharing ended."
              : "Audio input stream ended."
          );
        }
      });
    }
  }

  setPaused(paused: boolean) {
    if (paused && !this.paused) {
      this.emitBufferedChunk(true);
      this.onSpectrum?.(EMPTY_SPECTRUM_BINS);
      this.onLevel?.(0, false);
      if (this.mediaRecorder && this.mediaRecorder.state === "recording") {
        try {
          this.mediaRecorder.pause();
        } catch {}
      }
    } else if (!paused && this.paused) {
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
      this.emitBufferedChunk(true);
      this.onSpectrum?.(EMPTY_SPECTRUM_BINS);
      this.onLevel?.(0, false);
    }
    this.muted = muted;
    for (const track of this.audioStream.getAudioTracks()) {
      track.enabled = !muted;
    }
  }

  private emitBufferedChunk(isFlush: boolean) {
    const minSamples = isFlush ? this.MIN_FLUSH_SAMPLES : this.TARGET_SAMPLES;
    const total = this.accumulatedSamples;
    const peakRms = this.peakRmsInWindow;

    if (total === 0) return;

    const merged = new Int16Array(total);
    let offset = 0;
    for (const part of this.pcmChunks) {
      merged.set(part, offset);
      offset += part.length;
    }

    this.pcmChunks = [];
    this.accumulatedSamples = 0;
    this.peakRmsInWindow = 0;

    if (total < minSamples || peakRms < this.SPEECH_RMS_THRESHOLD) {
      return;
    }

    const audioBase64 = encodeWavBase64(merged, 16000);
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
    });
  }

  async stop(): Promise<RecordedAudioResult | null> {
    if (this.stopped) return null;
    this.stopped = true;
    this.emitBufferedChunk(true);

    let recordedResult: RecordedAudioResult | null = null;
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      const rec = this.mediaRecorder;
      recordedResult = await new Promise<RecordedAudioResult | null>((resolve) => {
        const timer = setTimeout(() => {
          if (this.recordedChunks.length > 0) {
            resolve({
              blob: new Blob(this.recordedChunks, { type: this.recordedMimeType }),
              mimeType: this.recordedMimeType,
            });
          } else {
            resolve(null);
          }
        }, 1200);
        rec.onstop = () => {
          clearTimeout(timer);
          if (this.recordedChunks.length > 0) {
            resolve({
              blob: new Blob(this.recordedChunks, { type: this.recordedMimeType }),
              mimeType: this.recordedMimeType,
            });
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

    if (this.spectrumRafId !== null) {
      cancelAnimationFrame(this.spectrumRafId);
      this.spectrumRafId = null;
    }
    this.onSpectrum?.(EMPTY_SPECTRUM_BINS);
    this.onLevel?.(0, false);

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

    this.processorNode = null;
    this.analyserNode = null;
    this.sourceNode = null;
    this.silenceGain = null;

    if (this.audioCtx && this.audioCtx.state !== "closed") {
      this.audioCtx.onstatechange = null;
      await this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }

    this.fullStream.getTracks().forEach((t) => t.stop());
    this.audioStream.getTracks().forEach((t) => t.stop());

    return recordedResult;
  }
}

// --- Bounded, Heartbeat-Protected WebSocket Client ---

const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 12000];
const CONNECT_TIMEOUT_MS = 8000;
const HEARTBEAT_INTERVAL_MS = 20000;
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
    lastSeq: number;
  };
  private getAuthToken?: () => Promise<string | undefined>;
  private onMessage: (msg: ServerWsMessage) => void;
  private onStateChange: (state: WsConnectionState, attempt?: number) => void;
  private onReconnectExhausted?: (reason: string) => void;
  private hasStartedOnce = false;

  constructor(options: {
    sessionId: string;
    getSyncPayload: () => {
      title: string;
      source: CaptureSource;
      transcript: TranscriptItem[];
      speakers: string[];
      lastSeq: number;
    };
    getAuthToken?: () => Promise<string | undefined>;
    onMessage: (msg: ServerWsMessage) => void;
    onStateChange: (state: WsConnectionState, attempt?: number) => void;
    onReconnectExhausted?: (reason: string) => void;
  }) {
    this.sessionId = options.sessionId;
    this.getSyncPayload = options.getSyncPayload;
    this.getAuthToken = options.getAuthToken;
    this.onMessage = options.onMessage;
    this.onStateChange = options.onStateChange;
    this.onReconnectExhausted = options.onReconnectExhausted;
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
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.setState(
      this.hasStartedOnce ? "reconnecting" : "connecting",
      this.reconnectAttempt
    );

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws/meeting-capture`;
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

      if (this.reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) {
        this.outboundQueue = [];
        this.setState("failed", this.reconnectAttempt);
        this.onReconnectExhausted?.(
          "Lost connection to the live transcription stream after 5 attempts. Your audio capture and existing transcript remain safe."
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
    if (this.closedByClient || this.currentState === "failed" || this.currentState === "closed") {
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
