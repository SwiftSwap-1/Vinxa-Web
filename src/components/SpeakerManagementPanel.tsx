import React, { useEffect, useState } from "react";
import { Check, Edit3, Users, AlertCircle } from "lucide-react";
import type { TranscriptItem } from "../types/meeting";

interface SpeakerManagementPanelProps {
  participants: string[];
  transcript: TranscriptItem[];
  speakerMappings?: Record<string, string>;
  onApplyBulkMappings: (mappings: Record<string, string>) => Promise<void> | void;
  busy?: boolean;
}

export const SpeakerManagementPanel: React.FC<SpeakerManagementPanelProps> = ({
  participants,
  transcript,
  speakerMappings,
  onApplyBulkMappings,
  busy = false,
}) => {
  const spoken = transcript.filter((t) => !t.isSystemNote);

  const detectedSpeakers = Array.from(
    new Set([
      ...participants.filter((p) => p && p !== "System"),
      ...spoken.map((t) => t.speaker).filter((s) => s && s !== "System"),
    ])
  );

  const [draftNames, setDraftNames] = useState<Record<string, string>>({});
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    const initial: Record<string, string> = {};
    for (const spk of detectedSpeakers) {
      initial[spk] = spk;
    }
    setDraftNames(initial);
  }, [detectedSpeakers.join("|")]);

  if (detectedSpeakers.length === 0) {
    return null;
  }

  const turnCounts: Record<string, number> = {};
  const sampleQuote: Record<string, string> = {};
  for (const item of spoken) {
    turnCounts[item.speaker] = (turnCounts[item.speaker] || 0) + 1;
    if (!sampleQuote[item.speaker] && item.text.trim()) {
      sampleQuote[item.speaker] = item.text.trim().slice(0, 90);
    }
  }

  const hasChanges = detectedSpeakers.some((spk) => {
    const next = (draftNames[spk] ?? spk).trim();
    return next.length > 0 && next !== spk;
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const mappings: Record<string, string> = {};
    for (const spk of detectedSpeakers) {
      const next = (draftNames[spk] ?? spk).trim();
      if (next && next !== spk) {
        mappings[spk] = next;
      }
    }
    if (Object.keys(mappings).length === 0) return;
    await onApplyBulkMappings(mappings);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  return (
    <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-3.5 no-print">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 dark:border-zinc-800/80 pb-3">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-indigo-500" />
          <div>
            <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
              Speaker Management
            </h3>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Map detected speaker labels to real participant names across transcript, summary, decisions, and action items.
            </p>
          </div>
        </div>
        {savedNotice && (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <Check className="w-3.5 h-3.5" />
            <span>Speaker names updated</span>
          </span>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {detectedSpeakers.map((spk) => {
            const count = turnCounts[spk] || 0;
            const isUncertain = spk === "Uncertain Speaker";
            const quote = sampleQuote[spk];
            return (
              <div
                key={spk}
                className={`p-3 rounded-lg border space-y-1.5 ${
                  isUncertain
                    ? "border-amber-500/30 bg-amber-500/[0.05]"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span
                    className={`font-medium flex items-center gap-1 ${
                      isUncertain
                        ? "text-amber-700 dark:text-amber-300"
                        : "text-zinc-600 dark:text-zinc-300"
                    }`}
                  >
                    {isUncertain ? (
                      <AlertCircle className="w-3 h-3" />
                    ) : (
                      <Edit3 className="w-3 h-3 text-indigo-500" />
                    )}
                    <span>{spk}</span>
                  </span>
                  <span className="font-mono tabular-nums text-zinc-400">
                    {count} {count === 1 ? "turn" : "turns"}
                  </span>
                </div>

                <input
                  type="text"
                  value={draftNames[spk] ?? spk}
                  onChange={(e) =>
                    setDraftNames((prev) => ({ ...prev, [spk]: e.target.value }))
                  }
                  disabled={busy}
                  aria-label={`Rename ${spk}`}
                  placeholder={`Real name for ${spk}`}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />

                {quote && (
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-1 italic">
                    &ldquo;{quote}&rdquo;
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {speakerMappings && Object.keys(speakerMappings).length > 0 && (
              <span>
                Mapped:{" "}
                {Object.entries(speakerMappings)
                  .map(([orig, mapped]) => `${orig} → ${mapped}`)
                  .join(" · ")}
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={!hasChanges || busy}
            className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-medium transition-colors whitespace-nowrap"
          >
            {busy ? "Saving..." : "Apply Speaker Names"}
          </button>
        </div>
      </form>
    </section>
  );
};
