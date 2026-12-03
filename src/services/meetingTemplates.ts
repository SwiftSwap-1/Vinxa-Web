import type { MeetingTemplate } from "../types/meeting";

export const DEFAULT_MEETING_TEMPLATES: MeetingTemplate[] = [
  {
    id: "daily-standup",
    name: "Daily Standup",
    description: "15-minute sync on yesterday's accomplishments, today's focus, and blockers.",
    defaultCaptureSource: "tab",
    suggestedTitlePrefix: "Daily Standup",
    agendaItems: ["Yesterday's progress", "Today's priorities", "Blockers & risks"],
  },
  {
    id: "client-discovery",
    name: "Client Discovery",
    description: "Needs analysis, core requirements, timeline, and budget discussions.",
    defaultCaptureSource: "tab",
    suggestedTitlePrefix: "Client Discovery — ",
    agendaItems: ["Client background", "Core pain points", "Solution requirements", "Timeline & budget", "Next steps"],
  },
  {
    id: "product-retro",
    name: "Product Retro",
    description: "What went well, what didn't go well, and actionable improvements.",
    defaultCaptureSource: "tab",
    suggestedTitlePrefix: "Sprint Retrospective",
    agendaItems: ["What went well", "What went wrong / pain points", "Key takeaways & action items"],
  },
  {
    id: "sprint-planning",
    name: "Sprint Planning",
    description: "Backlog grooming, task estimation, and sprint goal commitment.",
    defaultCaptureSource: "tab",
    suggestedTitlePrefix: "Sprint Planning",
    agendaItems: ["Sprint goal", "Backlog item review & estimation", "Capacity planning", "Commitment"],
  },
  {
    id: "strategy-sync",
    name: "Strategy Sync",
    description: "High-level roadmap, strategic goals, and cross-functional planning.",
    defaultCaptureSource: "tab",
    suggestedTitlePrefix: "Strategy Sync",
    agendaItems: ["Quarterly objectives", "Key results review", "Resource allocation", "Decisions & owners"],
  },
];

const TEMPLATES_STORAGE_KEY = "vinxa_meeting_templates_v1";

export function getStoredMeetingTemplates(): MeetingTemplate[] {
  try {
    const raw = localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return DEFAULT_MEETING_TEMPLATES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch {
    // fallback
  }
  return DEFAULT_MEETING_TEMPLATES;
}

export function saveMeetingTemplate(template: MeetingTemplate): MeetingTemplate[] {
  const current = getStoredMeetingTemplates();
  const existingIndex = current.findIndex((t) => t.id === template.id);
  let updated: MeetingTemplate[];
  if (existingIndex >= 0) {
    updated = [...current];
    updated[existingIndex] = template;
  } else {
    updated = [template, ...current];
  }
  try {
    localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(updated));
  } catch {}
  return updated;
}

export function deleteMeetingTemplate(templateId: string): MeetingTemplate[] {
  const current = getStoredMeetingTemplates();
  const updated = current.filter((t) => t.id !== templateId);
  try {
    localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(updated));
  } catch {}
  return updated;
}
