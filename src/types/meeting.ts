export type CaptureSource = "tab" | "microphone";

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

export interface TranscriptItem {
  id: string;
  speaker: string;
  text: string;
  timestamp: string;
  chunkSeq?: number;
  isSystemNote?: boolean;
  isFinal?: boolean;
  highlighted?: boolean;
}

export interface InterimTranscriptState {
  seq: number;
  speaker: string;
  text: string;
  timestamp: string;
}

export interface ActionItem {
  id: string;
  task: string;
  assignee: string;
  deadline: string;
  completed: boolean;
  uncertain?: boolean;
}

export interface EmergingActionItem {
  task: string;
  assignee: string;
  deadline: string;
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
    deadline: string;
    uncertain: boolean;
  }>;
  uncertainties: string[];
  sentiment: string;
}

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
  status?: "completed" | "partial";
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
      timestamp: string;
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
      type: "intelligence:update";
      intelligence: LiveIntelligence;
    }
  | {
      type: "session:finalized";
      sessionId: string;
      transcript: TranscriptItem[];
      speakers: string[];
      report: MeetingSummaryReport;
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
    }
  | {
      type: "audio:chunk";
      sessionId: string;
      seq: number;
      timestamp: string;
      mimeType: string;
      audioBase64: string;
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
