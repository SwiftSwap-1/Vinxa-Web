import React, { useEffect, useRef, useState } from "react";
import {
  Bot,
  Check,
  Copy,
  GripHorizontal,
  Minimize2,
  RefreshCw,
  Send,
  Trash2,
  AlertCircle,
} from "lucide-react";

export interface AssistantContextPayload {
  activeView: string;
  meetingTitle?: string;
  participants?: string[];
  summary?: string;
  actionItems?: { task: string; assignee: string; deadline: string; completed: boolean }[];
  transcript?: { speaker: string; text: string; timestamp: string }[];
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
}

interface FloatingAssistantProps {
  context: AssistantContextPayload;
}

export const FloatingAssistant: React.FC<FloatingAssistantProps> = ({ context }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const PANEL_WIDTH = typeof window !== "undefined" ? Math.min(368, window.innerWidth - 24) : 368;
  const PANEL_HEIGHT = typeof window !== "undefined" ? Math.min(480, window.innerHeight - 32) : 480;
  const BUTTON_WIDTH = 52;
  const BUTTON_HEIGHT = 52;

  const [position, setPosition] = useState<{ x: number; y: number }>(() => {
    if (typeof window === "undefined") return { x: 24, y: 24 };
    return {
      x: Math.max(12, window.innerWidth - BUTTON_WIDTH - 20),
      y: Math.max(12, window.innerHeight - BUTTON_HEIGHT - 20),
    };
  });

  const dragStateRef = useRef<{
    active: boolean;
    startPointerX: number;
    startPointerY: number;
    startPosX: number;
    startPosY: number;
    moved: boolean;
  }>({
    active: false,
    startPointerX: 0,
    startPointerY: 0,
    startPosX: 0,
    startPosY: 0,
    moved: false,
  });

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const clampPosition = (x: number, y: number, open: boolean) => {
    const w = open ? Math.min(368, window.innerWidth - 24) : BUTTON_WIDTH;
    const h = open ? Math.min(480, window.innerHeight - 32) : BUTTON_HEIGHT;
    return {
      x: Math.max(12, Math.min(window.innerWidth - w - 12, x)),
      y: Math.max(12, Math.min(window.innerHeight - h - 12, y)),
    };
  };

  useEffect(() => {
    const handleResize = () => {
      setPosition((prev) => clampPosition(prev.x, prev.y, isOpen));
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isOpen, loading]);

  const handleToggleOpen = (nextOpen: boolean) => {
    setIsOpen(nextOpen);
    setPosition((prev) => {
      if (nextOpen) {
        // Expand gracefully upward/leftward from button if near bottom-right
        const targetX = prev.x + BUTTON_WIDTH - Math.min(368, window.innerWidth - 24);
        const targetY = prev.y + BUTTON_HEIGHT - Math.min(480, window.innerHeight - 32);
        return clampPosition(
          prev.x > window.innerWidth / 2 ? targetX : prev.x,
          prev.y > window.innerHeight / 2 ? targetY : prev.y,
          true
        );
      }
      // Collapse back smoothly
      return clampPosition(
        prev.x > window.innerWidth / 2
          ? prev.x + Math.min(368, window.innerWidth - 24) - BUTTON_WIDTH
          : prev.x,
        prev.y > window.innerHeight / 2
          ? prev.y + Math.min(480, window.innerHeight - 32) - BUTTON_HEIGHT
          : prev.y,
        false
      );
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button[data-no-drag='true']")) {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      active: true,
      startPointerX: e.clientX,
      startPointerY: e.clientY,
      startPosX: position.x,
      startPosY: position.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragStateRef.current.active) return;
    const dx = e.clientX - dragStateRef.current.startPointerX;
    const dy = e.clientY - dragStateRef.current.startPointerY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
      dragStateRef.current.moved = true;
    }
    if (dragStateRef.current.moved) {
      setPosition(
        clampPosition(
          dragStateRef.current.startPosX + dx,
          dragStateRef.current.startPosY + dy,
          isOpen
        )
      );
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>, onClickIfStatic?: () => void) => {
    if (!dragStateRef.current.active) return;
    const wasMoved = dragStateRef.current.moved;
    dragStateRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    if (!wasMoved && onClickIfStatic) {
      onClickIfStatic();
    }
  };

  const sendQuery = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || loading) return;

    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const userMsg: ChatMessage = {
      id: "u-" + Date.now(),
      role: "user",
      text: trimmed,
      timestamp: now,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput("");
    setErrorMsg("");
    setLoading(true);

    try {
      const res = await fetch("/api/gemini/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: trimmed,
          history: nextHistory.slice(-10).map((m) => ({ role: m.role, text: m.text })),
          context,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Unable to complete assistant query.");
      }

      const assistantMsg: ChatMessage = {
        id: "a-" + Date.now(),
        role: "assistant",
        text: data.reply || "No response received.",
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to connect to Gemini Flash assistant.");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendQuery(input);
  };

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const quickPrompts = context.meetingTitle
    ? [
        "Summarize this meeting concisely",
        "List open action items and owners",
        "Draft a follow-up email",
      ]
    : [
        "How do I run an effective meeting?",
        "Draft a concise meeting agenda template",
        "Summarize my workspace tasks",
      ];

  if (!isOpen) {
    return (
      <div
        style={{ left: `${position.x}px`, top: `${position.y}px` }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => handlePointerUp(e, () => handleToggleOpen(true))}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleToggleOpen(true);
          }
        }}
        title="Ask Assistant (Drag to move)"
        aria-label="Open movable AI Assistant"
        className="fixed z-40 w-[52px] h-[52px] rounded-full bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg border border-indigo-400/40 flex items-center justify-center cursor-grab active:cursor-grabbing select-none touch-none transition-colors no-print"
      >
        <Bot className="w-5 h-5" />
      </div>
    );
  }

  return (
    <section
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        width: `${PANEL_WIDTH}px`,
        height: `${PANEL_HEIGHT}px`,
      }}
      aria-label="Floating AI Assistant"
      className="fixed z-40 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl flex flex-col overflow-hidden no-print"
    >
      {/* Draggable Header */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => handlePointerUp(e)}
        className="px-3.5 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/90 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none touch-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              Vinxa Assistant
            </p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
              Drag header to move · Gemini Flash
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              data-no-drag="true"
              onClick={() => {
                setMessages([]);
                setErrorMsg("");
              }}
              className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors"
              title="Clear conversation"
              aria-label="Clear conversation"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            data-no-drag="true"
            onClick={() => handleToggleOpen(false)}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors"
            title="Minimize assistant"
            aria-label="Minimize assistant"
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {messages.length === 0 ? (
          <div className="space-y-3 py-2">
            <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Ask any question—about your current meeting, action items, writing follow-ups, or general topics.
            </p>
            {context.meetingTitle && (
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-800 rounded-lg px-2.5 py-1.5 bg-zinc-50 dark:bg-zinc-900/60 truncate">
                Context: {context.meetingTitle}
              </p>
            )}
            <div className="flex flex-col gap-1.5 pt-1">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendQuery(prompt)}
                  className="text-left text-xs px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col gap-1 ${
                msg.role === "user" ? "items-end" : "items-start"
              }`}
            >
              <div
                className={`max-w-[88%] rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                  msg.role === "user"
                    ? "bg-indigo-600 text-white"
                    : "border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/80 text-zinc-800 dark:text-zinc-200"
                }`}
              >
                {msg.text}
              </div>
              <div className="flex items-center gap-2 text-[10px] text-zinc-400 font-mono tabular-nums px-1">
                <span>{msg.timestamp}</span>
                {msg.role === "assistant" && (
                  <button
                    type="button"
                    onClick={() => handleCopy(msg.id, msg.text)}
                    className="hover:text-zinc-600 dark:hover:text-zinc-200 inline-flex items-center gap-0.5"
                    aria-label="Copy response"
                  >
                    {copiedId === msg.id ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-500" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          ))
        )}

        {loading && (
          <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 px-1 py-1">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-500" />
            <span>Thinking...</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-2.5 rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-[11px] flex items-start gap-2">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="p-2.5 border-t border-zinc-200 dark:border-zinc-800 flex items-center gap-2 bg-white dark:bg-[#111114]"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask anything..."
          className="flex-1 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg text-xs font-medium flex items-center justify-center shrink-0 transition-colors"
          aria-label="Send message"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </section>
  );
};
