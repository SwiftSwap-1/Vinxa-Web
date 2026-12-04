import type { AcousticFeatures } from "../types/meeting";

export const SAMPLE_RATE_16K = 16000;

export const RECORDING_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/aac",
] as const;

export function pickSupportedRecordingMimeType(
  isTypeSupported?: (mime: string) => boolean
): string {
  if (!isTypeSupported) return "";
  for (const candidate of RECORDING_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore probe error for unsupported codec strings
    }
  }
  return "";
}

export function downsampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  if (inputRate === SAMPLE_RATE_16K) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    }
    return out;
  }

  const ratio = inputRate / SAMPLE_RATE_16K;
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
    out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return out;
}

export function encodeWavBytes(
  pcm: Int16Array,
  sampleRate = SAMPLE_RATE_16K
): Uint8Array {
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

  return new Uint8Array(buffer);
}

export function encodeWavBase64(
  pcm: Int16Array,
  sampleRate = SAMPLE_RATE_16K
): string {
  const bytes = encodeWavBytes(pcm, sampleRate);
  if (typeof btoa === "function") {
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString("base64");
}

export function estimateAcousticFeatures(
  pcm16: Int16Array,
  sampleRate = SAMPLE_RATE_16K
): AcousticFeatures {
  const n = pcm16.length;
  const durationMs = Math.round((n / Math.max(1, sampleRate)) * 1000);
  if (n === 0) {
    return { rmsAvg: 0, rmsPeak: 0, durationMs: 0 };
  }

  let sumSq = 0;
  let peak = 0;
  let zeroCrossings = 0;
  let prevSample = pcm16[0] / 32768;

  for (let i = 0; i < n; i++) {
    const s = pcm16[i] / 32768;
    const abs = Math.abs(s);
    if (abs > peak) peak = abs;
    sumSq += s * s;
    if ((s >= 0 && prevSample < 0) || (s < 0 && prevSample >= 0)) {
      zeroCrossings += 1;
    }
    prevSample = s;
  }

  const rmsAvg = Number(Math.sqrt(sumSq / n).toFixed(4));
  const rmsPeak = Number(peak.toFixed(4));

  // Estimate spectral centroid proxy from zero-crossing rate
  const spectralCentroidHz = Math.round(
    (zeroCrossings * sampleRate) / Math.max(1, 2 * n)
  );

  // Estimate fundamental pitch (F0) on a voiced 2048-sample window near the middle
  let estimatedPitchHz: number | undefined;
  if (n >= 2048 && rmsAvg >= 0.0025) {
    const windowStart = Math.max(0, Math.floor(n / 2) - 1024);
    const windowLen = Math.min(2048, n - windowStart);
    const minLag = Math.floor(sampleRate / 340); // ~47 samples (340 Hz)
    const maxLag = Math.floor(sampleRate / 70);  // ~228 samples (70 Hz)

    let energy0 = 0;
    for (let i = 0; i < windowLen; i++) {
      const s = pcm16[windowStart + i] / 32768;
      energy0 += s * s;
    }

    if (energy0 > 0.0001) {
      let bestLag = 0;
      let bestCorr = 0;
      for (let lag = minLag; lag <= maxLag && lag < windowLen / 2; lag++) {
        let corr = 0;
        let normA = 0;
        let normB = 0;
        const limit = windowLen - lag;
        for (let i = 0; i < limit; i++) {
          const a = pcm16[windowStart + i] / 32768;
          const b = pcm16[windowStart + i + lag] / 32768;
          corr += a * b;
          normA += a * a;
          normB += b * b;
        }
        const denom = Math.sqrt(normA * normB);
        const normalized = denom > 0 ? corr / denom : 0;
        if (normalized > bestCorr) {
          bestCorr = normalized;
          bestLag = lag;
        }
      }

      if (bestCorr >= 0.42 && bestLag > 0) {
        estimatedPitchHz = Math.round(sampleRate / bestLag);
      }
    }
  }

  return {
    rmsAvg,
    rmsPeak,
    estimatedPitchHz,
    spectralCentroidHz,
    durationMs,
  };
}

export interface VadEmittedSegment {
  pcm16: Int16Array;
  acousticFeatures: AcousticFeatures;
}

/**
 * Voice-activity-guided chunk segmenter with pre-speech ring buffer so opening
 * syllables are preserved, quiet speech is captured, silence is skipped cleanly,
 * and speakers are given 0.7s–4.5s windows for accurate diarization.
 */
export class VadChunkSegmenter {
  private readonly sampleRate: number;
  private readonly preSpeechMaxSamples: number;
  private readonly minSpeechSamples: number;
  private readonly maxChunkSamples: number;
  private readonly trailingSilenceFlushSamples: number;
  private readonly baseThreshold: number;

  private preRollChunks: Int16Array[] = [];
  private preRollSamples = 0;
  private activeChunks: Int16Array[] = [];
  private activeSamples = 0;
  private speechSamples = 0;
  private trailingSilenceSamples = 0;
  private inSpeech = false;
  private noiseFloor = 0.0014;
  private peakRms = 0;
  private micRmsSum = 0;
  private tabRmsSum = 0;
  private channelSampleCount = 0;

  constructor(options?: {
    sampleRate?: number;
    preSpeechMs?: number;
    minSpeechMs?: number;
    maxChunkMs?: number;
    trailingSilenceMs?: number;
    baseThreshold?: number;
  }) {
    this.sampleRate = options?.sampleRate ?? SAMPLE_RATE_16K;
    this.preSpeechMaxSamples = Math.round(
      (this.sampleRate * (options?.preSpeechMs ?? 350)) / 1000
    );
    this.minSpeechSamples = Math.round(
      (this.sampleRate * (options?.minSpeechMs ?? 700)) / 1000
    );
    this.maxChunkSamples = Math.round(
      (this.sampleRate * (options?.maxChunkMs ?? 4500)) / 1000
    );
    this.trailingSilenceFlushSamples = Math.round(
      (this.sampleRate * (options?.trailingSilenceMs ?? 650)) / 1000
    );
    this.baseThreshold = options?.baseThreshold ?? 0.0028;
  }

  getDynamicThreshold(): number {
    return Math.max(this.baseThreshold, Math.min(0.014, this.noiseFloor * 2.4));
  }

  pushFrame(
    pcm16: Int16Array,
    frameRms: number,
    channelSample?: { micRms?: number; tabRms?: number }
  ): VadEmittedSegment[] {
    if (pcm16.length === 0) return [];
    const emitted: VadEmittedSegment[] = [];
    const threshold = this.getDynamicThreshold();
    const isSpeechFrame = frameRms >= threshold;

    if (!isSpeechFrame) {
      // Smoothly adapt noise floor when quiet
      this.noiseFloor = this.noiseFloor * 0.92 + Math.min(frameRms, 0.01) * 0.08;
    }

    if (isSpeechFrame) {
      if (!this.inSpeech) {
        this.inSpeech = true;
        // Prepend pre-roll buffer so opening syllables aren't clipped
        if (this.preRollChunks.length > 0) {
          this.activeChunks.push(...this.preRollChunks);
          this.activeSamples += this.preRollSamples;
          this.preRollChunks = [];
          this.preRollSamples = 0;
        }
      }
      this.activeChunks.push(pcm16);
      this.activeSamples += pcm16.length;
      this.speechSamples += pcm16.length;
      this.trailingSilenceSamples = 0;
      if (frameRms > this.peakRms) this.peakRms = frameRms;
      if (channelSample) {
        this.micRmsSum += Math.max(0, channelSample.micRms || 0);
        this.tabRmsSum += Math.max(0, channelSample.tabRms || 0);
        this.channelSampleCount += 1;
      }
    } else if (this.inSpeech) {
      this.activeChunks.push(pcm16);
      this.activeSamples += pcm16.length;
      this.trailingSilenceSamples += pcm16.length;

      if (this.trailingSilenceSamples >= this.trailingSilenceFlushSamples) {
        const seg = this.flush(false);
        if (seg) emitted.push(seg);
      }
    } else {
      // Store in bounded pre-speech ring buffer
      this.preRollChunks.push(pcm16);
      this.preRollSamples += pcm16.length;
      while (
        this.preRollChunks.length > 1 &&
        this.preRollSamples > this.preSpeechMaxSamples
      ) {
        const dropped = this.preRollChunks.shift()!;
        this.preRollSamples -= dropped.length;
      }
    }

    if (this.inSpeech && this.activeSamples >= this.maxChunkSamples) {
      const seg = this.flush(true);
      if (seg) emitted.push(seg);
    }

    return emitted;
  }

  flush(forceMinOverride = false): VadEmittedSegment | null {
    if (this.activeSamples === 0) {
      this.resetActive();
      return null;
    }

    const minNeeded = forceMinOverride
      ? Math.round(this.sampleRate * 0.35)
      : this.minSpeechSamples;

    const hadEnoughSpeech =
      this.speechSamples >= minNeeded && this.peakRms >= this.baseThreshold;

    const merged = new Int16Array(this.activeSamples);
    let offset = 0;
    for (const part of this.activeChunks) {
      merged.set(part, offset);
      offset += part.length;
    }

    const sampleCount = this.channelSampleCount;
    const micRmsAvg = sampleCount > 0 ? Number((this.micRmsSum / sampleCount).toFixed(4)) : undefined;
    const tabRmsAvg = sampleCount > 0 ? Number((this.tabRmsSum / sampleCount).toFixed(4)) : undefined;

    this.resetActive();

    if (!hadEnoughSpeech) {
      return null;
    }

    const features = estimateAcousticFeatures(merged, this.sampleRate);
    if (typeof micRmsAvg === "number" && typeof tabRmsAvg === "number") {
      features.micRmsAvg = micRmsAvg;
      features.tabRmsAvg = tabRmsAvg;
      if (micRmsAvg >= 0.002 && (tabRmsAvg < 0.0014 || micRmsAvg >= tabRmsAvg * 1.45)) {
        features.channelSource = "mic";
      } else if (tabRmsAvg >= 0.002 && (micRmsAvg < 0.0014 || tabRmsAvg >= micRmsAvg * 1.45)) {
        features.channelSource = "tab";
      } else if (micRmsAvg >= 0.002 && tabRmsAvg >= 0.002) {
        features.channelSource = "mixed";
      }
    }

    return {
      pcm16: merged,
      acousticFeatures: features,
    };
  }

  private resetActive() {
    this.activeChunks = [];
    this.activeSamples = 0;
    this.speechSamples = 0;
    this.trailingSilenceSamples = 0;
    this.inSpeech = false;
    this.peakRms = 0;
    this.micRmsSum = 0;
    this.tabRmsSum = 0;
    this.channelSampleCount = 0;
  }
}
