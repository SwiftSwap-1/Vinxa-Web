import React, { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Monitor, Pause, Volume2 } from "lucide-react";
import type { CaptureSource } from "../types/meeting";

interface AudioWaveformBarProps {
  source: CaptureSource;
  isRecording: boolean;
  isMuted: boolean;
  isPaused: boolean;
  activeStream: MediaStream | null;
  liveRmsLevel?: number;
}

const BAR_COUNT = 28;

export const AudioWaveformBar: React.FC<AudioWaveformBarProps> = ({
  source,
  isRecording,
  isMuted,
  isPaused,
  activeStream,
  liveRmsLevel = 0,
}) => {
  const [levels, setLevels] = useState<number[]>(() => Array(BAR_COUNT).fill(0.12));
  const [analyserConnected, setAnalyserConnected] = useState(false);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    let cancelled = false;

    const cleanup = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };

    if (!isRecording || isMuted || isPaused || !activeStream || activeStream.getAudioTracks().length === 0) {
      cleanup();
      setAnalyserConnected(false);
      setLevels(Array(BAR_COUNT).fill(0.1));
      return;
    }

    const initAnalyser = async () => {
      try {
        const AudioContextClass =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioContextClass();
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }

        const mediaSource = ctx.createMediaStreamSource(activeStream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.78;
        mediaSource.connect(analyser);

        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        setAnalyserConnected(true);

        const renderFrame = () => {
          if (cancelled) return;
          analyser.getByteFrequencyData(dataArray);
          const usableBins = Math.min(dataArray.length, BAR_COUNT);
          const next = Array.from({ length: BAR_COUNT }, (_, i) => {
            const binIndex = Math.floor((i / BAR_COUNT) * usableBins);
            const normalized = dataArray[binIndex] / 255;
            return Math.max(0.12, Math.min(1, normalized * 1.25));
          });
          setLevels(next);
          rafRef.current = requestAnimationFrame(renderFrame);
        };
        rafRef.current = requestAnimationFrame(renderFrame);
      } catch {
        if (!cancelled) {
          setAnalyserConnected(false);
        }
      }
    };

    initAnalyser();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [isRecording, isMuted, isPaused, activeStream]);

  const soundDetected = !isPaused && !isMuted && liveRmsLevel >= 0.008;
  const statusLabel = isPaused
    ? "Paused"
    : isMuted
    ? "Muted"
    : soundDetected
    ? "Sound Detected"
    : analyserConnected
    ? "Listening"
    : "No Audio";

  return (
    <div className="flex items-center gap-3 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/80">
      <div className="flex items-center gap-1.5 shrink-0">
        {isPaused ? (
          <Pause className="w-3.5 h-3.5 text-amber-500" />
        ) : isMuted ? (
          <MicOff className="w-3.5 h-3.5 text-rose-500" />
        ) : source === "tab" ? (
          <Monitor className={`w-3.5 h-3.5 ${soundDetected ? "text-emerald-500" : "text-indigo-500"}`} />
        ) : soundDetected ? (
          <Volume2 className="w-3.5 h-3.5 text-emerald-500" />
        ) : (
          <Mic className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
        )}
        <span className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
          {statusLabel}
        </span>
      </div>

      <div
        className="flex-1 flex items-center justify-between gap-[2.5px] h-6 overflow-hidden"
        aria-label="Live audio activity meter"
      >
        {levels.map((level, idx) => (
          <div key={idx} className="flex-1 max-w-[4px] h-full flex items-center justify-center">
            <span
              className={`w-full h-full rounded-full origin-center transition-transform duration-75 ${
                isMuted || isPaused
                  ? "bg-zinc-300 dark:bg-zinc-700"
                  : level > 0.55
                  ? "bg-indigo-500 dark:bg-indigo-400"
                  : level > 0.22
                  ? "bg-emerald-500 dark:bg-emerald-400"
                  : "bg-zinc-400 dark:bg-zinc-600"
              }`}
              style={{ transform: `scaleY(${level})` }}
            />
          </div>
        ))}
      </div>
    </div>
  );
};
