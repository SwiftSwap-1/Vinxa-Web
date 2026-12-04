import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  HelpCircle,
  Languages,
  ListChecks,
  Lock,
  Mic,
  Monitor,
  Moon,
  RefreshCw,
  Star,
  Sun,
  Eye,
  XCircle,
} from "lucide-react";
import { BrandMark } from "./BrandMark";
import { SpeakerPill } from "./SpeakerPill";
import { fetchSharedMeetingByTokenApi } from "../services/meetingsApi";
import type { MeetingRecord, TranscriptItem } from "../types/meeting";
import {
  exportMeetingToPdf,
  previewPdfMeetingData,
} from "../utils/exportMeetingPdf";
import {
  formatActionDateTime,
  getActionItemDeadlineStatus,
} from "../utils/actionItemUtils";

interface SharedMeetingViewProps {
  token: string;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onGoHome: () => void;
}

export const SharedMeetingView: React.FC<SharedMeetingViewProps> = ({
  token,
  darkMode,
  onToggleDarkMode,
  onGoHome,
}) => {
  const [meeting, setMeeting] = useState<MeetingRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [transcriptView, setTranscriptView] = useState<"chronological" | "by-speaker">(
    "chronological"
  );
  const [onlyHighlighted, setOnlyHighlighted] = useState(false);
  const [exportStatus, setExportStatus] = useState<"" | "pdf" | "pdf-preview" | "md">("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    fetchSharedMeetingByTokenApi(token)
      .then((rec) => {
        if (active) setMeeting(rec);
      })
      .catch((err: any) => {
        if (active) {
          setError(
            err?.message ||
              "This shared meeting note link is invalid, private, or has been revoked."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    const canonicalUrl = `${window.location.origin}${window.location.pathname}`;
    let canonicalEl = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonicalEl) {
      canonicalEl = document.createElement("link");
      canonicalEl.rel = "canonical";
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.href = canonicalUrl;
    const ogUrlEl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    if (ogUrlEl) ogUrlEl.content = canonicalUrl;
    if (meeting) {
      const title = `${meeting.title} — Vinxa Live`;
      document.title = title;
      const desc =
        meeting.summary?.slice(0, 155) ||
        "Shared meeting notes, decisions, and transcript captured with Vinxa Live.";
      const descEl = document.querySelector<HTMLMetaElement>('meta[name="description"]');
      if (descEl) descEl.content = desc;
      const ogTitleEl = document.querySelector<HTMLMetaElement>('meta[property="og:title"]');
      if (ogTitleEl) ogTitleEl.content = title;
      const ogDescEl = document.querySelector<HTMLMetaElement>('meta[property="og:description"]');
      if (ogDescEl) ogDescEl.content = desc;
    } else {
      document.title = "Shared Meeting Notes — Vinxa Live";
    }
  }, [meeting]);

  const handleExportMd = (m: MeetingRecord) => {
    const md = `# ${m.title}
**Date:** ${m.date} | **Duration:** ${m.duration} | **Tone:** ${m.sentiment}
**Speakers:** ${m.participants.join(", ") || "None detected"}

## Summary
${m.summary}

## Key Decisions
${m.decisions.length > 0 ? m.decisions.map((d) => `- ${d}`).join("\n") : "- None recorded"}

## Action Items
${
  m.actionItems.length > 0
    ? m.actionItems
        .map(
          (a) =>
            `- [${a.completed ? "x" : " "}] ${a.task} (@${a.assignee} · ${a.deadline})`
        )
        .join("\n")
    : "- None recorded"
}

## Transcript
${m.transcript
  .map((t) => {
    const orig = (t.originalText || t.text || "").trim();
    const eng = (t.englishText || "").trim();
    const langTag = t.detectedLanguage ? ` [${t.detectedLanguage}]` : "";
    const body =
      eng && orig && eng.toLowerCase() !== orig.toLowerCase()
        ? `${orig}\n> **English:** ${eng}`
        : orig;
    return `[${t.timestamp}]${langTag}${t.highlighted ? " [HIGHLIGHTED]" : ""} **${t.speaker}:** ${body}`;
  })
  .join("\n\n")}
`;
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${m.title.replace(/[^a-z0-9]/gi, "_").toLowerCase()}_shared.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExportStatus("md");
    setTimeout(() => setExportStatus(""), 2500);
  };

  const visibleTranscript = (meeting?.transcript || []).filter((t) =>
    onlyHighlighted ? Boolean(t.highlighted) : true
  );

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100">
      <header className="sticky top-0 z-30 h-14 border-b border-zinc-200 dark:border-zinc-800/80 bg-white/90 dark:bg-[#0D0D10]/90 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onGoHome}
            className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap"
          >
            <BrandMark className="w-6 h-6 shrink-0" />
            <span>Vinxa Live</span>
          </button>
          <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400 border-l border-zinc-200 dark:border-zinc-800 pl-3">
            <Lock className="w-3 h-3" />
            <span>Read-Only Shared Note</span>
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/70"
            aria-label="Toggle theme"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onGoHome}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Open Vinxa Live</span>
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-4">
        {loading ? (
          <div className="p-12 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-center space-y-3">
            <RefreshCw className="w-6 h-6 text-indigo-500 animate-spin mx-auto" />
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Loading shared meeting report...
            </p>
          </div>
        ) : error || !meeting ? (
          <div className="p-10 rounded-xl border border-rose-500/30 bg-white dark:bg-[#111114] text-center space-y-4 max-w-lg mx-auto mt-10">
            <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
            <div className="space-y-1">
              <h1 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Shared Note Unavailable
              </h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {error}
              </p>
            </div>
            <button
              type="button"
              onClick={onGoHome}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium"
            >
              Return to Vinxa Live
            </button>
          </div>
        ) : (
          <div className="space-y-4 print-container">
            {/* Export Bar */}
            <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] flex flex-wrap items-center justify-between gap-3 no-print">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                Shared meeting report (read-only access)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleExportMd(meeting)}
                  className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5"
                >
                  {exportStatus === "md" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{exportStatus === "md" ? "MD Exported" : "Export MD"}</span>
                </button>
                <div className="inline-flex items-stretch rounded-lg shadow-sm border border-indigo-700/50 bg-indigo-600 divide-x divide-indigo-700/60 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => {
                      previewPdfMeetingData(meeting);
                      setExportStatus("pdf-preview");
                      setTimeout(() => setExportStatus(""), 2500);
                    }}
                    title="Open in Browser PDF Viewer"
                    className="px-3 py-1.5 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{exportStatus === "pdf-preview" ? "Opening..." : "View PDF"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportMeetingToPdf(meeting);
                      setExportStatus("pdf");
                      setTimeout(() => setExportStatus(""), 2500);
                    }}
                    title="Direct Download PDF File"
                    className="px-2.5 py-1.5 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1 transition-colors"
                  >
                    {exportStatus === "pdf" ? (
                      <Check className="w-3.5 h-3.5 text-emerald-300" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>{exportStatus === "pdf" ? "Exported" : "Download"}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Overview */}
            <section className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <div className="flex items-center gap-2">
                  <span>{meeting.sentiment} Tone</span>
                  {meeting.captureSource && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        {meeting.captureSource === "tab" ? (
                          <Monitor className="w-3 h-3 text-indigo-500" />
                        ) : (
                          <Mic className="w-3 h-3 text-indigo-500" />
                        )}
                        <span>
                          {meeting.captureSource === "tab" ? "Browser Tab Audio" : "Microphone"}
                        </span>
                      </span>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>{meeting.date}</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    <span>{meeting.duration}</span>
                  </span>
                </div>
              </div>

              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                {meeting.title}
              </h1>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-zinc-500 dark:text-zinc-400">
                  Speakers ({meeting.participants.length}):
                </span>
                {meeting.participants.map((p, idx) => (
                  <SpeakerPill key={idx} speaker={p} editable={false} />
                ))}
              </div>
            </section>

            {/* Summary */}
            <section className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-4">
              <h2 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <FileText className="w-4 h-4 text-indigo-500" />
                <span>Meeting Summary</span>
              </h2>
              <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
                {meeting.summary}
              </p>
              {meeting.keyPoints && meeting.keyPoints.length > 0 && (
                <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 space-y-2">
                  <h3 className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Key Discussion Points
                  </h3>
                  <ul className="space-y-1.5">
                    {meeting.keyPoints.map((pt, idx) => (
                      <li
                        key={idx}
                        className="text-xs text-zinc-600 dark:text-zinc-300 flex items-start gap-2"
                      >
                        <span className="text-indigo-500 mt-0.5 shrink-0">•</span>
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* Decisions & Tasks */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-3">
                <div className="flex items-center gap-2 border-b border-zinc-100 dark:border-zinc-800 pb-3">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                    Key Decisions
                  </h3>
                </div>
                {meeting.decisions.length === 0 ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 italic">
                    No confirmed decisions recorded.
                  </p>
                ) : (
                  <ul className="space-y-2 text-xs text-zinc-700 dark:text-zinc-300">
                    {meeting.decisions.map((dec, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="font-mono tabular-nums text-zinc-400 shrink-0">
                          {String(idx + 1).padStart(2, "0")}.
                        </span>
                        <span>{dec}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-3">
                <div className="flex items-center gap-2 border-b border-zinc-100 dark:border-zinc-800 pb-3">
                  <ListChecks className="w-4 h-4 text-indigo-500" />
                  <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                    Action Items &amp; Owners
                  </h3>
                </div>
                {meeting.actionItems.length === 0 ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 italic">
                    No action items identified.
                  </p>
                ) : (
                  <ul className="space-y-2.5 text-xs">
                    {meeting.actionItems.map((act) => {
                      const dlStatus = getActionItemDeadlineStatus(act);
                      return (
                        <li key={act.id} className="space-y-0.5">
                          <div className="flex items-start gap-1.5">
                            {dlStatus === "completed" || dlStatus === "completed_after_deadline" ? (
                              <CheckCircle2
                                className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                                aria-label="Completed"
                              />
                            ) : dlStatus === "overdue" ? (
                              <XCircle
                                className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
                                aria-label="Missed deadline"
                              />
                            ) : null}
                            <p
                              className={`font-medium ${
                                act.completed
                                  ? "line-through text-zinc-400"
                                  : "text-zinc-900 dark:text-zinc-100"
                              }`}
                            >
                              {act.task}
                            </p>
                          </div>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 flex flex-wrap items-center gap-1.5">
                            <span>@{act.assignee}</span>
                            {act.role && act.role !== "Not specified" && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Role: {act.role}</span>
                              </>
                            )}
                            {act.assignedBy && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>By: {act.assignedBy}</span>
                              </>
                            )}
                            {act.assignedAt && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  Assigned: {formatActionDateTime(act.assignedAt)}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              Due:{" "}
                              {act.deadlineAt
                                ? formatActionDateTime(act.deadlineAt)
                                : act.deadline}
                            </span>
                            {dlStatus === "completed_after_deadline" && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Completed</span>
                                </span>
                              </>
                            )}
                            {dlStatus === "overdue" && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium">
                                  <XCircle className="w-3 h-3" />
                                  <span>Not Completed</span>
                                </span>
                              </>
                            )}
                            {act.reminderSentToAssignee && act.reminderSentToAssigner && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Reminder sent to both</span>
                              </>
                            )}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>

            {meeting.unresolvedQuestions && meeting.unresolvedQuestions.length > 0 && (
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-2">
                <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-amber-500" />
                  <span>Open Questions</span>
                </h3>
                <ul className="space-y-1.5 text-xs text-zinc-700 dark:text-zinc-300">
                  {meeting.unresolvedQuestions.map((q, idx) => (
                    <li key={idx}>? {q}</li>
                  ))}
                </ul>
              </section>
            )}

            {/* Transcript */}
            <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 dark:border-zinc-800 pb-3">
                <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                  Transcript ({visibleTranscript.length} entries)
                </h3>
                <div className="flex items-center gap-2 no-print">
                  <button
                    type="button"
                    onClick={() => setOnlyHighlighted(!onlyHighlighted)}
                    className={`px-2.5 py-1 rounded-md border text-xs font-medium flex items-center gap-1 ${
                      onlyHighlighted
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                        : "border-zinc-200 dark:border-zinc-800 text-zinc-500"
                    }`}
                  >
                    <Star className="w-3 h-3" />
                    <span>Highlighted</span>
                  </button>
                  <div className="flex items-center gap-1 p-0.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900">
                    <button
                      type="button"
                      onClick={() => setTranscriptView("chronological")}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                        transcriptView === "chronological"
                          ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                          : "text-zinc-500"
                      }`}
                    >
                      Chronological
                    </button>
                    <button
                      type="button"
                      onClick={() => setTranscriptView("by-speaker")}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                        transcriptView === "by-speaker"
                          ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                          : "text-zinc-500"
                      }`}
                    >
                      Speaker-Wise
                    </button>
                  </div>
                </div>
              </div>

              {transcriptView === "chronological" ? (
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 max-h-[520px] overflow-y-auto pr-1">
                  {visibleTranscript.map((t) => {
                    const orig = (t.originalText || t.text || "").trim();
                    const eng = (t.englishText || "").trim();
                    const hasTranslation = Boolean(
                      !t.isSystemNote && eng && orig && eng.toLowerCase() !== orig.toLowerCase()
                    );
                    return (
                      <div key={t.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <SpeakerPill speaker={t.speaker} editable={false} />
                            {t.detectedLanguage && !t.isSystemNote && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-indigo-500/25 bg-indigo-500/[0.08] text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                                <Languages className="w-2.5 h-2.5" />
                                <span>{t.detectedLanguage}</span>
                              </span>
                            )}
                            {t.highlighted && (
                              <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                                Highlighted
                              </span>
                            )}
                          </div>
                          <span className="font-mono tabular-nums text-[11px] text-zinc-400">
                            {t.timestamp}
                          </span>
                        </div>
                        {hasTranslation ? (
                          <div className="space-y-1">
                            <p className="text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mr-1.5">
                                {t.detectedLanguage || "Original"}:
                              </span>
                              {orig}
                            </p>
                            <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mr-1.5">
                                English:
                              </span>
                              {eng}
                            </p>
                          </div>
                        ) : (
                          <p className="text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                            {orig}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                  {Array.from(
                    visibleTranscript
                      .filter((t) => !t.isSystemNote)
                      .reduce((map, entry) => {
                        const list = map.get(entry.speaker) || [];
                        list.push(entry);
                        map.set(entry.speaker, list);
                        return map;
                      }, new Map<string, TranscriptItem[]>())
                      .entries()
                  ).map(([spk, entries]) => (
                    <div
                      key={spk}
                      className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/50 p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <SpeakerPill speaker={spk} editable={false} />
                        <span className="font-mono tabular-nums text-[11px] text-zinc-500">
                          {entries.length} turns
                        </span>
                      </div>
                      <ul className="space-y-2 text-xs text-zinc-700 dark:text-zinc-300">
                        {entries.map((entry) => {
                          const orig = (entry.originalText || entry.text || "").trim();
                          const eng = (entry.englishText || "").trim();
                          const hasTranslation = Boolean(
                            eng && orig && eng.toLowerCase() !== orig.toLowerCase()
                          );
                          return (
                            <li key={entry.id} className="flex items-start gap-2">
                              <span className="font-mono tabular-nums text-[11px] text-zinc-400 shrink-0 mt-0.5">
                                {entry.timestamp}
                              </span>
                              <div className="space-y-0.5">
                                <span>{orig}</span>
                                {hasTranslation && (
                                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                                    <span className="font-semibold text-indigo-600 dark:text-indigo-400 mr-1">
                                      EN:
                                    </span>
                                    {eng}
                                  </p>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
};
