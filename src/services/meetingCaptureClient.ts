import type {
  CaptureSource,
  ClientWsMessage,
  ServerWsMessage,
  TranscriptItem,
} from "../types/meeting";

export type MicPermissionState = "unknown" | "prompt" | "granted" | "denied" | "unsupported";
export type WsConnectionState = "idle" | "connecting" | "connected" | "reconnecting" | "closed";

export interface AudioInputDeviceOption {
  deviceId: string;
  label: string;
}

export interface AcquiredCaptureStream {
  fullStream: MediaStream;
  audioStream: MediaStream;
  sourceLabel: string;
}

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
      "Tab was shared without audio. Please click 'Record Browser Tab' again, select your meeting tab, and enable the 'Also share tab audio' switch."
    );
  }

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
    throw new Error(mapMediaError(err, "microphone"));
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
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, 1, true); // NumChannels = 1
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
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

export class AudioCapturePipeline {
  private fullStream: MediaStream;
  private audioStream: MediaStream;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silenceGain: GainNode | null = null;

  private pcmChunks: Int16Array[] = [];
  private accumulatedSamples = 0;
  private peakRmsInWindow = 0;
  private seqCounter = 1;
  private paused = false;
  private muted = false;
  private stopped = false;

  private onChunk: (chunk: AudioChunkPayload) => void;
  private onLevel?: (rms: number, isActive: boolean) => void;
  private onStreamEnded?: (reason: string) => void;

  // ~2.8 seconds at 16kHz
  private readonly TARGET_SAMPLES = 16000 * 2.8;
  private readonly MIN_FLUSH_SAMPLES = 16000 * 0.45;
  private readonly SPEECH_RMS_THRESHOLD = 0.008;

  constructor(options: {
    acquired: AcquiredCaptureStream;
    onChunk: (chunk: AudioChunkPayload) => void;
    onLevel?: (rms: number, isActive: boolean) => void;
    onStreamEnded?: (reason: string) => void;
  }) {
    this.fullStream = options.acquired.fullStream;
    this.audioStream = options.acquired.audioStream;
    this.onChunk = options.onChunk;
    this.onLevel = options.onLevel;
    this.onStreamEnded = options.onStreamEnded;
  }

  async start(): Promise<void> {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    const ctx = new AudioContextClass();
    this.audioCtx = ctx;
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    const source = ctx.createMediaStreamSource(this.audioStream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const silence = ctx.createGain();
    silence.gain.value = 0;

    this.sourceNode = source;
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

    source.connect(processor);
    processor.connect(silence);
    silence.connect(ctx.destination);

    // Watch for browser stopping capture (e.g., user clicks "Stop sharing" in Chrome bar or unplugs mic)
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
    }
    this.paused = paused;
  }

  setMuted(muted: boolean) {
    if (muted && !this.muted) {
      this.emitBufferedChunk(true);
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

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.emitBufferedChunk(true);

    try {
      this.processorNode?.disconnect();
    } catch {}
    try {
      this.sourceNode?.disconnect();
    } catch {}
    try {
      this.silenceGain?.disconnect();
    } catch {}

    this.processorNode = null;
    this.sourceNode = null;
    this.silenceGain = null;

    if (this.audioCtx && this.audioCtx.state !== "closed") {
      await this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }

    this.fullStream.getTracks().forEach((t) => t.stop());
    this.audioStream.getTracks().forEach((t) => t.stop());
  }
}

// --- Resilient WebSocket Client with Reconnect & Chunk Queue ---

export class MeetingCaptureSocket {
  private ws: WebSocket | null = null;
  private outboundQueue: ClientWsMessage[] = [];
  private closedByClient = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private sessionId: string;
  private getSyncPayload: () => {
    title: string;
    source: CaptureSource;
    transcript: TranscriptItem[];
    speakers: string[];
    lastSeq: number;
  };
  private onMessage: (msg: ServerWsMessage) => void;
  private onStateChange: (state: WsConnectionState) => void;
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
    onMessage: (msg: ServerWsMessage) => void;
    onStateChange: (state: WsConnectionState) => void;
  }) {
    this.sessionId = options.sessionId;
    this.getSyncPayload = options.getSyncPayload;
    this.onMessage = options.onMessage;
    this.onStateChange = options.onStateChange;
  }

  connect() {
    this.closedByClient = false;
    this.openSocket();
  }

  private openSocket() {
    if (this.closedByClient) return;
    this.onStateChange(this.hasStartedOnce ? "reconnecting" : "connecting");

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws/meeting-capture`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempt = 0;
      this.onStateChange("connected");
      const sync = this.getSyncPayload();

      if (!this.hasStartedOnce) {
        this.hasStartedOnce = true;
        ws.send(
          JSON.stringify({
            type: "session:start",
            sessionId: this.sessionId,
            title: sync.title,
            source: sync.source,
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
          } satisfies ClientWsMessage)
        );
      }

      // Flush queued messages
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
        this.onMessage(parsed);
      } catch {
        // Ignore invalid frame
      }
    };

    ws.onclose = () => {
      if (this.closedByClient) {
        this.onStateChange("closed");
        return;
      }
      this.onStateChange("reconnecting");
      const delay = Math.min(8000, 1000 * Math.pow(2, this.reconnectAttempt));
      this.reconnectAttempt += 1;
      this.reconnectTimer = setTimeout(() => this.openSocket(), delay);
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  isOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  send(msg: ClientWsMessage) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    // Buffer up to 45 frames during brief disconnects
    if (this.outboundQueue.length >= 45) {
      this.outboundQueue.shift();
    }
    this.outboundQueue.push(msg);
  }

  close() {
    this.closedByClient = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    this.outboundQueue = [];
    this.onStateChange("closed");
  }
}
