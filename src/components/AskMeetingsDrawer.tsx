import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  HelpCircle,
  ListChecks,
  MessageSquare,
  Radio,
  Send,
  Sparkles,
  Star,
  Trash2,
  Video as VideoIcon,
  X,
} from "lucide-react";
import {
  askAcrossMeetingsClient,
  type HighlightCategory,
  type HighlightedEvidence,
  type ReferencedMeeting,
  type SavedMeeting,
} from "../services/askMeetingsService";

export interface MeetingHighlightFocus {
  timestamp?: string;
  quote?: string;
}

interface DrawerMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  referencedMeetings?: ReferencedMeeting[];
  highlights?: HighlightedEvidence[];
}

type ArchiveScope = "all" | "today" | "week" | "starred";

interface AskMeetingsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  meetings: SavedMeeting[];
  onPrepareMeetings?: (targetMeetings: SavedMeeting[]) => Promise<SavedMeeting[]>;
  onOpenMeeting: (meetingId: string, focus?: MeetingHighlightFocus) => void;
  onStartMeeting: () => void;
}

const QUICK_PROMPTS = [
  "Aaj ki meetings me kya baat hui? Highlight karke samjhao",
  "What happened in my latest meeting with highlights & links?",
  "List all open action items, owners, and deadlines",
  "Show all starred highlights & key decisions across meetings",
];

const CATEGORY_META: Record<
  HighlightCategory,
  { label: string; className: string; icon: React.ComponentType<{ className?: string }> }
> = {
  highlight: {
    label: "Starred Highlight",
    className:
      "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300",
    icon: Star,
  },
  decision: {
    label: "Decision",
    className:
      "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    icon: CheckCircle2,
  },
  action_item: {
    label: "Action Item",
    className:
      "border-indigo-500/35 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300",
    icon: ListChecks,
  },
  key_point: {
    label: "Key Point",
    className:
      "border-sky-500/35 bg-sky-500/15 text-sky-700 dark:text-sky-300",
    icon: Sparkles,
  },
  question: {
    label: "Open Question",
    className:
      "border-purple-500/35 bg-purple-500/15 text-purple-700 dark:text-purple-300",
    icon: HelpCircle,
  },
  transcript: {
    label: "Transcript Moment",
    className:
      "border-zinc-400/35 bg-zinc-500/10 text-zinc-700 dark:text-zinc-300",
    icon: FileText,
  },
  summary: {
    label: "Summary",
    className:
      "border-indigo-400/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
    icon: FileText,
  },
};

function isSameLocalDay(ms: number, refMs: number): boolean {
  const a = new Date(ms);
  const b = new Date(refMs);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function getMeetingTimeMs(m: SavedMeeting): number {
  if (typeof m.createdAtMs === "number" && Number.isFinite(m.createdAtMs)) {
    return m.createdAtMs;
  }
  const parsed = Date.parse(m.date || "");
  return Number.isNaN(parsed) ? 0 : parsed;
}

function buildAbsoluteUrl(rawUrl?: string): string {
  if (!rawUrl) return "";
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  if (typeof window !== "undefined") {
    return `${window.location.origin}${rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`}`;
  }
  return rawUrl;
}

export const AskMeetingsDrawer: React.FC<AskMeetingsDrawerProps> = ({
  isOpen,
  onClose,
  meetings,
  onPrepareMeetings,
  onOpenMeeting,
  onStartMeeting,
}) => {
  const [messages, setMessages] = useState<DrawerMessage[]>([]);
  const [input, setInput] = useState("");
  const [scope, setScope] = useState<ArchiveScope>("all");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [copiedKey, setCopiedKey] = useState<string>("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      endRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [isOpen, messages, loading]);

  const scopedMeetings = useMemo(() => {
    const now = Date.now();
    if (scope === "today") {
      return meetings.filter((m) => {
        const ms = getMeetingTimeMs(m);
        return ms > 0 && isSameLocalDay(ms, now);
      });
    }
    if (scope === "week") {
      const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
      return meetings.filter((m) => getMeetingTimeMs(m) >= weekAgo);
    }
    if (scope === "starred") {
      return meetings.filter((m) =>
        (m.transcript || []).some((t) => Boolean(t.highlighted))
      );
    }
    return meetings;
  }, [meetings, scope]);

  const totalHighlightsCount = useMemo(
    () =>
      meetings.reduce(
        (acc, m) =>
          acc + (m.transcript || []).filter((t) => Boolean(t.highlighted)).length,
        0
      ),
    [meetings]
  );

  if (!isOpen) return null;

  const handleCopyUrl = async (key: string, rawUrl?: string) => {
    const full = buildAbsoluteUrl(rawUrl);
    if (!full) return;
    try {
      await navigator.clipboard.writeText(full);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? "" : prev));
      }, 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleInlineLinkClick = (rawHref: string) => {
    try {
      const parsed = new URL(
        rawHref,
        typeof window !== "undefined" ? window.location.origin : "http://localhost"
      );
      const reviewMatch = parsed.pathname.match(/^\/review\/([^/]+)$/);
      if (reviewMatch) {
        const mid = decodeURIComponent(reviewMatch[1]);
        const ts = parsed.searchParams.get("ts") || undefined;
        onOpenMeeting(mid, ts ? { timestamp: ts } : undefined);
        return;
      }
      const roomMatch = parsed.pathname.match(/^\/room\/([^/]+)$/);
      if (roomMatch) {
        const rid = decodeURIComponent(roomMatch[1]);
        onOpenMeeting(rid);
        return;
      }
      if (typeof window !== "undefined") {
        window.history.pushState({}, "", `${parsed.pathname}${parsed.search}`);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }
    } catch {
      // Ignore malformed link
    }
  };

  const renderInlineTokens = (line: string, keyPrefix: string) => {
    const tokenRegex =
      /(==[^=\n]+==|\*\*[^*\n]+\*\*|https?:\/\/[^\s)<>]+|\/(?:review|room|shared)\/[A-Za-z0-9._~:/?#@!$&'*+,;=%-]+)/g;
    const parts = line.split(tokenRegex);

    return parts.map((part, idx) => {
      const key = `${keyPrefix}-${idx}`;
      if (!part) return null;

      if (part.startsWith("==") && part.endsWith("==") && part.length > 4) {
        return (
          <mark
            key={key}
            className="bg-amber-200/80 dark:bg-amber-500/25 text-zinc-950 dark:text-amber-100 px-1 py-0.5 rounded font-medium"
          >
            {part.slice(2, -2)}
          </mark>
        );
      }

      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        return (
          <strong key={key} className="font-semibold text-zinc-950 dark:text-white">
            {part.slice(2, -2)}
          </strong>
        );
      }

      if (
        part.startsWith("http://") ||
        part.startsWith("https://") ||
        part.startsWith("/review/") ||
        part.startsWith("/room/") ||
        part.startsWith("/shared/")
      ) {
        const cleanHref = part.replace(/[.,;!?]+$/, "");
        const trailing = part.slice(cleanHref.length);
        const isWorkspaceRoute =
          cleanHref.includes("/review/") || cleanHref.includes("/room/");
        const label = isWorkspaceRoute
          ? cleanHref.includes("/room/")
            ? "Open Live Room"
            : "Open Meeting Link"
          : "Open Shared Link";

        return (
          <React.Fragment key={key}>
            <button
              type="button"
              onClick={() => handleInlineLinkClick(cleanHref)}
              className="inline-flex items-center gap-1 mx-0.5 px-1.5 py-0.5 rounded bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 font-medium underline decoration-indigo-400/50 underline-offset-2 transition-colors"
              title={cleanHref}
            >
              <span>{label}</span>
              <ArrowUpRight className="w-3 h-3 shrink-0" />
            </button>
            {trailing}
          </React.Fragment>
        );
      }

      return <React.Fragment key={key}>{part}</React.Fragment>;
    });
  };

  const renderFormattedAnswer = (text: string) => {
    const lines = text.split(/\r?\n/);
    return (
      <div className="space-y-1.5">
        {lines.map((line, i) => {
          if (!line.trim()) {
            return <div key={i} className="h-1" />;
          }
          return (
            <p key={i} className="leading-relaxed">
              {renderInlineTokens(line, `line-${i}`)}
            </p>
          );
        })}
      </div>
    );
  };

  const submitQuestion = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || loading) return;

    const targetPool = scopedMeetings.length > 0 ? scopedMeetings : meetings;

    const userTurn: DrawerMessage = {
      id: "qm-u-" + Date.now(),
      role: "user",
      text: trimmed,
      timestamp: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    };

    const nextHistory = [...messages, userTurn];
    setMessages(nextHistory);
    setInput("");
    setErrorMsg("");
    setLoading(true);

    try {
      const preparedMeetings = onPrepareMeetings
        ? await onPrepareMeetings(targetPool)
        : targetPool;

      const result = await askAcrossMeetingsClient(
        trimmed,
        preparedMeetings,
        nextHistory.slice(-8).map((m) => ({ role: m.role, text: m.text }))
      );

      const assistantTurn: DrawerMessage = {
        id: "qm-a-" + Date.now(),
        role: "assistant",
        text: result.answer,
        timestamp: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
        referencedMeetings: result.referencedMeetings,
        highlights: result.highlights,
      };
      setMessages((prev) => [...prev, assistantTurn]);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to query saved meetings.");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitQuestion(input);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end no-print">
      <div
        className="fixed inset-0 bg-zinc-950/50 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        aria-label="Ask Your Meetings"
        className="relative z-10 w-full max-w-xl h-full bg-white dark:bg-[#111114] border-l border-zinc-200 dark:border-zinc-800 flex flex-col shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-indigo-600/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                <MessageSquare className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  Ask Your Meetings Copilot
                </h2>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums truncate">
                  {meetings.length} {meetings.length === 1 ? "meeting" : "meetings"} ·{" "}
                  {totalHighlightsCount} starred highlights indexed
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMessages([]);
                    setErrorMsg("");
                  }}
                  className="p-2 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                  title="Clear conversation"
                  aria-label="Clear conversation"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                aria-label="Close Ask Your Meetings drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Archive Access Scope Filters */}
          {meetings.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: `All Archive (${meetings.length})` },
                  { id: "today", label: "Today" },
                  { id: "week", label: "Last 7 Days" },
                  { id: "starred", label: "Has Highlights" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setScope(item.id)}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                    scope === item.id
                      ? "border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
                      : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {meetings.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center space-y-3 py-10">
              <div className="w-11 h-11 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 flex items-center justify-center text-zinc-400">
                <FileText className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-xs">
                <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  No saved meetings yet
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  Record a live meeting first so AI can explain any topic, highlight exact moments, answer by date/time, and share direct links.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartMeeting();
                }}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5"
              >
                <VideoIcon className="w-3.5 h-3.5" />
                <span>Start a Meeting</span>
              </button>
            </div>
          ) : (
            <>
              {/* Quick-Prompt Chips */}
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Ask by date, time, speaker, topic, or highlight (English / Hinglish)
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={loading}
                      onClick={() => submitQuestion(prompt)}
                      className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[11px] font-medium text-zinc-700 dark:text-zinc-300 transition-colors disabled:opacity-50 text-left"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>

              {messages.length === 0 && !loading && (
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 space-y-1.5">
                  <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>Full Archive Access + Highlighted Explanations + Direct Links</span>
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                    Ask about any meeting, specific day or time (e.g. &ldquo;aaj 1 baje kya discuss hua?&rdquo; or &ldquo;Monday decisions&rdquo;), starred quotes, action items, or live rooms. Every answer highlights key moments and gives one-click jump &amp; share links.
                  </p>
                </div>
              )}

              {/* Message History */}
              <div className="space-y-5">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-2 ${
                      msg.role === "user" ? "items-end" : "items-start"
                    }`}
                  >
                    <div
                      className={`max-w-[95%] rounded-xl px-3.5 py-2.5 text-xs ${
                        msg.role === "user"
                          ? "bg-indigo-600 text-white whitespace-pre-wrap leading-relaxed"
                          : "border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/75 text-zinc-800 dark:text-zinc-200"
                      }`}
                    >
                      {msg.role === "assistant"
                        ? renderFormattedAnswer(msg.text)
                        : msg.text}
                    </div>

                    {/* Structured Highlighted Moments & Evidence Cards */}
                    {msg.role === "assistant" &&
                      msg.highlights &&
                      msg.highlights.length > 0 && (
                        <div className="w-full max-w-[95%] space-y-2">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 px-0.5 flex items-center gap-1">
                            <Star className="w-3 h-3 text-amber-500 fill-amber-500" />
                            <span>Highlighted Moments &amp; Evidence</span>
                          </p>
                          <div className="space-y-2">
                            {msg.highlights.map((h, idx) => {
                              const meta =
                                CATEGORY_META[h.category] || CATEGORY_META.transcript;
                              const CatIcon = meta.icon;
                              const copyId = `${msg.id}-hl-${idx}`;
                              return (
                                <div
                                  key={copyId}
                                  className="rounded-lg border border-amber-500/25 bg-amber-500/[0.04] dark:bg-amber-500/[0.06] p-3 space-y-2"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span
                                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium ${meta.className}`}
                                      >
                                        <CatIcon className="w-2.5 h-2.5" />
                                        {meta.label}
                                      </span>
                                      {h.speaker && (
                                        <span className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">
                                          {h.speaker}
                                        </span>
                                      )}
                                      {h.timestamp && (
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 text-[10px] font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                                          <Clock className="w-2.5 h-2.5" />
                                          {h.timestamp}
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-[10px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                                      {h.date}
                                    </span>
                                  </div>

                                  <blockquote className="border-l-2 border-amber-500 pl-2.5 py-0.5 text-xs text-zinc-900 dark:text-zinc-100 bg-amber-500/10 rounded-r px-2 font-medium">
                                    &ldquo;{h.quote}&rdquo;
                                  </blockquote>

                                  {h.explanation && (
                                    <p className="text-[11px] text-zinc-600 dark:text-zinc-300 leading-relaxed">
                                      {h.explanation}
                                    </p>
                                  )}

                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-200/60 dark:border-zinc-800/80">
                                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate max-w-[200px]">
                                      {h.meetingTitle}
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenMeeting(h.meetingId, {
                                            timestamp: h.timestamp,
                                            quote: h.quote,
                                          })
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-medium transition-colors"
                                      >
                                        <span>
                                          {h.isLiveRoom
                                            ? "Jump to Live Room"
                                            : h.timestamp
                                            ? `Jump to ${h.timestamp}`
                                            : "Open Meeting"}
                                        </span>
                                        <ArrowUpRight className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleCopyUrl(copyId, h.url)}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[11px] text-zinc-600 dark:text-zinc-300 transition-colors"
                                        title="Copy direct link"
                                      >
                                        {copiedKey === copyId ? (
                                          <>
                                            <Check className="w-3 h-3 text-emerald-500" />
                                            <span>Copied</span>
                                          </>
                                        ) : (
                                          <>
                                            <Copy className="w-3 h-3" />
                                            <span>Link</span>
                                          </>
                                        )}
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                    {/* Clickable Meeting Link Cards */}
                    {msg.role === "assistant" &&
                      msg.referencedMeetings &&
                      msg.referencedMeetings.length > 0 && (
                        <div className="w-full max-w-[95%] space-y-1.5">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 px-0.5">
                            Referenced Meetings &amp; Links
                          </p>
                          <div className="flex flex-col gap-1.5">
                            {msg.referencedMeetings.map((ref) => {
                              const refCopyKey = `${msg.id}-ref-${ref.id}`;
                              const refUrl =
                                ref.url ||
                                (ref.isLiveRoom
                                  ? `/room/${encodeURIComponent(ref.id)}`
                                  : `/review/${encodeURIComponent(ref.id)}`);
                              return (
                                <div
                                  key={ref.id}
                                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-indigo-500/25 bg-indigo-500/[0.06] dark:bg-indigo-500/10"
                                >
                                  <button
                                    type="button"
                                    onClick={() => onOpenMeeting(ref.id)}
                                    className="flex items-center gap-2 min-w-0 text-left group"
                                    title={`Open ${ref.title}`}
                                  >
                                    {ref.isLiveRoom ? (
                                      <Radio className="w-3.5 h-3.5 text-rose-500 shrink-0 animate-pulse" />
                                    ) : (
                                      <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                                    )}
                                    <div className="min-w-0">
                                      <div className="text-xs font-medium text-indigo-700 dark:text-indigo-300 group-hover:underline truncate max-w-[230px]">
                                        {ref.title}
                                      </div>
                                      <div className="flex items-center gap-2 text-[10px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                                        <span className="inline-flex items-center gap-0.5">
                                          <Calendar className="w-2.5 h-2.5" />
                                          {ref.date}
                                        </span>
                                        {ref.duration && (
                                          <span className="inline-flex items-center gap-0.5">
                                            <Clock className="w-2.5 h-2.5" />
                                            {ref.duration}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </button>

                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => onOpenMeeting(ref.id)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-medium transition-colors"
                                    >
                                      <span>{ref.isLiveRoom ? "Open Room" : "Open"}</span>
                                      <ArrowUpRight className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleCopyUrl(refCopyKey, refUrl)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[11px] text-zinc-600 dark:text-zinc-300 transition-colors"
                                      title="Copy meeting link"
                                    >
                                      {copiedKey === refCopyKey ? (
                                        <Check className="w-3 h-3 text-emerald-500" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                    </button>
                                    {ref.shareUrl && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleCopyUrl(`${refCopyKey}-pub`, ref.shareUrl)
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] text-emerald-700 dark:text-emerald-300 transition-colors"
                                        title="Copy public share link"
                                      >
                                        {copiedKey === `${refCopyKey}-pub` ? (
                                          <Check className="w-3 h-3" />
                                        ) : (
                                          <ExternalLink className="w-3 h-3" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                    <span className="text-[10px] text-zinc-400 font-mono tabular-nums px-1">
                      {msg.timestamp}
                    </span>
                  </div>
                ))}

                {/* Loading Skeleton */}
                {loading && (
                  <div className="max-w-[95%] rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-3.5 space-y-2.5">
                    <div className="h-3 w-36 rounded skeleton-shimmer" />
                    <div className="space-y-2">
                      <div className="h-3 w-full rounded skeleton-shimmer" />
                      <div className="h-3 w-11/12 rounded skeleton-shimmer" />
                      <div className="h-3 w-3/4 rounded skeleton-shimmer" />
                    </div>
                    <div className="flex gap-2 pt-1">
                      <div className="h-6 w-36 rounded-md skeleton-shimmer" />
                    </div>
                  </div>
                )}

                {errorMsg && (
                  <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div ref={endRef} />
              </div>
            </>
          )}
        </div>

        {/* Bottom Input Bar */}
        <form
          onSubmit={handleSubmit}
          className="p-4 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={meetings.length === 0 || loading}
            placeholder={
              meetings.length === 0
                ? "Save a meeting to start asking questions..."
                : "Ask about any meeting, date, time, decision, or speaker..."
            }
            className="flex-1 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={meetings.length === 0 || loading || !input.trim()}
            className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 shrink-0 transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        </form>
      </aside>
    </div>
  );
};
