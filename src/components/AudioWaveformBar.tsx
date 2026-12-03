import React from "react";
import { Mic, MicOff, Monitor, Pause, Volume2 } from "lucide-react";
import { EMPTY_SPECTRUM_BINS } from "../services/meetingCaptureClient";
import type { CaptureSource } from "../types/meeting";

interface AudioWaveformBarProps {
  source: CaptureSource;
  isRecording: boolean;
  isMuted: boolean;
  isPaused: boolean;
  hasActiveAudio: boolean;
  spectrumBins?: number[];
  liveRmsLevel?: number;
}

export const AudioWaveformBar: React.FC<AudioWaveformBarProps> = ({
  source,
  isRecording,
  isMuted,
  isPaused,
  hasActiveAudio,
  spectrumBins = EMPTY_SPECTRUM_BINS,
  liveRmsLevel = 0,
}) => {
  const isFlowActive = isRecording && !isMuted && !isPaused && hasActiveAudio;
  const levels = isFlowActive ? spectrumBins : EMPTY_SPECTRUM_BINS;

  const soundDetected = isFlowActive && liveRmsLevel >= 0.0028;
  const statusLabel = isPaused
    ? "Paused"
    : isMuted
    ? "Muted"
    : soundDetected
    ? "Sound Detected"
    : isFlowActive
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
          <Monitor
            className={`w-3.5 h-3.5 ${
              soundDetected ? "text-emerald-500" : "text-indigo-500"
            }`}
          />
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
                isMuted || isPaused || !hasActiveAudio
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
