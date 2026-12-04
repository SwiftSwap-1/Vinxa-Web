import type { LiveIntelligence, MeetingRecord } from "../types/meeting";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function replaceSpeakerLabelInText(
  text: string,
  oldName: string,
  newName: string
): string {
  if (!text || !oldName || !newName || oldName === newName) return text;
  const escaped = escapeRegExp(oldName.trim());
  if (!escaped) return text;
  const pattern = new RegExp(
    `(^|[^A-Za-z0-9_])(@?)${escaped}(?=$|[^A-Za-z0-9_])`,
    "g"
  );
  return text.replace(pattern, (_match, prefix: string, atSign: string) => {
    return `${prefix}${atSign}${newName}`;
  });
}

export function deriveParticipantsFromTranscript(
  transcript: MeetingRecord["transcript"],
  existingParticipants: string[] = []
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    const clean = name.trim();
    if (!clean || clean === "System" || seen.has(clean)) return;
    seen.add(clean);
    ordered.push(clean);
  };

  for (const item of transcript) {
    if (!item.isSystemNote) {
      add(item.speaker);
    }
  }
  for (const p of existingParticipants) {
    add(p);
  }
  return ordered;
}

export function applySpeakerRenameToMeeting(
  meeting: MeetingRecord,
  oldName: string,
  newName: string,
  scope: "all" | "single",
  itemId?: string
): MeetingRecord {
  const cleanOld = oldName.trim();
  const cleanNew = newName.trim();
  if (!cleanOld || !cleanNew || cleanOld === cleanNew) {
    return meeting;
  }

  const updatedTranscript = meeting.transcript.map((item) => {
    const matches =
      scope === "all" ? item.speaker === cleanOld : item.id === itemId;
    if (!matches) return item;
    return {
      ...item,
      speaker: cleanNew,
      uncertainSpeaker:
        cleanNew.toLowerCase().includes("uncertain") ? item.uncertainSpeaker : false,
    };
  });

  if (scope === "single") {
    const updatedParticipants = deriveParticipantsFromTranscript(
      updatedTranscript,
      meeting.participants
    );
    return {
      ...meeting,
      transcript: updatedTranscript,
      participants: updatedParticipants,
    };
  }

  const mappedParticipants = Array.from(
    new Set(
      meeting.participants.map((p) => (p === cleanOld ? cleanNew : p)).filter(Boolean)
    )
  );
  const updatedParticipants = deriveParticipantsFromTranscript(
    updatedTranscript,
    mappedParticipants
  );

  const updatedActionItems = meeting.actionItems.map((item) => ({
    ...item,
    task: replaceSpeakerLabelInText(item.task, cleanOld, cleanNew),
    assignee:
      item.assignee === cleanOld
        ? cleanNew
        : replaceSpeakerLabelInText(item.assignee, cleanOld, cleanNew),
    assignedBy: item.assignedBy
      ? item.assignedBy === cleanOld
        ? cleanNew
        : replaceSpeakerLabelInText(item.assignedBy, cleanOld, cleanNew)
      : item.assignedBy,
  }));

  const updatedMappings: Record<string, string> = {
    ...(meeting.speakerMappings || {}),
  };
  for (const [originalKey, mappedVal] of Object.entries(updatedMappings)) {
    if (mappedVal === cleanOld) {
      updatedMappings[originalKey] = cleanNew;
    }
  }
  updatedMappings[cleanOld] = cleanNew;

  return {
    ...meeting,
    participants: updatedParticipants,
    transcript: updatedTranscript,
    speakerMappings: updatedMappings,
    summary: replaceSpeakerLabelInText(meeting.summary, cleanOld, cleanNew),
    decisions: (meeting.decisions || []).map((d) =>
      replaceSpeakerLabelInText(d, cleanOld, cleanNew)
    ),
    keyPoints: (meeting.keyPoints || []).map((p) =>
      replaceSpeakerLabelInText(p, cleanOld, cleanNew)
    ),
    unresolvedQuestions: (meeting.unresolvedQuestions || []).map((q) =>
      replaceSpeakerLabelInText(q, cleanOld, cleanNew)
    ),
    uncertainties: (meeting.uncertainties || []).map((u) =>
      replaceSpeakerLabelInText(u, cleanOld, cleanNew)
    ),
    actionItems: updatedActionItems,
  };
}

export function applyBulkSpeakerMappingsToMeeting(
  meeting: MeetingRecord,
  mappings: Record<string, string>
): MeetingRecord {
  let next = meeting;
  for (const [oldName, newName] of Object.entries(mappings)) {
    const cleanNew = newName.trim();
    if (cleanNew && cleanNew !== oldName) {
      next = applySpeakerRenameToMeeting(next, oldName, cleanNew, "all");
    }
  }
  return next;
}

export function applySpeakerRenameToLiveIntelligence(
  intel: LiveIntelligence,
  oldName: string,
  newName: string
): LiveIntelligence {
  const cleanOld = oldName.trim();
  const cleanNew = newName.trim();
  if (!cleanOld || !cleanNew || cleanOld === cleanNew) return intel;

  return {
    ...intel,
    keyPoints: intel.keyPoints.map((p) =>
      replaceSpeakerLabelInText(p, cleanOld, cleanNew)
    ),
    decisions: intel.decisions.map((d) =>
      replaceSpeakerLabelInText(d, cleanOld, cleanNew)
    ),
    unresolvedQuestions: intel.unresolvedQuestions.map((q) =>
      replaceSpeakerLabelInText(q, cleanOld, cleanNew)
    ),
    emergingActionItems: intel.emergingActionItems.map((act) => ({
      ...act,
      task: replaceSpeakerLabelInText(act.task, cleanOld, cleanNew),
      assignee:
        act.assignee === cleanOld
          ? cleanNew
          : replaceSpeakerLabelInText(act.assignee, cleanOld, cleanNew),
      assignedBy: act.assignedBy
        ? act.assignedBy === cleanOld
          ? cleanNew
          : replaceSpeakerLabelInText(act.assignedBy, cleanOld, cleanNew)
        : act.assignedBy,
    })),
  };
}
