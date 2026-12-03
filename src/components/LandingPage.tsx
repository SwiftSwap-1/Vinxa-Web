import React, { useState } from "react";
import {
  Mic,
  Monitor,
  ArrowRight,
  FileText,
  Search,
  Shield,
  Sun,
  Moon,
  Check,
  Users,
  Download,
  ListChecks,
  MessageSquare,
  Share2,
  Sliders,
  AudioLines,
  Star,
} from "lucide-react";
import { BrandMark } from "./BrandMark";

interface LandingPageProps {
  onOpenAuth: (mode: "login" | "signup") => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

type FeatureCategory = "all" | "capture" | "intelligence" | "workspace" | "security";

interface FeatureItem {
  id: string;
  number: string;
  category: Exclude<FeatureCategory, "all">;
  categoryLabel: string;
  title: string;
  description: string;
  highlights: string[];
  icon: React.ComponentType<{ className?: string }>;
}

const FEATURES_CATALOG: FeatureItem[] = [
  {
    id: "live-audio",
    number: "01",
    category: "capture",
    categoryLabel: "Live Capture",
    title: "Browser Tab Audio & Microphone Capture",
    description:
      "Capture audio-only streams from Google Meet, Zoom Web, or Microsoft Teams Web browser tabs, or record in-person meetings using any selected microphone.",
    highlights: ["Browser tab audio sharing", "Microphone device selection", "Pause, resume & mute controls"],
    icon: Mic
  },
  {
    id: "waveform-vad",
    number: "02",
    category: "capture",
    categoryLabel: "Live Capture",
    title: "WebSocket Audio Streaming & VAD",
    description:
      "Real-time frequency spectrum visualization paired with voice activity gating that streams spoken segments over WebSockets with automatic reconnect recovery.",
    highlights: ["Live audio activity meter", "Automatic silence skipping", "Resilient WebSocket streaming"],
    icon: AudioLines
  },
  {
    id: "unified-studio",
    number: "03",
    category: "capture",
    categoryLabel: "Live Capture",
    title: "Unified 3-Panel Live Meeting Studio",
    description:
      "Monitor detected speakers on the left, diarized real-time transcript in the center, and live AI meeting intelligence on the right.",
    highlights: ["Participants & active speaker state", "Auto-scrolling live transcript", "Live decisions & open questions"],
    icon: Monitor
  },
  {
    id: "speaker-id",
    number: "04",
    category: "intelligence",
    categoryLabel: "Intelligence",
    title: "Inline Speaker Attribution & Renaming",
    description:
      "Every spoken line is timestamped and tagged with a speaker. Click any speaker label during or after a call to rename one line or the whole transcript.",
    highlights: ["Single-line or all-lines rename", "Automatic host labeling", "Manual transcript note insertion"],
    icon: Users
  },
  {
    id: "auto-summary",
    number: "05",
    category: "intelligence",
    categoryLabel: "Intelligence",
    title: "Structured Summaries, Decisions & Tone",
    description:
      "Ending a session automatically organizes raw speech into an executive summary, key topics, numbered decisions, sentiment tone, and action items.",
    highlights: ["Executive summary & key topics", "Numbered decision log", "Meeting tone classification"],
    icon: FileText
  },
  {
    id: "ask-meetings",
    number: "06",
    category: "intelligence",
    categoryLabel: "Intelligence",
    title: "Ask Across All Saved Meetings",
    description:
      "Query your entire meeting archive in natural language and receive cited answers pointing directly to the matching meeting title and date.",
    highlights: ["Cross-meeting Q&A drawer", "Per-meeting transcript Q&A", "Direct links to cited notes"],
    icon: MessageSquare
  },
  {
    id: "highlight-moments",
    number: "07",
    category: "intelligence",
    categoryLabel: "Intelligence",
    title: "Live Moment Highlighting & Citations",
    description:
      "Bookmark pivotal statements during live meetings or post-meeting review and carry highlighted moments into reports, search, and exports.",
    highlights: ["One-click highlight bookmark", "Highlighted-only transcript filter", "Included in PDF & Markdown"],
    icon: Star
  },
  {
    id: "action-queue",
    number: "08",
    category: "workspace",
    categoryLabel: "Workspace",
    title: "Global Action Items Queue",
    description:
      "Track every follow-up task with assignees and deadlines across all meetings. Filter by All, Open, or Completed and check tasks off in real time.",
    highlights: ["Cross-meeting task board", "Assignee & deadline tracking", "Jump to source meeting note"],
    icon: ListChecks
  },
  {
    id: "keyword-search",
    number: "09",
    category: "workspace",
    categoryLabel: "Workspace",
    title: "Full-Text Search & Shared Notes",
    description:
      "Search across titles, summaries, decisions, tasks, speakers, and transcripts with excerpt matches, and publish or revoke read-only share links.",
    highlights: ["Timestamped transcript search", "Cryptographic read-only URLs", "Instant share link revocation"],
    icon: Search
  },
  {
    id: "pdf-md-export",
    number: "10",
    category: "workspace",
    categoryLabel: "Workspace",
    title: "Formatted PDF, Markdown & Share Links",
    description:
      "Export polished A4 PDF reports or structured Markdown files in one click, or copy a read-only link to share notes with teammates.",
    highlights: ["A4 PDF report via jsPDF", "Structured .md download", "Read-only share link modal"],
    icon: Download
  },
  {
    id: "cloud-auth",
    number: "11",
    category: "security",
    categoryLabel: "Security & Sync",
    title: "Private Accounts & Cloud Persistence",
    description:
      "Sign in with email/password or Google authentication. Transcripts, summaries, and action items sync automatically per user in Firestore.",
    highlights: ["Firebase Email & Google Sign-In", "Per-user isolated cloud records", "Display name & password updates"],
    icon: Shield
  },
  {
    id: "preferences",
    number: "12",
    category: "security",
    categoryLabel: "Security & Sync",
    title: "Workspace Preferences & Dual Theme",
    description:
      "Customize light or dark mode, toggle automatic post-meeting summarization, and set your default audio capture source.",
    highlights: ["Light & Dark theme persistence", "Auto-summary toggle", "Default mic or tab preset"],
    icon: Sliders
  }
];

const CATEGORY_TABS: { id: FeatureCategory; label: string }[] = [
  { id: "all", label: "All Features" },
  { id: "capture", label: "Live Capture" },
  { id: "intelligence", label: "Intelligence" },
  { id: "workspace", label: "Organization & Export" },
  { id: "security", label: "Security & Sync" }
];

export const LandingPage: React.FC<LandingPageProps> = ({
  onOpenAuth,
  darkMode,
  onToggleDarkMode
}) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [studioImgFailed, setStudioImgFailed] = useState(false);
  const [activeFeatureCategory, setActiveFeatureCategory] = useState<FeatureCategory>("all");

  const visibleFeatures =
    activeFeatureCategory === "all"
      ? FEATURES_CATALOG
      : FEATURES_CATALOG.filter((f) => f.category === activeFeatureCategory);

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 selection:bg-indigo-600 selection:text-white">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 border-b border-zinc-200/80 dark:border-zinc-800/80 bg-zinc-50/90 dark:bg-[#09090B]/90 backdrop-blur-md">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark */}
          <a
            href="#top"
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap shrink-0"
          >
            <BrandMark className="w-7 h-7 shrink-0" />
            <span>Vinxa Live</span>
          </a>

          {/* Zone 2: 4 Single-line Nav Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-600 dark:text-zinc-400"
          >
            <a
              href="#features"
              className="hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#capabilities"
              className="hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Capabilities
            </a>
            <a
              href="#workflow"
              className="hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Workflow
            </a>
            <button
              type="button"
              onClick={() => onOpenAuth("login")}
              className="hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Sign In
            </button>
          </nav>

          {/* Zone 3: 1 Primary CTA */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => onOpenAuth("signup")}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
            >
              Get Started
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Split */}
        <section className="max-w-[1200px] mx-auto px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                <span>Live Meeting Workspace</span>
                <span aria-hidden="true">·</span>
                <span>Audio &amp; Tab Transcription</span>
                <span aria-hidden="true">·</span>
                <span>Structured Notes</span>
              </div>

              <h1
                className="font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-[1.08]"
                style={{
                  fontSize: "clamp(2.25rem, 4vw, 3.5rem)",
                  textWrap: "balance"
                }}
              >
                Every live conversation turned into structured decisions.
              </h1>

              <p className="text-base leading-relaxed text-zinc-600 dark:text-zinc-400 max-w-xl">
                Vinxa Live records room microphones or browser meeting tabs, identifies each
                speaker in real time, extracts clear action items, and keeps your entire
                meeting archive searchable in one workspace.
              </p>

              <div className="flex flex-wrap items-center gap-5 pt-2">
                <button
                  type="button"
                  onClick={() => onOpenAuth("signup")}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                >
                  <span>Start Free Workspace</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth("login")}
                  className="text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
                >
                  Sign in to existing account
                </button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[280px] lg:min-h-[380px] rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-zinc-200 dark:bg-zinc-900">
                {!heroImgFailed ? (
                  <img
                    src="/src/assets/images/hero_meeting_workspace_1796294896727.jpg"
                    alt="Executive team collaborating around a minimalist conference table with laptops and audio hardware"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-zinc-100 to-zinc-200 dark:from-zinc-900 dark:to-zinc-950">
                    <Mic className="w-10 h-10 text-indigo-600 dark:text-indigo-400 mb-3" />
                    <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Vinxa Live Studio Room
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                      Real-time voice capture and structured meeting review
                    </p>
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-5">
                  <p className="text-xs font-medium text-white">
                    Live Meeting Room · Speaker Attribution · Instant Action Summary
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* 4-Column Full-Width Proof Strip below Hero Split */}
          <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#111114] divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800">
            <div className="p-5">
              <p className="font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                &lt; 2s
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                Live speech-to-transcript update cadence
              </p>
            </div>
            <div className="p-5">
              <p className="font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                2 Sources
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                Room microphone and browser tab audio capture
              </p>
            </div>
            <div className="p-5">
              <p className="font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                PDF &amp; MD
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                One-click formatted summary and transcript export
              </p>
            </div>
            <div className="p-5">
              <p className="font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                Cloud Sync
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                Private per-account storage across sessions
              </p>
            </div>
          </div>
        </section>

        {/* Complete Features Section (Interactive Filterable Grid) */}
        <section
          id="features"
          className="border-t border-zinc-200 dark:border-zinc-800/80 py-16 lg:py-20 bg-white dark:bg-[#0D0D10]"
        >
          <div className="max-w-[1200px] mx-auto px-6 space-y-10">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-3">
                <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                  Complete Platform Features
                </p>
                <h2
                  className="text-2xl lg:text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
                  style={{ textWrap: "balance" }}
                >
                  Everything included inside your Vinxa Live workspace.
                </h2>
                <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Explore every tool built into the application—from live audio capture and
                  device pairing to cross-meeting search, task queues, and PDF exports.
                </p>
              </div>

              {/* Interactive Category Filter Control */}
              <div
                role="tablist"
                aria-label="Filter features by category"
                className="flex items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 overflow-x-auto shrink-0"
              >
                {CATEGORY_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeFeatureCategory === tab.id}
                    onClick={() => setActiveFeatureCategory(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      activeFeatureCategory === tab.id
                        ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs"
                        : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {visibleFeatures.map((feature) => {
                const IconComponent = feature.icon;
                return (
                  <article
                    key={feature.id}
                    className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#111114] p-6 flex flex-col justify-between gap-5"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                          <span className="font-mono tabular-nums">{feature.number}</span>
                          <span aria-hidden="true">·</span>
                          <span>{feature.categoryLabel}</span>
                        </div>
                        <IconComponent className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      </div>

                      <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                        {feature.title}
                      </h3>

                      <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        {feature.description}
                      </p>
                    </div>

                    <ul className="pt-4 border-t border-zinc-200/80 dark:border-zinc-800/80 space-y-1.5">
                      {feature.highlights.map((item) => (
                        <li
                          key={item}
                          className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300"
                        >
                          <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* Core Capabilities Asymmetric Bento Showcase */}
        <section
          id="capabilities"
          className="border-t border-zinc-200 dark:border-zinc-800/80 py-16 lg:py-20"
        >
          <div className="max-w-[1200px] mx-auto px-6 space-y-10">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                Workspace Architecture
              </p>
              <h2
                className="text-2xl lg:text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
                style={{ textWrap: "balance" }}
              >
                Designed around live rooms, fast review, and instant answers.
              </h2>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Replace scattered notepad fragments with speaker-labeled transcripts, clear
                decisions, and assigned follow-ups stored under your account.
              </p>
            </div>

            {/* Asymmetric Bento Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Card 01 (col-span-2) */}
              <div className="lg:col-span-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden grid grid-cols-1 md:grid-cols-12">
                <div className="md:col-span-6 p-6 lg:p-7 flex flex-col justify-between space-y-6">
                  <div className="space-y-3">
                    <p className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                      01. Live Conference Studio
                    </p>
                    <h3 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">
                      Capture in-room microphones or browser calls
                    </h3>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      Choose Browser Tab Audio for Google Meet, Zoom Web, and Teams calls, or pick a specific room microphone. Both feed the exact same 3-panel Live Meeting Studio.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                    <span>Browser Tab Audio</span>
                    <span aria-hidden="true">·</span>
                    <span>Microphone Selector</span>
                    <span aria-hidden="true">·</span>
                    <span>Live Studio</span>
                  </div>
                </div>
                <div className="md:col-span-6 min-h-[240px] bg-zinc-100 dark:bg-zinc-900">
                  {!studioImgFailed ? (
                    <img
                      src="/src/assets/images/studio_audio_capture_1796294896897.jpg"
                      alt="Matte studio microphone and tablet waveform display on stone desk"
                      referrerPolicy="no-referrer"
                      onError={() => setStudioImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center p-6 text-center">
                      <Mic className="w-8 h-8 text-indigo-500" />
                    </div>
                  )}
                </div>
              </div>

              {/* Card 02 (col-span-1) */}
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-6 lg:p-7 flex flex-col justify-between space-y-6">
                <div className="space-y-3">
                  <p className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                    02. Speaker Attribution
                  </p>
                  <h3 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">
                    Inline speaker naming and clean timestamps
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Every utterance is tagged with a timestamp and participant name. Rename
                    speakers inline across one line or the entire session.
                  </p>
                </div>

                {/* Live Transcript Preview inside clean hairline border */}
                <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 p-4 space-y-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        Neha Verma
                      </span>
                      <span className="font-mono tabular-nums text-zinc-400">10:30:12</span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                      Let us finalize the release checklist and verify cloud sync across sessions.
                    </p>
                  </div>
                  <div className="border-t border-zinc-200 dark:border-zinc-800 pt-2.5 space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                        Priya Sharma
                      </span>
                      <span className="font-mono tabular-nums text-zinc-400">10:31:04</span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                      Action item logged: publish updated release notes by 16:00 today.
                    </p>
                  </div>
                </div>
              </div>

              {/* Card 03 (col-span-1) */}
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-6 lg:p-7 space-y-4">
                <div className="flex items-center justify-between">
                  <p className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                    03. Exports &amp; Read-Only Links
                  </p>
                  <Share2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                </div>
                <h3 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">
                  A4 PDF reports, Markdown &amp; instant share URLs
                </h3>
                <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Download structured meeting briefs as formatted PDFs or Markdown documents, or
                  copy a read-only link for teammates who missed the call.
                </p>
              </div>

              {/* Card 04 (col-span-2) */}
              <div className="lg:col-span-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-6 lg:p-7 flex flex-col justify-between space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                      <Search className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>04. Cross-Meeting Intelligence</span>
                    </div>
                    <h3 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">
                      Ask questions across all your past meetings
                    </h3>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      Query your entire saved meeting archive to locate past decisions, open
                      deliverables, or exact quotes with cited meeting dates and titles.
                    </p>
                  </div>
                  <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 p-4 space-y-3">
                    <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      Example archive query
                    </p>
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      &ldquo;What authentication decisions were approved in the architecture sync?&rdquo;
                    </p>
                    <div className="border-t border-zinc-200 dark:border-zinc-800 pt-2.5 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      Cited from Architecture &amp; Product Sync · Approved email and Google account
                      authentication with cloud transcript persistence.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Workflow Section */}
        <section
          id="workflow"
          className="border-t border-zinc-200 dark:border-zinc-800/80 py-16 lg:py-20 bg-white dark:bg-[#0D0D10]"
        >
          <div className="max-w-[1200px] mx-auto px-6 space-y-10">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                How It Works
              </p>
              <h2
                className="text-2xl lg:text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
                style={{ textWrap: "balance" }}
              >
                Three steps from sign-in to shareable meeting minutes.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              <div className="space-y-3 pt-4 border-t border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <span className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                    Step 01
                  </span>
                  <Monitor className="w-4 h-4 text-zinc-400" />
                </div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Sign in and launch a live room
                </h3>
                <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Create your private workspace with email or Google Sign-In, name your meeting,
                  and pick Browser Tab Audio or Microphone capture with explicit permission consent.
                </p>
              </div>

              <div className="space-y-3 pt-4 border-t border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <span className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                    Step 02
                  </span>
                  <Mic className="w-4 h-4 text-zinc-400" />
                </div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Capture live speech and intelligence
                </h3>
                <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Watch real-time diarized transcription, rename speakers inline, review emerging decisions and open questions, and click Stop Meeting when ready.
                </p>
              </div>

              <div className="space-y-3 pt-4 border-t border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <span className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                    Step 03
                  </span>
                  <Download className="w-4 h-4 text-zinc-400" />
                </div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Review, check tasks, and export
                </h3>
                <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Review your executive summary and key decisions, check off assigned action items
                  across meetings, query your archive, or export PDF and Markdown reports.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Security & Conversion CTA Section */}
        <section
          id="security"
          className="border-t border-zinc-200 dark:border-zinc-800/80 py-16 lg:py-20"
        >
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-8 lg:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-7 space-y-4">
                <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">
                  <Shield className="w-4 h-4" />
                  <span>Private Per-Account Workspace</span>
                </div>
                <h2
                  className="text-2xl lg:text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
                  style={{ textWrap: "balance" }}
                >
                  Ready to run your next meeting in Vinxa Live?
                </h2>
                <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-xl">
                  Your meetings, transcripts, decisions, and action items remain isolated to your
                  authenticated account with consent-first capture and full export or delete controls.
                </p>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs text-zinc-700 dark:text-zinc-300">
                  <li className="flex items-center gap-2">
                    <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>Email &amp; Google account authentication</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>Automatic Firestore meeting backup</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>Instant PDF &amp; Markdown exports</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>Searchable cross-meeting Q&amp;A</span>
                  </li>
                </ul>
              </div>

              <div className="lg:col-span-5 flex flex-col sm:flex-row lg:flex-col gap-3 lg:items-end">
                <button
                  type="button"
                  onClick={() => onOpenAuth("signup")}
                  className="w-full sm:w-auto lg:w-64 inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap"
                >
                  <span>Create Account</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth("login")}
                  className="w-full sm:w-auto lg:w-64 inline-flex items-center justify-center px-6 py-3 text-sm font-medium text-zinc-800 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  Sign In to Workspace
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-zinc-200 dark:border-zinc-800/80 py-8">
        <div className="max-w-[1200px] mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500 dark:text-zinc-400">
          <div className="flex items-center gap-2.5">
            <BrandMark className="w-5 h-5 shrink-0" />
            <span className="font-medium text-zinc-800 dark:text-zinc-200">Vinxa Live</span>
            <span aria-hidden="true">·</span>
            <span>Live Meeting &amp; Notes Workspace</span>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <a href="#features" className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors">
              Features
            </a>
            <a href="#capabilities" className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors">
              Capabilities
            </a>
            <a href="#workflow" className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors">
              Workflow
            </a>
            <button
              type="button"
              onClick={() => onOpenAuth("login")}
              className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
              aria-label="Toggle theme"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? "Light" : "Dark"}</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
