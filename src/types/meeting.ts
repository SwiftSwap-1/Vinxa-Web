export type CaptureSource = "tab" | "microphone";

export type PermissionStatus =
  | "unknown"
  | "prompt"
  | "granted"
  | "denied"
  | "unavailable"
  | "revoked"
  | "unsupported";

export type SourceTrackState =
  | "off"
  | "requesting"
  | "active"
  | "muted"
  | "paused"
  | "denied"
  | "unavailable"
  | "revoked"
  | "disconnected";

export interface SourceChannelStatus {
  requested: boolean;
  active: boolean;
  state: SourceTrackState;
  label: string;
  deviceId?: string;
  permission: PermissionStatus;
  rmsLevel: number;
  soundDetected: boolean;
}

export interface CaptureSourcesSnapshot {
  mode: CaptureSource;
  tab: SourceChannelStatus;
  microphone: SourceChannelStatus;
  combinedActive: boolean;
}

export type RecordingLifecycleState =
  | "idle"
  | "requesting_permission"
  | "connecting"
  | "recording"
  | "paused"
  | "reconnecting"
  | "stopping"
  | "processing"
  | "completed"
  | "error";

export interface AcousticFeatures {
  rmsAvg: number;
  rmsPeak: number;
  estimatedPitchHz?: number;
  spectralCentroidHz?: number;
  durationMs: number;
  channelSource?: "mic" | "tab" | "mixed";
  micRmsAvg?: number;
  tabRmsAvg?: number;
}

export type SpeakerIdentificationSource =
  | "mic"
  | "tab_visual"
  | "self_intro"
  | "voice_match"
  | "manual"
  | "detected";

export interface DetectedParticipant {
  name: string;
  speakerId?: string;
  source: SpeakerIdentificationSource;
  isLocalUser?: boolean;
  isActiveSpeaker?: boolean;
  estimatedPitchHz?: number;
  spectralCentroidHz?: number;
  lastSpokeAt?: number;
}

export interface TabVisualParticipantSnapshot {
  platform: "Google Meet" | "Zoom" | "Microsoft Teams" | "Other";
  participantCount: number;
  participants: string[];
  activeSpeaker?: string;
  selfName?: string;
  capturedAt: number;
}

export interface TranscriptItem {
  id: string;
  speaker: string;
  speakerId?: string;
  identificationSource?: SpeakerIdentificationSource;
  channelSource?: "mic" | "tab" | "mixed";
  text: string;
  originalText?: string;
  englishText?: string;
  detectedLanguage?: string;
  timestamp: string;
  chunkSeq?: number;
  isSystemNote?: boolean;
  isFinal?: boolean;
  highlighted?: boolean;
  uncertainSpeaker?: boolean;
  speakerConfidence?: "high" | "medium" | "low";
}

export interface InterimTranscriptState {
  seq: number;
  speaker: string;
  text: string;
  originalText?: string;
  englishText?: string;
  detectedLanguage?: string;
  timestamp: string;
  uncertainSpeaker?: boolean;
}

export type TaskPriority = "high" | "medium" | "low";

export type TaskWorkflowStatus = "todo" | "in_progress" | "done";

export interface ActionItem {
  id: string;
  task: string;
  assignee: string;
  role?: string;
  assignedAt?: string;
  deadline: string;
  deadlineAt?: string;
  assignedBy?: string;
  completed: boolean;
  completedAt?: string;
  reminderSent?: boolean;
  reminderSentToAssignee?: boolean;
  reminderSentToAssigner?: boolean;
  reminderSentAt?: string;
  uncertain?: boolean;
  priority?: TaskPriority;
  status?: TaskWorkflowStatus;
  sourceQuote?: string;
  timestamp?: string;
}

export interface EmergingActionItem {
  task: string;
  assignee: string;
  role?: string;
  assignedBy?: string;
  deadline: string;
  deadlineAt?: string;
  uncertain: boolean;
}

export interface LiveIntelligence {
  keyPoints: string[];
  topics: string[];
  decisions: string[];
  unresolvedQuestions: string[];
  emergingActionItems: EmergingActionItem[];
  updatedAt: string;
}

export interface MeetingSummaryReport {
  summary: string;
  keyTopics: string[];
  keyPoints: string[];
  decisions: string[];
  unresolvedQuestions: string[];
  actionItems: Array<{
    task: string;
    assignee: string;
    role?: string;
    assignedBy?: string;
    assignedAt?: string;
    deadline: string;
    deadlineAt?: string;
    uncertain: boolean;
    priority?: TaskPriority;
    sourceQuote?: string;
    timestamp?: string;
  }>;
  uncertainties: string[];
  sentiment: string;
}

export type MeetingProcessingStatus = "processing" | "completed" | "partial" | "failed";

export interface MeetingRecord {
  id: string;
  title: string;
  date: string;
  duration: string;
  participants: string[];
  transcript: TranscriptItem[];
  summary: string;
  keyTopics: string[];
  decisions: string[];
  actionItems: ActionItem[];
  sentiment: string;
  captureSource?: CaptureSource;
  keyPoints?: string[];
  unresolvedQuestions?: string[];
  uncertainties?: string[];
  status?: MeetingProcessingStatus;
  processingError?: string;
  speakerMappings?: Record<string, string>;
  shareEnabled?: boolean;
  shareToken?: string;
  sharedAt?: string;
  recordingPath?: string;
  recordingMimeType?: string;
  recordingSizeBytes?: number;
  transcriptInSubcollection?: boolean;
  transcriptSegmentCount?: number;
  searchKeywords?: string[];
  createdAtMs?: number;
}

export interface SearchSnippetMatch {
  field: "title" | "summary" | "transcript" | "decision" | "action_item" | "topic";
  speaker?: string;
  timestamp?: string;
  excerpt: string;
}

export interface SearchResultItem {
  meeting: MeetingRecord;
  matchCount: number;
  matches: SearchSnippetMatch[];
}

export type ServerWsMessage =
  | {
      type: "session:started";
      sessionId: string;
      apiConfigured: boolean;
    }
  | {
      type: "session:pong";
      ts: number;
    }
  | {
      type: "session:synced";
      sessionId: string;
      lastSeq: number;
      transcript: TranscriptItem[];
      speakers: string[];
      intelligence: LiveIntelligence;
    }
  | {
      type: "processing:state";
      inFlightChunks: number;
      lastSeq: number;
    }
  | {
      type: "transcript:interim";
      seq: number;
      speaker: string;
      text: string;
      originalText?: string;
      englishText?: string;
      detectedLanguage?: string;
      timestamp: string;
      uncertainSpeaker?: boolean;
    }
  | {
      type: "transcript:append";
      seq: number;
      utterances: TranscriptItem[];
      speakers: string[];
    }
  | {
      type: "speakers:updated";
      speakers: string[];
      transcript: TranscriptItem[];
    }
  | {
      type: "participants:roster";
      roster: DetectedParticipant[];
      participantCount?: number;
      platform?: string;
      activeVisualSpeaker?: string;
      speakers?: string[];
      transcript?: TranscriptItem[];
    }
  | {
      type: "intelligence:update";
      intelligence: LiveIntelligence;
    }
  | {
      type: "session:finalized";
      sessionId: string;
      transcript: TranscriptItem[];
      speakers: string[];
      report: MeetingSummaryReport;
      reportError?: string;
    }
  | {
      type: "error";
      code: string;
      message: string;
      recoverable: boolean;
    };

export type ClientWsMessage =
  | {
      type: "session:start";
      sessionId: string;
      title: string;
      source: CaptureSource;
      authToken?: string;
      speakerAliases?: Record<string, string>;
      localSpeakerName?: string;
      participantRoster?: string[];
    }
  | {
      type: "session:ping";
      sessionId: string;
      ts: number;
    }
  | {
      type: "session:sync";
      sessionId: string;
      title: string;
      source: CaptureSource;
      transcript: TranscriptItem[];
      speakers: string[];
      lastSeq: number;
      authToken?: string;
      speakerAliases?: Record<string, string>;
      localSpeakerName?: string;
      participantRoster?: string[];
    }
  | {
      type: "session:visual_context";
      sessionId: string;
      platform?: string;
      participantCount?: number;
      participants?: string[];
      activeSpeaker?: string;
      selfName?: string;
      localSpeakerName?: string;
    }
  | {
      type: "audio:chunk";
      sessionId: string;
      seq: number;
      timestamp: string;
      mimeType: string;
      audioBase64: string;
      acousticFeatures?: AcousticFeatures;
    }
  | {
      type: "session:title";
      sessionId: string;
      title: string;
    }
  | {
      type: "speaker:rename";
      sessionId: string;
      oldName: string;
      newName: string;
      scope: "all" | "single";
      itemId?: string;
    }
  | {
      type: "utterance:highlight";
      sessionId: string;
      itemId: string;
      highlighted: boolean;
    }
  | {
      type: "manual:utterance";
      sessionId: string;
      utterance: TranscriptItem;
    }
  | {
      type: "session:stop";
      sessionId: string;
      autoSummarize: boolean;
    };

export interface MeetingTemplate {
  id: string;
  name: string;
  description: string;
  defaultCaptureSource: CaptureSource;
  suggestedTitlePrefix: string;
  agendaItems: string[];
}
