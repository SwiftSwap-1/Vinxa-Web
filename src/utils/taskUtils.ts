import type {
  ActionItem,
  MeetingRecord,
  MeetingSummaryReport,
  TaskPriority,
  TaskWorkflowStatus,
} from "../types/meeting";

const EMPTY_PLACEHOLDER_PATTERNS: RegExp[] = [
  /^none\.?$/i,
  /^n\/?a\.?$/i,
  /^null$/i,
  /^nil$/i,
  /^-\s*$/,
  /^no\s+(confirmed\s+)?decisions?\b/i,
  /^no\s+action\s+items?\b/i,
  /^no\s+(open\s+|unresolved\s+)?questions?\b/i,
  /^no\s+uncertainties?\b/i,
  /^no\s+key\s+(topics|points)\b/i,
  /^nothing\s+(was\s+)?(decided|uncertain|identified|mentioned)\.?$/i,
  /^none\s+(identified|detected|recorded|found|applicable)\.?$/i,
];

export function isMeaningfulInsightText(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length < 2) return false;
  return !EMPTY_PLACEHOLDER_PATTERNS.some((re) => re.test(trimmed));
}

export function sanitizeInsightList(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (!isMeaningfulInsightText(item)) continue;
    const clean = item.trim();
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function normalizeTaskPriority(raw: unknown, textHint = ""): TaskPriority {
  const lower = String(raw || "").trim().toLowerCase();
  if (lower === "high" || lower === "urgent" || lower === "critical") return "high";
  if (lower === "low") return "low";
  if (lower === "medium" || lower === "normal") return "medium";

  const hint = textHint.toLowerCase();
  if (/\b(urgent|asap|immediately|today|eod|blocker|critical|must|right now|zaroori|abhi|aaj)\b/i.test(hint)) {
    return "high";
  }
  return "medium";
}

export function resolveTaskStatus(item: Pick<ActionItem, "completed" | "status">): TaskWorkflowStatus {
  if (item.completed) return "done";
  if (item.status === "in_progress") return "in_progress";
  if (item.status === "done") return "done";
  return "todo";
}

export function sanitizeSummaryReport(raw: Partial<MeetingSummaryReport>): MeetingSummaryReport {
  const rawActions = Array.isArray(raw.actionItems) ? raw.actionItems : [];
  const seenTasks = new Set<string>();
  const cleanActions: MeetingSummaryReport["actionItems"] = [];

  for (const item of rawActions) {
    const task = String(item?.task || "").trim();
    if (!isMeaningfulInsightText(task)) continue;
    const dedupeKey = task.toLowerCase();
    if (seenTasks.has(dedupeKey)) continue;
    seenTasks.add(dedupeKey);

    const assignee = String(item?.assignee || "").trim() || "Unassigned (not specified)";
    const deadline = String(item?.deadline || "").trim() || "Not specified";
    const assignedBy = String(item?.assignedBy || "").trim() || undefined;
    const sourceQuote = String(item?.sourceQuote || "").trim().slice(0, 220) || undefined;
    const timestamp = String(item?.timestamp || "").trim().slice(0, 32) || undefined;
    const uncertain =
      Boolean(item?.uncertain) ||
      /unassigned|not specified|uncertain/i.test(assignee) ||
      /not specified|uncertain/i.test(deadline);

    cleanActions.push({
      task,
      assignee,
      deadline,
      uncertain,
      priority: normalizeTaskPriority(item?.priority, `${task} ${deadline} ${sourceQuote || ""}`),
      ...(assignedBy ? { assignedBy } : {}),
      ...(sourceQuote ? { sourceQuote } : {}),
      ...(timestamp ? { timestamp } : {}),
    });
  }

  return {
    summary: String(raw.summary || "").trim() || "Summary unavailable.",
    keyTopics: sanitizeInsightList(raw.keyTopics),
    keyPoints: sanitizeInsightList(raw.keyPoints),
    decisions: sanitizeInsightList(raw.decisions),
    unresolvedQuestions: sanitizeInsightList(raw.unresolvedQuestions),
    actionItems: cleanActions,
    uncertainties: sanitizeInsightList(raw.uncertainties),
    sentiment: String(raw.sentiment || "Productive").trim() || "Productive",
  };
}

export interface WorkspaceTaskItem extends ActionItem {
  meetingId: string;
  meetingTitle: string;
  meetingDate: string;
  effectiveStatus: TaskWorkflowStatus;
  effectivePriority: TaskPriority;
}

export function flattenWorkspaceTasks(meetings: MeetingRecord[]): WorkspaceTaskItem[] {
  const tasks: WorkspaceTaskItem[] = [];
  for (const m of meetings) {
    const list = Array.isArray(m.actionItems) ? m.actionItems : [];
    for (const act of list) {
      if (!act?.task || !act.task.trim()) continue;
      tasks.push({
        ...act,
        meetingId: m.id,
        meetingTitle: m.title || "Untitled Meeting",
        meetingDate: m.date || "",
        effectiveStatus: resolveTaskStatus(act),
        effectivePriority: normalizeTaskPriority(
          act.priority,
          `${act.task} ${act.deadline || ""} ${act.sourceQuote || ""}`
        ),
      });
    }
  }
  return tasks;
}

export function getReviewSectionVisibility(meeting: Pick<
  MeetingRecord,
  "decisions" | "actionItems" | "unresolvedQuestions" | "uncertainties" | "keyPoints" | "keyTopics"
>) {
  const decisions = sanitizeInsightList(meeting.decisions);
  const unresolvedQuestions = sanitizeInsightList(meeting.unresolvedQuestions);
  const uncertainties = sanitizeInsightList(meeting.uncertainties);
  const keyPoints = sanitizeInsightList(meeting.keyPoints);
  const keyTopics = sanitizeInsightList(meeting.keyTopics);
  const actionItems = (Array.isArray(meeting.actionItems) ? meeting.actionItems : []).filter(
    (a) => isMeaningfulInsightText(a?.task)
  );

  return {
    decisions,
    actionItems,
    unresolvedQuestions,
    uncertainties,
    keyPoints,
    keyTopics,
    showDecisions: decisions.length > 0,
    showActionItems: actionItems.length > 0,
    showUnresolvedQuestions: unresolvedQuestions.length > 0,
    showUncertainties: uncertainties.length > 0,
    showKeyPoints: keyPoints.length > 0,
    showKeyTopics: keyTopics.length > 0,
  };
}
