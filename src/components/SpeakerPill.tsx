import React, { useState, useRef, useEffect } from "react";
import { Check, Pencil, X } from "lucide-react";

const SPEAKER_PALETTES = [
  "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/20",
  "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20",
  "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20",
  "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20",
  "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20",
  "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/20",
  "bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/20",
];

export function getSpeakerColorClass(speaker: string): string {
  if (speaker === "System") {
    return "bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border-zinc-500/20";
  }
  let hash = 0;
  for (let i = 0; i < speaker.length; i++) {
    hash = speaker.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % SPEAKER_PALETTES.length;
  return SPEAKER_PALETTES[index];
}

interface SpeakerPillProps {
  speaker: string;
  editable?: boolean;
  onRename?: (oldName: string, newName: string, scope: "all" | "single") => void;
}

export const SpeakerPill: React.FC<SpeakerPillProps> = ({
  speaker,
  editable = true,
  onRename,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [draftName, setDraftName] = useState(speaker);
  const [scope, setScope] = useState<"all" | "single">("all");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraftName(speaker);
  }, [speaker]);

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditing]);

  const commit = () => {
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== speaker && onRename) {
      onRename(speaker, trimmed, scope);
    }
    setIsEditing(false);
  };

  const cancel = () => {
    setDraftName(speaker);
    setIsEditing(false);
  };

  if (isEditing && editable && onRename && speaker !== "System") {
    return (
      <div className="inline-flex items-center gap-1 bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-md px-1.5 py-0.5">
        <input
          ref={inputRef}
          type="text"
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              cancel();
            }
          }}
          className="w-28 sm:w-36 bg-transparent text-xs font-medium text-zinc-900 dark:text-zinc-100 focus:outline-none"
          aria-label="Rename speaker"
        />
        <button
          type="button"
          onClick={() => setScope((s) => (s === "all" ? "single" : "all"))}
          className="px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700 whitespace-nowrap"
          title={scope === "all" ? "Applying to all matching lines" : "Applying to this line only"}
        >
          {scope === "all" ? "All" : "1x"}
        </button>
        <button
          type="button"
          onClick={commit}
          className="p-0.5 text-emerald-600 dark:text-emerald-400 hover:opacity-80"
          title="Save speaker name"
          aria-label="Save speaker name"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={cancel}
          className="p-0.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
          title="Cancel"
          aria-label="Cancel rename"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  const colorClass = getSpeakerColorClass(speaker);

  if (!editable || !onRename || speaker === "System") {
    return (
      <span
        className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap ${colorClass}`}
      >
        {speaker}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setIsEditing(true)}
      className={`group inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${colorClass}`}
      title="Click to rename speaker inline"
    >
      <span>{speaker}</span>
      <Pencil className="w-2.5 h-2.5 opacity-0 group-hover:opacity-70 transition-opacity" />
    </button>
  );
};
