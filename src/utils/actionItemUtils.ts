import type { ActionItem } from "../types/meeting";

export type ActionItemDeadlineStatus =
  | "completed_after_deadline"
  | "overdue"
  | "completed"
  | "pending";

const WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

function parseTimeOfDay(text: string): { hours: number; minutes: number } | null {
  const m = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (m) {
    let hours = Number(m[1]);
    const minutes = Number(m[2] || "0");
    const mer = m[3].toLowerCase();
    if (mer === "pm" && hours < 12) hours += 12;
    if (mer === "am" && hours === 12) hours = 0;
    if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
      return { hours, minutes };
    }
  }
  const m24 = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (m24) {
    return { hours: Number(m24[1]), minutes: Number(m24[2]) };
  }
  if (/\beod\b|end of day/i.test(text)) {
    return { hours: 18, minutes: 0 };
  }
  if (/\bmorning\b/i.test(text)) {
    return { hours: 10, minutes: 0 };
  }
  if (/\bafternoon\b/i.test(text)) {
    return { hours: 15, minutes: 0 };
  }
  if (/\bevening\b|\btonight\b/i.test(text)) {
    return { hours: 19, minutes: 0 };
  }
  return null;
}

export function resolveDeadlineIsoFromText(
  deadlineText?: string,
  referenceIso?: string
): string {
  const clean = (deadlineText || "").trim();
  if (!clean) return "";
  const lower = clean.toLowerCase();
  if (
    lower === "not specified" ||
    lower === "unspecified" ||
    lower === "none" ||
    lower === "tbd" ||
    lower === "n/a"
  ) {
    return "";
  }

  // Direct ISO or parseable absolute date string
  const directMs = Date.parse(clean);
  if (!Number.isNaN(directMs) && directMs > 0) {
    // If string had no explicit time, default to 17:00 local unless ISO time was included
    if (!/\d{1,2}:\d{2}/.test(clean) && !/T\d{2}:\d{2}/.test(clean)) {
      const d = new Date(directMs);
      d.setHours(17, 0, 0, 0);
      return d.toISOString();
    }
    return new Date(directMs).toISOString();
  }

  const refMs =
    referenceIso && !Number.isNaN(Date.parse(referenceIso))
      ? Date.parse(referenceIso)
      : Date.now();
  const base = new Date(refMs);

  // Relative durations: "in 2 hours", "in 30 minutes", "within 3 days"
  const relMatch = lower.match(
    /\b(?:in|within)\s+(\d+)\s+(minute|minutes|min|mins|hour|hours|hr|hrs|day|days|week|weeks)\b/i
  );
  if (relMatch) {
    const qty = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    if (Number.isFinite(qty) && qty > 0) {
      const d = new Date(refMs);
      if (unit.startsWith("min")) d.setMinutes(d.getMinutes() + qty);
      else if (unit.startsWith("h")) d.setHours(d.getHours() + qty);
      else if (unit.startsWith("day")) d.setDate(d.getDate() + qty);
      else if (unit.startsWith("week")) d.setDate(d.getDate() + qty * 7);
      return d.toISOString();
    }
  }

  const tod = parseTimeOfDay(clean) || { hours: 17, minutes: 0 };

  if (/\btoday\b|\btonight\b|\beod\b|end of day/i.test(lower)) {
    const d = new Date(base);
    d.setHours(tod.hours, tod.minutes, 0, 0);
    return d.toISOString();
  }

  if (/\btomorrow\b/i.test(lower)) {
    const d = new Date(base);
    d.setDate(d.getDate() + 1);
    d.setHours(tod.hours, tod.minutes, 0, 0);
    return d.toISOString();
  }

  if (/\bnext week\b/i.test(lower)) {
    const d = new Date(base);
    d.setDate(d.getDate() + 7);
    d.setHours(tod.hours, tod.minutes, 0, 0);
    return d.toISOString();
  }

  // Named weekday like "Friday", "by Monday 5pm", "next Thursday"
  for (const [dayName, targetDow] of Object.entries(WEEKDAY_INDEX)) {
    const dayRegex = new RegExp(`\\b${dayName}\\b`, "i");
    if (dayRegex.test(lower)) {
      const d = new Date(base);
      const currentDow = d.getDay();
      let delta = (targetDow - currentDow + 7) % 7;
      if (delta === 0 || /\bnext\b/i.test(lower)) {
        delta = delta === 0 ? 7 : delta;
      }
      d.setDate(d.getDate() + delta);
      d.setHours(tod.hours, tod.minutes, 0, 0);
      return d.toISOString();
    }
  }

  return "";
}

export function parseActionItemDeadlineMs(
  item: Pick<ActionItem, "deadlineAt" | "deadline" | "assignedAt">
): number | null {
  if (item.deadlineAt) {
    const ms = Date.parse(item.deadlineAt);
    if (!Number.isNaN(ms) && ms > 0) return ms;
  }
  const resolved = resolveDeadlineIsoFromText(item.deadline, item.assignedAt);
  if (resolved) {
    const ms = Date.parse(resolved);
    if (!Number.isNaN(ms) && ms > 0) return ms;
  }
  return null;
}

export function getActionItemDeadlineStatus(
  item: Pick<ActionItem, "completed" | "deadlineAt" | "deadline" | "assignedAt">,
  nowMs: number = Date.now()
): ActionItemDeadlineStatus {
  const deadlineMs = parseActionItemDeadlineMs(item);
  if (deadlineMs !== null && nowMs > deadlineMs) {
    return item.completed ? "completed_after_deadline" : "overdue";
  }
  return item.completed ? "completed" : "pending";
}

export function formatActionDateTime(isoOrDate?: string): string {
  const raw = (isoOrDate || "").trim();
  if (!raw) return "";
  const ms = Date.parse(raw);
  if (Number.isNaN(ms) || ms <= 0) return raw;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

export interface DualReminderNotice {
  id: string;
  meetingId: string;
  meetingTitle: string;
  actionId: string;
  task: string;
  role: string;
  assignee: string;
  assignedBy: string;
  deadlineLabel: string;
  reason: "assigned" | "due_soon" | "overdue";
  createdAt: string;
}

export function buildDualReminderNotice(
  item: ActionItem,
  meetingId: string,
  meetingTitle: string,
  reason: "assigned" | "due_soon" | "overdue"
): DualReminderNotice {
  const roleLabel = (item.role || "").trim() || "Assigned Role";
  const assigneeLabel = (item.assignee || "").trim() || "Unassigned";
  const assignerLabel = (item.assignedBy || "").trim() || "Meeting Host";
  const deadlineLabel = item.deadlineAt
    ? formatActionDateTime(item.deadlineAt)
    : item.deadline || "Not specified";

  return {
    id: `rem-${meetingId}-${item.id}-${reason}`,
    meetingId,
    meetingTitle,
    actionId: item.id,
    task: item.task,
    role: roleLabel,
    assignee: assigneeLabel,
    assignedBy: assignerLabel,
    deadlineLabel,
    reason,
    createdAt: new Date().toISOString(),
  };
}
