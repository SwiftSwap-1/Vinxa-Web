import { jsPDF } from "jspdf";
import type { CaptureSource } from "../types/meeting";

export interface PdfTranscriptItem {
  id: string;
  speaker: string;
  text: string;
  originalText?: string;
  englishText?: string;
  detectedLanguage?: string;
  timestamp: string;
  isSystemNote?: boolean;
  highlighted?: boolean;
}

import { formatActionDateTime, getActionItemDeadlineStatus } from "./actionItemUtils";

export interface PdfActionItem {
  id: string;
  task: string;
  assignee: string;
  role?: string;
  assignedBy?: string;
  assignedAt?: string;
  deadline: string;
  deadlineAt?: string;
  completed: boolean;
  completedAt?: string;
  uncertain?: boolean;
}

export interface PdfMeetingData {
  id: string;
  title: string;
  date: string;
  duration: string;
  participants: string[];
  transcript: PdfTranscriptItem[];
  summary: string;
  keyTopics: string[];
  decisions: string[];
  actionItems: PdfActionItem[];
  sentiment: string;
  captureSource?: CaptureSource;
  keyPoints?: string[];
  unresolvedQuestions?: string[];
  uncertainties?: string[];
}

// Normalize Unicode punctuation cleanly for standard PDF Type1 fonts
const sanitizePdfText = (input: string): string => {
  return (input || "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u00B7/g, "|")
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, " ")
    .trim();
};

export function buildMeetingPdfDoc(meeting: PdfMeetingData): jsPDF {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210
  const pageHeight = doc.internal.pageSize.getHeight(); // 297
  const margin = 16;
  const contentWidth = pageWidth - margin * 2;
  const bottomLimit = pageHeight - 18;
  let y = 16;

  const palette = {
    indigo: [79, 70, 229] as [number, number, number],
    indigoDark: [49, 46, 129] as [number, number, number],
    ink: [24, 24, 27] as [number, number, number],
    muted: [113, 113, 122] as [number, number, number],
    border: [228, 228, 231] as [number, number, number],
    surface: [244, 244, 245] as [number, number, number],
    emerald: [5, 150, 105] as [number, number, number],
    amber: [217, 119, 6] as [number, number, number],
  };

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight > bottomLimit) {
      doc.addPage();
      y = 20;
    }
  };

  const drawSectionHeading = (num: string, label: string) => {
    ensureSpace(14);
    y += 3;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...palette.indigo);
    doc.text(num, margin, y);

    doc.setFontSize(11.5);
    doc.setTextColor(...palette.ink);
    doc.text(label, margin + 8, y);

    y += 2.5;
    doc.setDrawColor(...palette.border);
    doc.setLineWidth(0.35);
    doc.line(margin, y, margin + contentWidth, y);
    y += 5.5;
  };

  // --- Executive Top Banner ---
  doc.setFillColor(...palette.indigoDark);
  doc.roundedRect(margin, y, contentWidth, 24, 2.5, 2.5, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(199, 210, 254);
  doc.text("VINXA LIVE  |  MEETING INTELLIGENCE REPORT", margin + 6, y + 7.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(224, 231, 255);
  const exportedStr = sanitizePdfText(`Generated ${new Date().toLocaleString()}`);
  doc.text(exportedStr, margin + contentWidth - 6, y + 7.5, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(255, 255, 255);
  const safeTitle = sanitizePdfText(meeting.title || "Untitled Meeting");
  const titleLines = doc.splitTextToSize(safeTitle, contentWidth - 12);
  doc.text(titleLines[0] || "Untitled Meeting", margin + 6, y + 16.5);

  y += 28;

  if (titleLines.length > 1) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(...palette.ink);
    const fullLines = doc.splitTextToSize(safeTitle, contentWidth);
    doc.text(fullLines, margin, y + 3);
    y += fullLines.length * 5.8 + 4;
  }

  // --- Metadata Summary Card ---
  const participantsText = sanitizePdfText(
    meeting.participants.length > 0 ? meeting.participants.join(", ") : "None detected"
  );
  const participantLines = doc.splitTextToSize(participantsText, contentWidth - 36);
  const metaHeight = 20 + Math.max(1, participantLines.length) * 4.5;

  ensureSpace(metaHeight + 4);
  doc.setFillColor(...palette.surface);
  doc.setDrawColor(...palette.border);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, y, contentWidth, metaHeight, 2, 2, "FD");

  const col1 = margin + 5;
  const col2 = margin + contentWidth * 0.34;
  const col3 = margin + contentWidth * 0.56;
  const col4 = margin + contentWidth * 0.78;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(...palette.muted);
  doc.text("DATE & TIME", col1, y + 6);
  doc.text("DURATION", col2, y + 6);
  doc.text("CAPTURE SOURCE", col3, y + 6);
  doc.text("TONE", col4, y + 6);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.8);
  doc.setTextColor(...palette.ink);
  doc.text(sanitizePdfText(meeting.date || "N/A"), col1, y + 11.2);
  doc.text(sanitizePdfText(meeting.duration || "00:00"), col2, y + 11.2);
  doc.text(
    meeting.captureSource === "tab"
      ? "Browser Tab Audio"
      : meeting.captureSource === "microphone"
      ? "Microphone"
      : "Workspace Audio",
    col3,
    y + 11.2
  );
  doc.text(sanitizePdfText(meeting.sentiment || "Productive"), col4, y + 11.2);

  doc.setDrawColor(...palette.border);
  doc.line(margin + 5, y + 14.5, margin + contentWidth - 5, y + 14.5);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(...palette.muted);
  doc.text(`SPEAKERS (${meeting.participants.length})`, col1, y + 19.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...palette.ink);
  doc.text(participantLines, col1 + 30, y + 19.5);

  y += metaHeight + 7;

  // --- 01. Executive Summary ---
  drawSectionHeading("01", "AI Executive Summary");
  const summaryBody = sanitizePdfText(meeting.summary || "No executive summary recorded.");
  const summaryLines = doc.splitTextToSize(summaryBody, contentWidth);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...palette.ink);
  for (const line of summaryLines) {
    ensureSpace(5.5);
    doc.text(line, margin, y);
    y += 4.8;
  }

  if (meeting.keyPoints && meeting.keyPoints.length > 0) {
    y += 2;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...palette.muted);
    ensureSpace(6);
    doc.text("KEY DISCUSSION POINTS", margin, y);
    y += 4.5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...palette.ink);
    for (const pt of meeting.keyPoints) {
      const lines = doc.splitTextToSize(`-  ${sanitizePdfText(pt)}`, contentWidth - 4);
      ensureSpace(lines.length * 4.6 + 1.5);
      doc.text(lines, margin + 2, y);
      y += lines.length * 4.6 + 1;
    }
  }
  y += 3;

  // --- 02. Key Topics & Unresolved Questions ---
  drawSectionHeading("02", "Topics & Unresolved Questions");
  if (meeting.keyTopics.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.2);
    doc.setTextColor(...palette.ink);
    const topicsLine = doc.splitTextToSize(
      `Topics: ${meeting.keyTopics.map((t) => sanitizePdfText(t)).join("  |  ")}`,
      contentWidth
    );
    ensureSpace(topicsLine.length * 4.8 + 3);
    doc.text(topicsLine, margin, y);
    y += topicsLine.length * 4.8 + 2.5;
  }

  if (meeting.unresolvedQuestions && meeting.unresolvedQuestions.length > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...palette.amber);
    ensureSpace(6);
    doc.text("OPEN QUESTIONS / UNRESOLVED POINTS", margin, y);
    y += 4.5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...palette.ink);
    for (const q of meeting.unresolvedQuestions) {
      const lines = doc.splitTextToSize(`?  ${sanitizePdfText(q)}`, contentWidth - 4);
      ensureSpace(lines.length * 4.6 + 1.5);
      doc.text(lines, margin + 2, y);
      y += lines.length * 4.6 + 1;
    }
  } else if (meeting.keyTopics.length === 0) {
    ensureSpace(6);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.setTextColor(...palette.muted);
    doc.text("No topics or unresolved questions recorded.", margin, y);
    y += 6;
  }
  y += 2;

  // --- 03. Key Decisions ---
  drawSectionHeading("03", "Key Decisions");
  if (meeting.decisions.length === 0) {
    ensureSpace(6);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.setTextColor(...palette.muted);
    doc.text("No confirmed decisions recorded.", margin, y);
    y += 6;
  } else {
    for (let i = 0; i < meeting.decisions.length; i++) {
      const decText = sanitizePdfText(meeting.decisions[i]);
      const lines = doc.splitTextToSize(decText, contentWidth - 11);
      ensureSpace(lines.length * 4.8 + 2.5);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(...palette.indigo);
      doc.text(`${String(i + 1).padStart(2, "0")}.`, margin + 1, y);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.2);
      doc.setTextColor(...palette.ink);
      doc.text(lines, margin + 9, y);
      y += lines.length * 4.8 + 2;
    }
    y += 2;
  }

  // --- 04. Action Items & Deadlines ---
  drawSectionHeading("04", "Action Items & Deadlines");
  if (meeting.actionItems.length === 0) {
    ensureSpace(6);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.setTextColor(...palette.muted);
    doc.text("No action items identified.", margin, y);
    y += 6;
  } else {
    ensureSpace(9);
    doc.setFillColor(...palette.surface);
    doc.setDrawColor(...palette.border);
    doc.rect(margin, y, contentWidth, 7.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(...palette.muted);
    doc.text("STATUS", margin + 3, y + 5);
    doc.text("ACTION ITEM", margin + 22, y + 5);
    doc.text("OWNER", margin + contentWidth - 65, y + 5);
    doc.text("DEADLINE", margin + contentWidth - 30, y + 5);
    y += 7.5;

    for (let i = 0; i < meeting.actionItems.length; i++) {
      const item = meeting.actionItems[i];
      const dlStatus = getActionItemDeadlineStatus(item);
      const rolePrefix =
        item.role && item.role !== "Not specified" ? `[Role: ${item.role}] ` : "";
      const assignMetaParts: string[] = [];
      if (item.assignedBy) assignMetaParts.push(`By: ${item.assignedBy}`);
      if (item.assignedAt) assignMetaParts.push(`Assigned: ${formatActionDateTime(item.assignedAt)}`);
      const assignMeta = assignMetaParts.length > 0 ? ` (${assignMetaParts.join(" | ")})` : "";
      const taskLabel = `${rolePrefix}${item.task}${assignMeta}${
        item.uncertain ? " [Needs confirmation]" : ""
      }`;
      const taskLines = doc.splitTextToSize(sanitizePdfText(taskLabel), contentWidth - 92);
      const assigneeLines = doc.splitTextToSize(
        sanitizePdfText(item.assignee || "Unassigned"),
        32
      );
      const dueStr = item.deadlineAt
        ? `${formatActionDateTime(item.deadlineAt)}${
            item.deadline && item.deadline !== "Not specified" ? ` (${item.deadline})` : ""
          }`
        : item.deadline || "Not specified";
      const dueLines = doc.splitTextToSize(sanitizePdfText(dueStr), 28);
      const rowLines = Math.max(taskLines.length, assigneeLines.length, dueLines.length);
      const rowHeight = Math.max(8, rowLines * 4.4 + 4);

      ensureSpace(rowHeight);
      if (i % 2 === 1) {
        doc.setFillColor(250, 250, 252);
        doc.rect(margin, y, contentWidth, rowHeight, "F");
      }
      doc.setDrawColor(...palette.border);
      doc.rect(margin, y, contentWidth, rowHeight, "S");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      if (dlStatus === "completed" || dlStatus === "completed_after_deadline") {
        doc.setTextColor(...palette.emerald);
        doc.text("DONE", margin + 3, y + 5.2);
      } else if (dlStatus === "overdue") {
        doc.setTextColor(225, 29, 72);
        doc.text("OVERDUE", margin + 3, y + 5.2);
      } else {
        doc.setTextColor(...palette.amber);
        doc.text("OPEN", margin + 3, y + 5.2);
      }

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.8);
      doc.setTextColor(...palette.ink);
      doc.text(taskLines, margin + 22, y + 5.2);

      doc.setFontSize(8);
      doc.setTextColor(...palette.muted);
      doc.text(assigneeLines, margin + contentWidth - 65, y + 5.2);
      doc.text(dueLines, margin + contentWidth - 30, y + 5.2);

      y += rowHeight;
    }
    y += 4;
  }

  if (meeting.uncertainties && meeting.uncertainties.length > 0) {
    ensureSpace(10);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(...palette.amber);
    doc.text("UNCERTAIN / UNSPECIFIED ITEMS", margin, y);
    y += 4.5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...palette.muted);
    for (const u of meeting.uncertainties) {
      const lines = doc.splitTextToSize(`-  ${sanitizePdfText(u)}`, contentWidth - 4);
      ensureSpace(lines.length * 4.4 + 1.5);
      doc.text(lines, margin + 2, y);
      y += lines.length * 4.4 + 1;
    }
    y += 2;
  }

  // --- 05. Speaker-Wise Conversation Breakdown ---
  const spokenEntries = meeting.transcript.filter((t) => !t.isSystemNote);
  drawSectionHeading("05", "Speaker-Wise Conversation");
  if (spokenEntries.length === 0) {
    ensureSpace(6);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.setTextColor(...palette.muted);
    doc.text("No spoken speaker contributions recorded.", margin, y);
    y += 6;
  } else {
    const grouped = new Map<string, PdfTranscriptItem[]>();
    for (const entry of spokenEntries) {
      const list = grouped.get(entry.speaker) || [];
      list.push(entry);
      grouped.set(entry.speaker, list);
    }

    for (const [speaker, entries] of grouped.entries()) {
      ensureSpace(10);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(...palette.indigo);
      doc.text(`${sanitizePdfText(speaker)} (${entries.length} turns)`, margin, y);
      y += 4.5;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.6);
      doc.setTextColor(...palette.ink);
      for (const item of entries) {
        const origRaw = item.originalText || item.text || "";
        const origSafe = sanitizePdfText(origRaw);
        const engSafe = sanitizePdfText(item.englishText || "");
        const langPrefix = item.detectedLanguage ? `[${sanitizePdfText(item.detectedLanguage)}] ` : "";
        const combinedBody =
          engSafe && engSafe !== origSafe
            ? origSafe
              ? `${langPrefix}${origSafe} (EN: ${engSafe})`
              : `${langPrefix}${engSafe}`
            : `${langPrefix}${origSafe || engSafe}`;
        const line = `[${sanitizePdfText(item.timestamp)}] ${combinedBody}`;
        const wrapped = doc.splitTextToSize(line, contentWidth - 4);
        ensureSpace(wrapped.length * 4.3 + 1.5);
        doc.text(wrapped, margin + 3, y);
        y += wrapped.length * 4.3 + 1.2;
      }
      y += 2.5;
    }
  }

  // --- 06. Full Chronological Transcript ---
  drawSectionHeading("06", "Full Chronological Transcript");
  if (meeting.transcript.length === 0) {
    ensureSpace(6);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.setTextColor(...palette.muted);
    doc.text("No spoken transcript entries captured.", margin, y);
    y += 6;
  } else {
    for (let i = 0; i < meeting.transcript.length; i++) {
      const entry = meeting.transcript[i];
      const langTag = entry.detectedLanguage
        ? `  [${sanitizePdfText(entry.detectedLanguage)}]`
        : "";
      const speaker = sanitizePdfText(
        `${entry.speaker || "Speaker"}${langTag}${entry.highlighted ? "  [HIGHLIGHTED]" : ""}`
      );
      const timestamp = sanitizePdfText(entry.timestamp || "");
      const origSafe = sanitizePdfText(entry.originalText || entry.text || "");
      const engSafe = sanitizePdfText(entry.englishText || "");
      const bodyStr =
        engSafe && engSafe !== origSafe
          ? origSafe
            ? `${origSafe}\nEnglish: ${engSafe}`
            : `English: ${engSafe}`
          : origSafe || engSafe;
      const bodyLines = doc.splitTextToSize(bodyStr, contentWidth - 4);
      const blockHeight = 5.5 + bodyLines.length * 4.5 + 3.5;

      ensureSpace(blockHeight);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(...palette.indigo);
      doc.text(speaker, margin, y);

      doc.setFont("courier", "normal");
      doc.setFontSize(8);
      doc.setTextColor(...palette.muted);
      doc.text(timestamp, margin + contentWidth, y, { align: "right" });

      y += 4.6;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.1);
      doc.setTextColor(...palette.ink);
      doc.text(bodyLines, margin, y);
      y += bodyLines.length * 4.5 + 1.5;

      if (i < meeting.transcript.length - 1) {
        doc.setDrawColor(...palette.border);
        doc.setLineWidth(0.2);
        doc.line(margin, y, margin + contentWidth, y);
        y += 3.5;
      }
    }
  }

  // --- Running Header (pages 2+) & Footer (all pages) ---
  const totalPages = doc.getNumberOfPages();
  const shortTitle =
    safeTitle.length > 52 ? `${safeTitle.slice(0, 49)}...` : safeTitle;

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    if (p > 1) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(...palette.muted);
      doc.text(`Vinxa Live  |  ${shortTitle}`, margin, 11);
      doc.setDrawColor(...palette.border);
      doc.setLineWidth(0.25);
      doc.line(margin, 13.5, margin + contentWidth, 13.5);
    }

    const footerY = pageHeight - 10;
    doc.setDrawColor(...palette.border);
    doc.setLineWidth(0.25);
    doc.line(margin, footerY - 3.5, margin + contentWidth, footerY - 3.5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...palette.muted);
    doc.text("Vinxa Live · Meeting Report", margin, footerY);
    doc.text(`Page ${p} of ${totalPages}`, margin + contentWidth, footerY, {
      align: "right",
    });
  }

  return doc;
}

export function exportMeetingToPdf(meeting: PdfMeetingData): void {
  const doc = buildMeetingPdfDoc(meeting);
  const fileName = `${(meeting.title || "vinxa_meeting")
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_|_$/g, "")
    .toLowerCase()}_meeting_report.pdf`;

  doc.save(fileName);
}

export function previewPdfMeetingData(meeting: PdfMeetingData): void {
  const doc = buildMeetingPdfDoc(meeting);
  const fileName = `${(meeting.title || "vinxa_meeting")
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_|_$/g, "")
    .toLowerCase()}_meeting_report.pdf`;
  try {
    const blobUrl = String(doc.output("bloburl"));
    const link = document.createElement("a");
    link.href = blobUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } catch {
    doc.save(fileName);
  }
}