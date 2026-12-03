import React from "react";

export const SummarySkeleton: React.FC = () => {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Generating meeting summary">
      {/* Header Bento Skeleton */}
      <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 space-y-3">
        <div className="flex items-center justify-between">
          <div className="h-4 w-28 rounded skeleton-shimmer" />
          <div className="h-4 w-40 rounded skeleton-shimmer" />
        </div>
        <div className="h-7 w-2/3 rounded skeleton-shimmer" />
        <div className="h-4 w-1/2 rounded skeleton-shimmer" />
      </div>

      {/* Executive Summary Bento Skeleton */}
      <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 space-y-3">
        <div className="flex items-center justify-between">
          <div className="h-4 w-44 rounded skeleton-shimmer" />
          <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
            Generating summary...
          </span>
        </div>
        <div className="space-y-2 pt-1">
          <div className="h-3.5 w-full rounded skeleton-shimmer" />
          <div className="h-3.5 w-11/12 rounded skeleton-shimmer" />
          <div className="h-3.5 w-4/5 rounded skeleton-shimmer" />
        </div>
      </div>

      {/* Decisions & Action Items Bento Grid Skeleton */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 space-y-3">
          <div className="h-4 w-36 rounded skeleton-shimmer" />
          <div className="space-y-2.5 pt-2">
            <div className="h-11 w-full rounded-lg skeleton-shimmer" />
            <div className="h-11 w-full rounded-lg skeleton-shimmer" />
          </div>
        </div>

        <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 space-y-3">
          <div className="h-4 w-40 rounded skeleton-shimmer" />
          <div className="space-y-2.5 pt-2">
            <div className="h-12 w-full rounded-lg skeleton-shimmer" />
            <div className="h-12 w-full rounded-lg skeleton-shimmer" />
          </div>
        </div>
      </div>
    </div>
  );
};
