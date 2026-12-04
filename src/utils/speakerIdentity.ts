import type {
  AcousticFeatures,
  DetectedParticipant,
  SpeakerIdentificationSource,
  TabVisualParticipantSnapshot,
} from "../types/meeting";

const UI_CHROME_LABELS = new Set([
  "you",
  "me",
  "host",
  "co-host",
  "cohost",
  "presenting",
  "presentation",
  "your presentation",
  "screen",
  "shared screen",
  "mute",
  "unmute",
  "leave",
  "leave call",
  "end call",
  "join",
  "join now",
  "participants",
  "people",
  "everyone",
  "chat",
  "more",
  "more options",
  "settings",
  "captions",
  "turn on captions",
  "turn off captions",
  "raise hand",
  "reactions",
  "activities",
  "google meet",
  "meet",
  "zoom",
  "zoom meeting",
  "microsoft teams",
  "teams",
  "unknown",
  "unknown speaker",
  "uncertain speaker",
  "system",
  "anonymous",
  "guest",
  "other",
  "others",
]);

const NON_NAME_SELF_INTRO_WORDS = new Set([
  "fine",
  "good",
  "great",
  "well",
  "okay",
  "ok",
  "alright",
  "ready",
  "here",
  "there",
  "back",
  "sorry",
  "late",
  "early",
  "sure",
  "not",
  "no",
  "yes",
  "just",
  "really",
  "very",
  "so",
  "actually",
  "basically",
  "currently",
  "already",
  "still",
  "also",
  "only",
  "going",
  "working",
  "trying",
  "looking",
  "talking",
  "speaking",
  "listening",
  "calling",
  "sharing",
  "waiting",
  "done",
  "finished",
  "busy",
  "free",
  "happy",
  "glad",
  "tired",
  "confused",
  "able",
  "unable",
  "interested",
  "concerned",
  "afraid",
  "correct",
  "wrong",
  "right",
  "new",
  "old",
  "a",
  "an",
  "the",
  "in",
  "on",
  "at",
  "from",
  "with",
  "for",
  "to",
  "of",
  "by",
  "mute",
  "muted",
  "unmuted",
  "theek",
  "thik",
  "acha",
  "accha",
  "bol",
  "aa",
  "ja",
  "kar",
  "testing",
  "checking",
  "recording",
  "presenting",
  "joining",
  "leaving",
]);

export function isGenericSpeakerLabel(label?: string): boolean {
  const clean = String(label || "").trim().toLowerCase();
  if (!clean) return true;
  if (clean === "unknown" || clean === "unknown speaker") return true;
  if (clean === "uncertain" || clean === "uncertain speaker") return true;
  if (clean === "speaker" || clean === "speaker ?") return true;
  if (/^speaker[\s_-]*\d+$/i.test(clean)) return true;
  if (/^participant[\s_-]*\d+$/i.test(clean)) return true;
  if (/^user[\s_-]*\d+$/i.test(clean)) return true;
  return false;
}

export function sanitizeDetectedParticipantName(raw: string): string {
  let clean = String(raw || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s*\((?:you|me|host|co-host|cohost|presenting|muted|unmuted|guest|external)\)\s*/gi, " ")
    .replace(/^[@"'`\[\(\{]+|["'`\]\)\}.,:;!?]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (!clean || clean.length < 2 || clean.length > 42) return "";
  if (/^\d+$/.test(clean)) return "";
  if (/^\+\d+\s*(?:more|others)?$/i.test(clean)) return "";
  // Reject meeting codes like abc-defg-hij
  if (/^[a-z]{3,4}-[a-z]{3,4}-[a-z]{3,4}$/i.test(clean)) return "";

  const lower = clean.toLowerCase();
  if (UI_CHROME_LABELS.has(lower)) return "";
  if (isGenericSpeakerLabel(clean)) return "";

  return clean;
}

export function matchRosterParticipantName(
  candidate: string,
  roster: string[] = []
): string | null {
  const clean = sanitizeDetectedParticipantName(candidate);
  if (!clean) return null;
  const cleanLower = clean.toLowerCase();

  for (const r of roster) {
    const cleanRoster = sanitizeDetectedParticipantName(r);
    if (!cleanRoster) continue;
    if (cleanRoster.toLowerCase() === cleanLower) {
      return cleanRoster;
    }
  }

  for (const r of roster) {
    const cleanRoster = sanitizeDetectedParticipantName(r);
    if (!cleanRoster) continue;
    const parts = cleanRoster.toLowerCase().split(/\s+/);
    if (parts[0] === cleanLower || (cleanLower.length >= 3 && parts.includes(cleanLower))) {
      return cleanRoster;
    }
  }

  return null;
}

function validateExtractedPersonName(rawCandidate: string, knownRoster: string[] = []): string | null {
  const trimmed = rawCandidate
    .replace(/\b(?:here|speaking|this side|talking|bol raha|bol rahi|hai|hoon|hu)\b.*$/i, "")
    .trim();
  const clean = sanitizeDetectedParticipantName(trimmed);
  if (!clean) return null;

  const rosterMatch = matchRosterParticipantName(clean, knownRoster);
  if (rosterMatch) return rosterMatch;

  const words = clean.split(/\s+/);
  if (words.length === 0 || words.length > 3) return null;

  for (const w of words) {
    const lower = w.toLowerCase();
    if (NON_NAME_SELF_INTRO_WORDS.has(lower)) return null;
    if (!/^[A-Z][A-Za-z'.-]{1,20}$/.test(w)) {
      return null;
    }
  }

  return clean;
}

/**
 * Extracts a speaker's self-introduced name from spoken text (English + Hinglish/Hindi).
 * Uses strict stoplist + capitalization checks so phrases like "I'm fine" or "I am ready"
 * never falsely trigger a rename.
 */
export function extractSelfIntroducedSpeakerName(
  text: string,
  knownRoster: string[] = []
): string | null {
  const cleanText = String(text || "").trim();
  if (!cleanText || cleanText.length < 4) return null;

  const patterns: RegExp[] = [
    /\bmy name is\s+([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+){0,2})/i,
    /\bmera naam\s+([A-Za-z'.-]+(?:\s+[A-Za-z'.-]+){0,1})\s+(?:hai|h)\b/i,
    /\b(?:[Hh]i|[Hh]ello|[Hh]ey)(?:\s+(?:everyone|all|team|guys|folks))?[\s,]+(?:[Ii]['’]?m|[Ii]\s+am|[Tt]his\s+is)\s+([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+){0,2})(?=$|[\s,.!?])/,
    /(?:^|[.!?,]\s+)(?:[Ii]['’]?m|[Ii]\s+am)\s+([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+){0,1})(?=$|[\s,.!?])/,
    /(?:^|[.!?,]\s+)[Tt]his\s+is\s+([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+){0,1})(?:\s+(?:here|speaking))?(?=$|[\s,.!?])/,
    /(?:^|[.!?,]\s+)(?:main|mai|me)\s+([A-Za-z'.-]+)\s+bol\s+(?:raha|rahi)\s+(?:hoon|hu|hun)\b/i,
    /(?:^|[,.!?]\s*)([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+){0,1})\s+(?:speaking|this side)\b/,
  ];

  for (const regex of patterns) {
    const match = cleanText.match(regex);
    if (match && match[1]) {
      const candidate =
        regex.flags.includes("i") && !/^[A-Z]/.test(match[1])
          ? match[1].charAt(0).toUpperCase() + match[1].slice(1)
          : match[1];
      const validated = validateExtractedPersonName(candidate, knownRoster);
      if (validated) return validated;
    }
  }

  return null;
}

export interface VoiceProfileEntry {
  speaker: string;
  pitchSamples: number[];
  centroidSamples: number[];
  channelSource?: "mic" | "tab" | "mixed";
  turnCount: number;
  source: SpeakerIdentificationSource;
  lastSpokeAt: number;
}

function mean(nums: number[]): number | undefined {
  if (nums.length === 0) return undefined;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export interface ResolveUtteranceInput {
  speaker: string;
  speakerId?: string;
  text: string;
  originalText?: string;
  englishText?: string;
  detectedLanguage?: string;
  uncertainSpeaker?: boolean;
  speakerConfidence?: "high" | "medium" | "low";
}

export interface ResolvedUtteranceOutput extends ResolveUtteranceInput {
  speaker: string;
  speakerId: string;
  identificationSource: SpeakerIdentificationSource;
  channelSource?: "mic" | "tab" | "mixed";
  uncertainSpeaker: boolean;
  speakerConfidence: "high" | "medium" | "low";
}

export class SpeakerIdentityTracker {
  private localSpeakerName = "";
  private aliases: Record<string, string> = {};
  private roster = new Map<string, DetectedParticipant>();
  private voiceProfiles = new Map<string, VoiceProfileEntry>();
  private platform = "";
  private participantCount = 0;
  private activeVisualSpeaker = "";
  private activeVisualSpeakerAt = 0;

  constructor(
    options?:
      | string
      | {
          localSpeakerName?: string;
          initialAliases?: Record<string, string>;
          initialSpeakers?: string[];
        }
  ) {
    if (typeof options === "string") {
      if (options) this.setLocalSpeakerName(options);
      return;
    }
    if (options?.initialAliases) {
      this.aliases = { ...options.initialAliases };
    }
    if (options?.localSpeakerName) {
      this.setLocalSpeakerName(options.localSpeakerName);
    }
    if (options?.initialSpeakers) {
      for (const s of options.initialSpeakers) {
        this.ensureRosterEntry(s, "detected");
      }
    }
  }

  setLocalSpeakerName(name?: string) {
    const clean = sanitizeDetectedParticipantName(name || "");
    if (!clean) return;
    this.localSpeakerName = clean;
    this.ensureRosterEntry(clean, "mic", { isLocalUser: true });
  }

  getLocalSpeakerName(): string {
    return this.localSpeakerName;
  }

  getAliases(): Record<string, string> {
    return { ...this.aliases };
  }

  mergeAliases(incoming?: Record<string, string>) {
    if (!incoming) return;
    for (const [k, v] of Object.entries(incoming)) {
      const cleanK = k.trim();
      const cleanV = v.trim();
      if (!cleanK || !cleanV || cleanK === "Uncertain Speaker") continue;
      this.aliases[cleanK] = cleanV;
      if (!isGenericSpeakerLabel(cleanV)) {
        this.ensureRosterEntry(cleanV, "manual");
      }
    }
  }

  getPlatform(): string {
    return this.platform;
  }

  getParticipantCount(): number {
    const namedCount = this.getRosterNames().length;
    return Math.max(this.participantCount, namedCount);
  }

  getActiveVisualSpeaker(maxAgeMs = 15000): string {
    if (!this.activeVisualSpeaker) return "";
    if (Date.now() - this.activeVisualSpeakerAt > maxAgeMs) return "";
    return this.activeVisualSpeaker;
  }

  getRoster(): DetectedParticipant[] {
    return Array.from(this.roster.values());
  }

  getRosterNames(): string[] {
    return Array.from(this.roster.values()).map((r) => r.name);
  }

  private findRosterKeyCaseInsensitive(name: string): string | null {
    const lower = name.trim().toLowerCase();
    for (const key of this.roster.keys()) {
      if (key.toLowerCase() === lower) return key;
    }
    return null;
  }

  ensureRosterEntry(
    rawName: string,
    source: SpeakerIdentificationSource,
    extras?: Partial<DetectedParticipant>
  ): DetectedParticipant | null {
    const clean = sanitizeDetectedParticipantName(rawName);
    if (!clean) return null;
    const existingKey = this.findRosterKeyCaseInsensitive(clean);
    const key = existingKey || clean;
    const existing = this.roster.get(key);
    const merged: DetectedParticipant = {
      name: existing?.name || clean,
      speakerId: extras?.speakerId || existing?.speakerId,
      source:
        existing && existing.source === "manual"
          ? "manual"
          : source === "mic" || source === "tab_visual" || source === "self_intro"
          ? source
          : existing?.source || source,
      isLocalUser: Boolean(
        extras?.isLocalUser ??
          existing?.isLocalUser ??
          (this.localSpeakerName &&
            key.toLowerCase() === this.localSpeakerName.toLowerCase())
      ),
      isActiveSpeaker: extras?.isActiveSpeaker ?? existing?.isActiveSpeaker,
      estimatedPitchHz: extras?.estimatedPitchHz ?? existing?.estimatedPitchHz,
      spectralCentroidHz: extras?.spectralCentroidHz ?? existing?.spectralCentroidHz,
      lastSpokeAt: extras?.lastSpokeAt ?? existing?.lastSpokeAt,
    };
    this.roster.set(key, merged);
    return merged;
  }

  applyVisualSnapshot(snapshot: Partial<TabVisualParticipantSnapshot>): {
    roster: DetectedParticipant[];
    participantCount: number;
    platform: string;
    activeSpeaker: string;
  } {
    if (snapshot.platform && snapshot.platform !== "Other") {
      this.platform = snapshot.platform;
    } else if (snapshot.platform && !this.platform) {
      this.platform = snapshot.platform;
    }

    const cleanedParticipants: string[] = [];
    for (const p of snapshot.participants || []) {
      const clean = sanitizeDetectedParticipantName(p);
      if (clean && !cleanedParticipants.some((x) => x.toLowerCase() === clean.toLowerCase())) {
        cleanedParticipants.push(clean);
        this.ensureRosterEntry(clean, "tab_visual");
      }
    }

    if (snapshot.selfName) {
      const cleanSelf = sanitizeDetectedParticipantName(snapshot.selfName);
      if (cleanSelf) {
        this.ensureRosterEntry(cleanSelf, "mic", { isLocalUser: true });
        if (!this.localSpeakerName) {
          this.localSpeakerName = cleanSelf;
        }
      }
    }

    const cleanActive = sanitizeDetectedParticipantName(snapshot.activeSpeaker || "");
    if (cleanActive) {
      const matched = matchRosterParticipantName(cleanActive, this.getRosterNames()) || cleanActive;
      this.activeVisualSpeaker = matched;
      this.activeVisualSpeakerAt = snapshot.capturedAt || Date.now();
      this.ensureRosterEntry(matched, "tab_visual", { isActiveSpeaker: true });
      for (const [k, v] of this.roster.entries()) {
        if (v.name !== matched && v.isActiveSpeaker) {
          this.roster.set(k, { ...v, isActiveSpeaker: false });
        }
      }
    }

    const reportedCount = Number(snapshot.participantCount || 0);
    if (reportedCount > 0 || cleanedParticipants.length > 0) {
      this.participantCount = Math.max(reportedCount, cleanedParticipants.length, this.roster.size);
    }

    return {
      roster: this.getRoster(),
      participantCount: this.getParticipantCount(),
      platform: this.platform,
      activeSpeaker: this.getActiveVisualSpeaker(),
    };
  }

  registerRename(oldName: string, newName: string) {
    const cleanOld = oldName.trim();
    const cleanNew = newName.trim();
    if (!cleanOld || !cleanNew || cleanOld === cleanNew) return;

    if (cleanOld !== "Uncertain Speaker") {
      for (const [k, v] of Object.entries(this.aliases)) {
        if (v === cleanOld) this.aliases[k] = cleanNew;
      }
      this.aliases[cleanOld] = cleanNew;
    }

    const existingProfile = this.voiceProfiles.get(cleanOld);
    if (existingProfile) {
      this.voiceProfiles.delete(cleanOld);
      const targetProfile = this.voiceProfiles.get(cleanNew);
      if (targetProfile) {
        targetProfile.pitchSamples.push(...existingProfile.pitchSamples);
        targetProfile.centroidSamples.push(...existingProfile.centroidSamples);
        targetProfile.turnCount += existingProfile.turnCount;
        targetProfile.source = "manual";
      } else {
        this.voiceProfiles.set(cleanNew, {
          ...existingProfile,
          speaker: cleanNew,
          source: "manual",
        });
      }
    }

    if (isGenericSpeakerLabel(cleanOld)) {
      this.roster.delete(cleanOld);
    } else if (this.roster.has(cleanOld)) {
      this.roster.delete(cleanOld);
    }
    if (!isGenericSpeakerLabel(cleanNew)) {
      this.ensureRosterEntry(cleanNew, "manual");
    }
  }

  recordVoiceSample(
    speakerName: string,
    acousticFeatures?: AcousticFeatures,
    source: SpeakerIdentificationSource = "detected"
  ) {
    if (!speakerName || speakerName === "Uncertain Speaker") return;
    let profile = this.voiceProfiles.get(speakerName);
    if (!profile) {
      profile = {
        speaker: speakerName,
        pitchSamples: [],
        centroidSamples: [],
        turnCount: 0,
        source,
        lastSpokeAt: Date.now(),
      };
      this.voiceProfiles.set(speakerName, profile);
    }

    profile.turnCount += 1;
    profile.lastSpokeAt = Date.now();
    if (source === "mic" || source === "self_intro" || source === "tab_visual" || source === "manual") {
      profile.source = source;
    }
    if (acousticFeatures?.channelSource && acousticFeatures.channelSource !== "mixed") {
      profile.channelSource = acousticFeatures.channelSource;
    }
    if (
      typeof acousticFeatures?.estimatedPitchHz === "number" &&
      acousticFeatures.estimatedPitchHz >= 70 &&
      acousticFeatures.estimatedPitchHz <= 350
    ) {
      profile.pitchSamples.push(acousticFeatures.estimatedPitchHz);
      if (profile.pitchSamples.length > 24) profile.pitchSamples.shift();
    }
    if (
      typeof acousticFeatures?.spectralCentroidHz === "number" &&
      acousticFeatures.spectralCentroidHz > 0
    ) {
      profile.centroidSamples.push(acousticFeatures.spectralCentroidHz);
      if (profile.centroidSamples.length > 24) profile.centroidSamples.shift();
    }

    if (!isGenericSpeakerLabel(speakerName)) {
      this.ensureRosterEntry(speakerName, profile.source, {
        estimatedPitchHz: mean(profile.pitchSamples)
          ? Math.round(mean(profile.pitchSamples)!)
          : undefined,
        spectralCentroidHz: mean(profile.centroidSamples)
          ? Math.round(mean(profile.centroidSamples)!)
          : undefined,
        lastSpokeAt: profile.lastSpokeAt,
      });
    }
  }

  matchVoiceProfile(
    acousticFeatures?: AcousticFeatures,
    channelSource?: "mic" | "tab" | "mixed"
  ): { speaker: string; confidence: "high" | "medium"; distance: number } | null {
    if (!acousticFeatures?.estimatedPitchHz) return null;
    const pitch = acousticFeatures.estimatedPitchHz;
    if (pitch < 70 || pitch > 350) return null;
    const centroid = acousticFeatures.spectralCentroidHz;

    const scored: Array<{ speaker: string; distance: number; turns: number }> = [];
    for (const [speaker, profile] of this.voiceProfiles.entries()) {
      if (isGenericSpeakerLabel(speaker)) continue;
      if (profile.pitchSamples.length === 0) continue;
      if (
        channelSource === "tab" &&
        profile.channelSource === "mic" &&
        this.localSpeakerName &&
        speaker.toLowerCase() === this.localSpeakerName.toLowerCase()
      ) {
        continue;
      }

      const avgPitch = mean(profile.pitchSamples)!;
      const pitchDiff = Math.abs(pitch - avgPitch);
      if (pitchDiff > 24) continue;

      const avgCentroid = mean(profile.centroidSamples);
      const centroidTerm =
        centroid && avgCentroid ? Math.abs(centroid - avgCentroid) / 650 : 0;
      const distance = pitchDiff / 18 + centroidTerm * 0.45;
      if (distance <= 1.25) {
        scored.push({ speaker, distance, turns: profile.turnCount });
      }
    }

    if (scored.length === 0) return null;
    scored.sort((a, b) => a.distance - b.distance);
    const best = scored[0];
    const second = scored[1];
    if (second && second.distance - best.distance < 0.25) {
      return null;
    }

    return {
      speaker: best.speaker,
      confidence: best.distance <= 0.65 && best.turns >= 2 ? "high" : "medium",
      distance: best.distance,
    };
  }

  formatVoiceProfilePromptLines(): string {
    const lines: string[] = [];
    for (const [speaker, profile] of this.voiceProfiles.entries()) {
      if (speaker === "Uncertain Speaker") continue;
      const resolved = this.aliases[speaker] || speaker;
      const avgPitch = mean(profile.pitchSamples);
      const avgCentroid = mean(profile.centroidSamples);
      const cues: string[] = [`${profile.turnCount} turns`];
      if (profile.channelSource) cues.push(`${profile.channelSource} channel`);
      if (avgPitch) cues.push(`~${Math.round(avgPitch)} Hz pitch`);
      if (avgCentroid) cues.push(`~${Math.round(avgCentroid)} Hz brightness`);
      lines.push(
        `- ${resolved}${resolved !== speaker ? ` (ID: ${speaker})` : ""}: ${cues.join(", ")}`
      );
    }
    return lines.join("\n");
  }

  /**
   * Resolves parsed utterances against channel attribution (mic vs remote tab),
   * active on-screen speaker highlight (Google Meet / Zoom tab snapshot),
   * conversational self-introductions, and established voiceprints.
   */
  resolveUtterances(
    utterances: ResolveUtteranceInput[],
    acousticFeatures?: AcousticFeatures
  ): {
    utterances: ResolvedUtteranceOutput[];
    retroactiveRenames: Array<{ oldName: string; newName: string }>;
  } {
    const channelSource = acousticFeatures?.channelSource;
    const singleSpeakerChunk = utterances.length === 1;
    const rosterNames = this.getRosterNames();
    const activeVisual = this.getActiveVisualSpeaker();
    const remoteRosterNames = rosterNames.filter(
      (n) =>
        !this.localSpeakerName ||
        n.toLowerCase() !== this.localSpeakerName.toLowerCase()
    );
    const retroactiveRenames: Array<{ oldName: string; newName: string }> = [];

    const resolvedList: ResolvedUtteranceOutput[] = [];

    for (const rawUtt of utterances) {
      const baseSpeakerId = (rawUtt.speakerId || rawUtt.speaker || "Uncertain Speaker").trim();
      const rawAlias = this.aliases[baseSpeakerId];
      const skipLocalAliasOnTab = Boolean(
        channelSource === "tab" &&
          rawAlias &&
          this.localSpeakerName &&
          isGenericSpeakerLabel(baseSpeakerId) &&
          rawAlias.toLowerCase() === this.localSpeakerName.toLowerCase()
      );
      let resolvedName = (
        (!skipLocalAliasOnTab ? rawAlias : undefined) ||
        rawUtt.speaker ||
        "Uncertain Speaker"
      ).trim();
      let source: SpeakerIdentificationSource = isGenericSpeakerLabel(resolvedName)
        ? "detected"
        : "detected";
      let uncertain = Boolean(rawUtt.uncertainSpeaker) || resolvedName === "Uncertain Speaker";
      let confidence: "high" | "medium" | "low" =
        rawUtt.speakerConfidence || (uncertain ? "low" : "medium");

      // Match shortened first-name returned by model back to full roster name (e.g. "Priya" -> "Priya Sharma")
      if (!isGenericSpeakerLabel(resolvedName)) {
        const matchedFull = matchRosterParticipantName(resolvedName, rosterNames);
        if (matchedFull) {
          resolvedName = matchedFull;
          source = "tab_visual";
        }
      }

      // 1. Conversational self-introduction ("Hi I'm Rahul", "My name is Priya")
      const introText = rawUtt.englishText || rawUtt.text || "";
      const selfIntroName =
        extractSelfIntroducedSpeakerName(rawUtt.text, rosterNames) ||
        (introText !== rawUtt.text
          ? extractSelfIntroducedSpeakerName(introText, rosterNames)
          : null);

      if (selfIntroName) {
        const prevName = resolvedName;
        if (prevName !== selfIntroName && isGenericSpeakerLabel(prevName) && prevName !== "Uncertain Speaker") {
          this.registerRename(prevName, selfIntroName);
          retroactiveRenames.push({ oldName: prevName, newName: selfIntroName });
        }
        resolvedName = selfIntroName;
        source = "self_intro";
        uncertain = false;
        confidence = "high";
      }

      // 2. Local microphone channel attribution -> signed-in local speaker
      // (Do not alias generic "Speaker N" globally here so remote tab "Speaker 1" turns aren't mislabeled as the local user.)
      if (
        channelSource === "mic" &&
        this.localSpeakerName &&
        (isGenericSpeakerLabel(resolvedName) || uncertain) &&
        !selfIntroName
      ) {
        resolvedName = this.localSpeakerName;
        source = "mic";
        uncertain = false;
        confidence = "high";
      }

      // 3. Remote tab visual active-speaker attribution OR 1-on-1 single remote participant inference
      if (
        (channelSource === "tab" || (!channelSource && Boolean(activeVisual))) &&
        (isGenericSpeakerLabel(resolvedName) || uncertain)
      ) {
        const visualCandidate =
          activeVisual &&
          (!this.localSpeakerName ||
            activeVisual.toLowerCase() !== this.localSpeakerName.toLowerCase())
            ? activeVisual
            : remoteRosterNames.length === 1 && !this.hasBoundAliasForName(remoteRosterNames[0])
            ? remoteRosterNames[0]
            : "";

        if (visualCandidate) {
          // Ensure this generic label isn't already bound to a different named person
          const prevName = resolvedName;
          if (
            prevName !== "Uncertain Speaker" &&
            isGenericSpeakerLabel(prevName) &&
            !this.hasBoundAliasForName(visualCandidate)
          ) {
            this.registerRename(prevName, visualCandidate);
            retroactiveRenames.push({ oldName: prevName, newName: visualCandidate });
          }
          resolvedName = visualCandidate;
          source = "tab_visual";
          uncertain = false;
          confidence = activeVisual ? "high" : "medium";
        }
      }

      // 4. Acoustic voiceprint matching fallback & anti-flip guard
      if (singleSpeakerChunk && acousticFeatures?.estimatedPitchHz) {
        if (isGenericSpeakerLabel(resolvedName) || uncertain) {
          const matchedVoice = this.matchVoiceProfile(acousticFeatures, channelSource);
          if (matchedVoice) {
            const prevName = resolvedName;
            if (prevName !== "Uncertain Speaker" && isGenericSpeakerLabel(prevName)) {
              this.registerRename(prevName, matchedVoice.speaker);
              retroactiveRenames.push({ oldName: prevName, newName: matchedVoice.speaker });
            }
            resolvedName = matchedVoice.speaker;
            source = "voice_match";
            uncertain = false;
            confidence = matchedVoice.confidence;
          }
        } else {
          // Guard against accidental drift if model mislabels a very different pitch as an existing speaker
          const existingProfile = this.voiceProfiles.get(resolvedName);
          const avgPitch = existingProfile ? mean(existingProfile.pitchSamples) : undefined;
          if (
            existingProfile &&
            existingProfile.pitchSamples.length >= 3 &&
            avgPitch &&
            Math.abs(acousticFeatures.estimatedPitchHz - avgPitch) > 55
          ) {
            const betterMatch = this.matchVoiceProfile(acousticFeatures, channelSource);
            if (betterMatch && betterMatch.speaker !== resolvedName) {
              resolvedName = betterMatch.speaker;
              source = "voice_match";
              confidence = betterMatch.confidence;
            }
          }
        }
      }

      // 5. Record voiceprint sample when single speaker in chunk & cleanly resolved
      if (!uncertain && resolvedName !== "Uncertain Speaker") {
        this.recordVoiceSample(
          resolvedName,
          singleSpeakerChunk ? acousticFeatures : undefined,
          source
        );
      }

      resolvedList.push({
        ...rawUtt,
        speaker: resolvedName,
        speakerId: baseSpeakerId === "Uncertain Speaker" && !uncertain ? resolvedName : baseSpeakerId,
        identificationSource: source,
        ...(channelSource ? { channelSource } : {}),
        uncertainSpeaker: uncertain,
        speakerConfidence: confidence,
      });
    }

    return {
      utterances: resolvedList,
      retroactiveRenames,
    };
  }

  private hasBoundAliasForName(realName: string): boolean {
    const lower = realName.trim().toLowerCase();
    return Object.values(this.aliases).some((v) => v.trim().toLowerCase() === lower);
  }
}
