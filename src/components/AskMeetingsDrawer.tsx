import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Calendar,
  FileText,
  MessageSquare,
  Send,
  Trash2,
  Video as VideoIcon,
  X,
} from "lucide-react";
import {
  askAcrossMeetingsClient,
  ReferencedMeeting,
  SavedMeeting,
} from "../services/askMeetingsService";

interface DrawerMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  referencedMeetings?: ReferencedMeeting[];
}

interface AskMeetingsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  meetings: SavedMeeting[];
  onOpenMeeting: (meetingId: string) => void;
  onStartMeeting: () => void;
}

const QUICK_PROMPTS = [
  "What did we decide on pricing?",
  "List all open action items",
  "Any blockers mentioned recently?",
  "Summarize recent key decisions",
];

export const AskMeetingsDrawer: React.FC<AskMeetingsDrawerProps> = ({
  isOpen,
  onClose,
  meetings,
  onOpenMeeting,
  onStartMeeting,
}) => {
  const [messages, setMessages] = useState<DrawerMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      endRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [isOpen, messages, loading]);

  if (!isOpen) return null;

  const submitQuestion = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || loading) return;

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
      const result = await askAcrossMeetingsClient(
        trimmed,
        meetings,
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
        className="relative z-10 w-full max-w-lg h-full bg-white dark:bg-[#111114] border-l border-zinc-200 dark:border-zinc-800 flex flex-col shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-indigo-600/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                Ask Your Meetings
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums truncate">
                {meetings.length} saved {meetings.length === 1 ? "meeting" : "meetings"} indexed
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
                  Record and save a meeting first so you can search across transcripts, decisions, and tasks with cited sources.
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
                  Suggested questions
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
                  <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                    Cited answers across your meeting archive
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                    Every answer checks your saved summaries, decisions, action items, and transcripts, citing the exact meeting title and date.
                  </p>
                </div>
              )}

              {/* Message History */}
              <div className="space-y-4">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-1.5 ${
                      msg.role === "user" ? "items-end" : "items-start"
                    }`}
                  >
                    <div
                      className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        msg.role === "user"
                          ? "bg-indigo-600 text-white"
                          : "border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-zinc-800 dark:text-zinc-200"
                      }`}
                    >
                      {msg.text}
                    </div>

                    {/* Clickable Meeting Source Chips */}
                    {msg.role === "assistant" &&
                      msg.referencedMeetings &&
                      msg.referencedMeetings.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 max-w-[92%]">
                          {msg.referencedMeetings.map((ref) => (
                            <button
                              key={ref.id}
                              type="button"
                              onClick={() => onOpenMeeting(ref.id)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 transition-colors"
                              title={`Open ${ref.title}`}
                            >
                              <FileText className="w-3 h-3 shrink-0" />
                              <span className="truncate max-w-[190px]">{ref.title}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-[10px] opacity-80 inline-flex items-center gap-0.5 shrink-0">
                                <Calendar className="w-2.5 h-2.5" />
                                {ref.date}
                              </span>
                              <ArrowUpRight className="w-3 h-3 shrink-0" />
                            </button>
                          ))}
                        </div>
                      )}

                    <span className="text-[10px] text-zinc-400 font-mono tabular-nums px-1">
                      {msg.timestamp}
                    </span>
                  </div>
                ))}

                {/* Loading Skeleton */}
                {loading && (
                  <div className="max-w-[92%] rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-3.5 space-y-2.5">
                    <div className="h-3 w-32 rounded skeleton-shimmer" />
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
                : "Ask a question across your saved meetings..."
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
