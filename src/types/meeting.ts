export type CaptureSource = "tab" | "microphone";

export interface TranscriptItem {
  id: string;
  speaker: string;
  text: string;
  timestamp: string;
  chunkSeq?: number;
  isSystemNote?: boolean;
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
}

export type ServerWsMessage =
  | {
      type: "session:started";
      sessionId: string;
      apiConfigured: boolean;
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
    }
  | {
      type: "session:sync";
      sessionId: string;
      title: string;
      source: CaptureSource;
      transcript: TranscriptItem[];
      speakers: string[];
      lastSeq: number;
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
      type: "manual:utterance";
      sessionId: string;
      utterance: TranscriptItem;
    }
  | {
      type: "session:stop";
      sessionId: string;
      autoSummarize: boolean;
    };
