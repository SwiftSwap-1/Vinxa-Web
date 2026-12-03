import React, { useEffect, useRef, useState } from "react";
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
  Lock,
  ChevronDown,
  Menu,
  X,
  CheckCircle2,
  AlertCircle,
  Database,
  KeyRound,
  Building2,
} from "lucide-react";
import { BrandMark } from "./BrandMark";

interface LandingPageProps {
  onOpenAuth: (mode: "login" | "signup") => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

type CompanyPageId = "overview" | "product" | "security" | "company";
type FeatureCategory = "all" | "capture" | "intelligence" | "workspace" | "security";
type WalkthroughTab = "live" | "speakers" | "summary" | "search";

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
    highlights: [
      "Browser tab audio sharing",
      "Microphone device selection",
      "Pause, resume & mute controls",
    ],
    icon: Mic,
  },
  {
    id: "waveform-vad",
    number: "02",
    category: "capture",
    categoryLabel: "Live Capture",
    title: "WebSocket Audio Streaming & VAD",
    description:
      "Real-time frequency spectrum visualization paired with voice activity gating that streams spoken segments over WebSockets with automatic reconnect recovery.",
    highlights: [
      "Live audio activity meter",
      "Automatic silence skipping",
      "Resilient WebSocket streaming",
    ],
    icon: AudioLines,
  },
  {
    id: "unified-studio",
    number: "03",
    category: "capture",
    categoryLabel: "Live Capture",
    title: "Unified 3-Panel Live Meeting Studio",
    description:
      "Monitor detected speakers on the left, diarized real-time transcript in the center, and live AI meeting intelligence on the right.",
    highlights: [
      "Participants & active speaker state",
      "Auto-scrolling live transcript",
      "Live decisions & open questions",
    ],
    icon: Monitor,
  },
  {
    id: "speaker-id",
    number: "04",
    category: "intelligence",
    categoryLabel: "Intelligence",
    title: "Inline Speaker Attribution & Renaming",
    description:
      "Every spoken line is timestamped and tagged with a speaker. Click any speaker label during or after a call to rename one line or the whole transcript.",
    highlights: [
      "Single-line or all-lines rename",
      "Automatic host labeling",
      "Manual transcript note insertion",
    ],
    icon: Users,
  },
  {
    id: "auto-summary",
    number: "05",
    category: "intelligence",
    categoryLabel: "Intelligence",
    title: "Structured Summaries, Decisions & Tone",
    description:
      "Ending a session automatically organizes raw speech into an executive summary, key topics, numbered decisions, sentiment tone, and action items.",
    highlights: [
      "Executive summary & key topics",
      "Numbered decision log",
      "Meeting tone classification",
    ],
    icon: FileText,
  },
  {
    id: "ask-meetings",
    number: "06",
    category: "intelligence",
    categoryLabel: "Intelligence",
    title: "Ask Across All Saved Meetings",
    description:
      "Query your entire meeting archive in natural language and receive cited answers pointing directly to the matching meeting title and date.",
    highlights: [
      "Cross-meeting Q&A drawer",
      "Per-meeting transcript Q&A",
      "Direct links to cited notes",
    ],
    icon: MessageSquare,
  },
  {
    id: "highlight-moments",
    number: "07",
    category: "intelligence",
    categoryLabel: "Intelligence",
    title: "Live Moment Highlighting & Citations",
    description:
      "Bookmark pivotal statements during live meetings or post-meeting review and carry highlighted moments into reports, search, and exports.",
    highlights: [
      "One-click highlight bookmark",
      "Highlighted-only transcript filter",
      "Included in PDF & Markdown",
    ],
    icon: Star,
  },
  {
    id: "action-queue",
    number: "08",
    category: "workspace",
    categoryLabel: "Workspace",
    title: "Global Action Items Queue",
    description:
      "Track every follow-up task with assignees and deadlines across all meetings. Filter by All, Open, or Completed and check tasks off in real time.",
    highlights: [
      "Cross-meeting task board",
      "Assignee & deadline tracking",
      "Jump to source meeting note",
    ],
    icon: ListChecks,
  },
  {
    id: "keyword-search",
    number: "09",
    category: "workspace",
    categoryLabel: "Workspace",
    title: "Full-Text Search & Shared Notes",
    description:
      "Search across titles, summaries, decisions, tasks, speakers, and transcripts with excerpt matches, and publish or revoke read-only share links.",
    highlights: [
      "Timestamped transcript search",
      "Cryptographic read-only URLs",
      "Instant share link revocation",
    ],
    icon: Search,
  },
  {
    id: "pdf-md-export",
    number: "10",
    category: "workspace",
    categoryLabel: "Workspace",
    title: "Formatted PDF, Markdown & Audio Export",
    description:
      "Export polished A4 PDF reports or structured Markdown files in one click, replay private meeting audio recordings, or download a JSON backup.",
    highlights: [
      "A4 PDF report & .md download",
      "Private audio recording playback",
      "Read-only share link modal",
    ],
    icon: Download,
  },
  {
    id: "cloud-auth",
    number: "11",
    category: "security",
    categoryLabel: "Security & Sync",
    title: "Private Accounts & Cloud Persistence",
    description:
      "Sign in with email/password or Google authentication. Transcripts, summaries, audio recordings, and action items sync securely per user.",
    highlights: [
      "Email, Google & Password Reset",
      "Per-user isolated cloud records",
      "Cursor-paginated meeting history",
    ],
    icon: Shield,
  },
  {
    id: "preferences",
    number: "12",
    category: "security",
    categoryLabel: "Security & Sync",
    title: "Workspace Preferences & Dual Theme",
    description:
      "Customize light or dark mode, toggle automatic post-meeting summarization, test your microphone input, and set your default audio capture source.",
    highlights: [
      "Light & Dark theme persistence",
      "Auto-summary toggle",
      "Default mic or tab preset",
    ],
    icon: Sliders,
  },
];

const CATEGORY_TABS: { id: FeatureCategory; label: string }[] = [
  { id: "all", label: "All Features" },
  { id: "capture", label: "Live Capture" },
  { id: "intelligence", label: "Intelligence" },
  { id: "workspace", label: "Organization & Export" },
  { id: "security", label: "Security & Sync" },
];

const WALKTHROUGH_TABS: { id: WalkthroughTab; label: string }[] = [
  { id: "live", label: "01. Live Capture" },
  { id: "speakers", label: "02. Speaker Attribution" },
  { id: "summary", label: "03. Decisions & Tasks" },
  { id: "search", label: "04. Archive Q&A" },
];

const SECURITY_ARCHITECTURE_ROWS = [
  {
    layer: "Audio Acquisition",
    mechanism: "Explicit browser permission dialog per session (getDisplayMedia / getUserMedia)",
    guarantee: "Zero silent background capture; stream stop detected immediately",
  },
  {
    layer: "Identity & Access",
    mechanism: "Firebase Authentication (Email/Password, Google OAuth, Password Reset)",
    guarantee: "Verified Bearer ID token required on every API route and WebSocket frame",
  },
  {
    layer: "Database Storage",
    mechanism: "Owner-scoped Firestore collections (users/{uid}/meetings/{meetingId})",
    guarantee: "Strict security rules block cross-account reads, writes, and enumerations",
  },
  {
    layer: "Audio Recordings",
    mechanism: "Private Firebase Storage paths (recordings/{uid}/{meetingId}/)",
    guarantee: "Audio files scoped exclusively to the authenticated recording owner",
  },
  {
    layer: "External Sharing",
    mechanism: "Cryptographic read-only tokens (/shared/{token}) in sharedMeetings",
    guarantee: "Collection listing disabled; single-token lookup only, revocable in one click",
  },
];

const FAQ_ITEMS = [
  {
    q: "Which online meeting tools work with Browser Tab Audio capture?",
    a: "Vinxa Live captures audio directly from any browser-based meeting tab—including Google Meet, Zoom Web, and Microsoft Teams Web—using the standard browser tab-sharing permission flow with audio sharing enabled.",
  },
  {
    q: "Can I record physical room meetings or interviews without a browser tab?",
    a: "Yes. Choose Microphone Recording when launching a session, select any connected USB, studio, or system microphone, verify input levels with the live spectrum bar, and capture in-person meetings into the same studio.",
  },
  {
    q: "How are speakers labeled and corrected if a name changes?",
    a: "Speakers are tracked automatically as speech arrives. Clicking any speaker label during a live room or post-meeting review lets you rename either a single utterance or every turn by that speaker across the meeting.",
  },
  {
    q: "Who can access my meeting transcripts, recordings, and action items?",
    a: "Every meeting record and audio recording is scoped strictly to your signed-in account. Nothing is public unless you explicitly generate a revocable read-only share link, and you can export or permanently delete all data anytime.",
  },
  {
    q: "What happens if a WebSocket connection drops mid-meeting?",
    a: "Vinxa Live buffers active recording continuity, surfaces real connection state, attempts bounded reconnect recovery, and synchronizes local transcript state with the server so captured conversation is preserved.",
  },
];

const RevealBlock: React.FC<{
  children: React.ReactNode;
  className?: string;
  delayMs?: number;
}> = ({ children, className = "", delayMs = 0 }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
          }
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -32px 0px" }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      style={delayMs > 0 ? { transitionDelay: `${delayMs}ms` } : undefined}
      className={`vinxa-reveal ${visible ? "vinxa-reveal-visible" : ""} ${className}`}
    >
      {children}
    </div>
  );
};

const PAGE_SEO_META: Record<
  CompanyPageId,
  { title: string; description: string; path: string }
> = {
  overview: {
    title: "Vinxa Live — AI Meeting Capture, Notes & Transcripts",
    description:
      "AI-powered online live meetings, audio capture, real-time transcription, speaker identification, and automated meeting intelligence.",
    path: "/",
  },
  product: {
    title: "Product & Live Studio — Vinxa Live",
    description:
      "Explore browser tab audio capture, microphone recording, real-time speaker attribution, and automated meeting notes in Vinxa Live.",
    path: "/product",
  },
  security: {
    title: "Security & Data Architecture — Vinxa Live",
    description:
      "Learn how Vinxa Live protects meeting transcripts, audio recordings, and shared links with per-user authentication and isolated storage.",
    path: "/security",
  },
  company: {
    title: "About EVOCS & FAQ — Vinxa Live",
    description:
      "Meet EVOCS, the team behind Vinxa Live, read answers to common capture questions, or send an enterprise team inquiry.",
    path: "/company",
  },
};

function getPageFromPathname(pathname: string): CompanyPageId {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/product") return "product";
  if (clean === "/security") return "security";
  if (clean === "/company") return "company";
  return "overview";
}

export const LandingPage: React.FC<LandingPageProps> = ({
  onOpenAuth,
  darkMode,
  onToggleDarkMode,
}) => {
  const [activePage, setActivePage] = useState<CompanyPageId>(() =>
    typeof window !== "undefined" ? getPageFromPathname(window.location.pathname) : "overview"
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [studioImgFailed, setStudioImgFailed] = useState(false);
  const [companyImgFailed, setCompanyImgFailed] = useState(false);
  const [activeFeatureCategory, setActiveFeatureCategory] =
    useState<FeatureCategory>("all");
  const [walkthroughTab, setWalkthroughTab] = useState<WalkthroughTab>("live");
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [spotlightPos, setSpotlightPos] = useState({ x: 50, y: 50, active: false });

  // Company inquiry form state
  const [inquiryName, setInquiryName] = useState("");
  const [inquiryEmail, setInquiryEmail] = useState("");
  const [inquiryCompany, setInquiryCompany] = useState("");
  const [inquiryNotes, setInquiryNotes] = useState("");
  const [inquiryError, setInquiryError] = useState("");
  const [inquirySubmitted, setInquirySubmitted] = useState(false);

  const visibleFeatures =
    activeFeatureCategory === "all"
      ? FEATURES_CATALOG
      : FEATURES_CATALOG.filter((f) => f.category === activeFeatureCategory);

  useEffect(() => {
    const meta = PAGE_SEO_META[activePage];
    document.title = meta.title;
    const canonicalUrl = `${window.location.origin}${window.location.pathname}`;
    let canonicalEl = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonicalEl) {
      canonicalEl = document.createElement("link");
      canonicalEl.rel = "canonical";
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.href = canonicalUrl;
    const descEl = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (descEl) descEl.content = meta.description;
    const ogTitleEl = document.querySelector<HTMLMetaElement>('meta[property="og:title"]');
    if (ogTitleEl) ogTitleEl.content = meta.title;
    const ogDescEl = document.querySelector<HTMLMetaElement>('meta[property="og:description"]');
    if (ogDescEl) ogDescEl.content = meta.description;
    const ogUrlEl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    if (ogUrlEl) ogUrlEl.content = canonicalUrl;
  }, [activePage]);

  useEffect(() => {
    const onPopState = () => {
      setActivePage(getPageFromPathname(window.location.pathname));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigateToPage = (page: CompanyPageId, anchorId?: string) => {
    setActivePage(page);
    setMobileNavOpen(false);
    const targetPath = PAGE_SEO_META[page].path;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, "", targetPath);
    }
    if (anchorId) {
      requestAnimationFrame(() => {
        const el = document.getElementById(anchorId);
        if (el) {
          el.scrollIntoView({ behavior: "smooth" });
        } else {
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleInquirySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setInquiryError("");
    if (!inquiryName.trim()) {
      setInquiryError("Please enter your full name.");
      return;
    }
    if (!inquiryEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inquiryEmail.trim())) {
      setInquiryError("Please enter a valid work email address.");
      return;
    }
    if (inquiryNotes.trim().length < 10) {
      setInquiryError("Please include a short summary of your team or deployment question.");
      return;
    }
    setInquirySubmitted(true);
  };

  const renderInteractiveWalkthrough = () => (
    <div
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width) * 100;
        const y = ((e.clientY - rect.top) / rect.height) * 100;
        setSpotlightPos({ x, y, active: true });
      }}
      onMouseLeave={() => setSpotlightPos((p) => ({ ...p, active: false }))}
      className="relative rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden"
    >
      {/* Subtle compositor-safe cursor sheen overlay */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-200"
        style={{
          opacity: spotlightPos.active ? 1 : 0,
          background: `radial-gradient(520px circle at ${spotlightPos.x}% ${spotlightPos.y}%, rgba(99, 102, 241, 0.08), transparent 65%)`,
        }}
      />

      {/* Interactive Studio Window Chrome */}
      <div className="relative px-4 sm:px-6 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-zinc-50/70 dark:bg-zinc-900/50">
        <div className="flex items-center gap-2.5 text-xs text-zinc-600 dark:text-zinc-400">
          <AudioLines className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
            Vinxa Live Studio Preview
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">Q4 Architecture &amp; Security Sync</span>
        </div>

        <div
          role="tablist"
          aria-label="Inspect product workspace views"
          className="flex items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-x-auto"
        >
          {WALKTHROUGH_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={walkthroughTab === tab.id}
              onClick={() => setWalkthroughTab(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                walkthroughTab === tab.id
                  ? "bg-indigo-600 text-white"
                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive Tab Viewport */}
      <div className="relative p-6 lg:p-8 min-h-[290px]">
        {walkthroughTab === "live" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="space-y-1">
                <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                  Real-Time Acoustic Processing
                </p>
                <h3 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                  Browser Tab Audio or Local Microphone
                </h3>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Voice activity gating filters silence before streaming spoken segments over a verified WebSocket session.
                </p>
              </div>

              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-800 dark:text-zinc-200">
                    Input Level Monitor
                  </span>
                  <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    16 kHz · Tab Audio
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  className="h-12 flex items-end gap-1.5 px-1 overflow-hidden"
                >
                  {[
                    0.45, 0.72, 0.92, 0.56, 0.84, 0.98, 0.65, 0.42, 0.76, 0.88, 0.54, 0.94,
                    0.68, 0.48, 0.82, 0.61, 0.9, 0.52,
                  ].map((h, i) => (
                    <span
                      key={i}
                      style={{
                        height: `${Math.round(h * 100)}%`,
                        animationDelay: `${(i % 6) * 140}ms`,
                      }}
                      className="flex-1 rounded-xs bg-indigo-600/80 dark:bg-indigo-400/80 vinxa-wave-bar"
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-4 space-y-3.5">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400 border-b border-zinc-200 dark:border-zinc-800 pb-2.5">
                <span>Live Transcript Stream</span>
                <span className="font-mono tabular-nums">3 active speakers</span>
              </div>

              <div className="space-y-3 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                      Neha Verma
                    </span>
                    <span className="font-mono tabular-nums text-zinc-400">04:12</span>
                  </div>
                  <p className="text-zinc-700 dark:text-zinc-300 leading-relaxed">
                    Let us lock Firestore owner isolation rules before pushing the Friday build.
                  </p>
                </div>

                <div className="pt-2.5 border-t border-zinc-200/80 dark:border-zinc-800/80 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                      Arjun Rao · Highlighted Moment
                    </span>
                    <span className="font-mono tabular-nums text-zinc-400">04:39</span>
                  </div>
                  <p className="text-zinc-700 dark:text-zinc-300 leading-relaxed">
                    Confirmed: all meeting audio recordings route to private per-user Storage paths with single-click link revocation.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {walkthroughTab === "speakers" && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            <div className="md:col-span-5 space-y-3">
              <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                Diarization &amp; Inline Correction
              </p>
              <h3 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                Rename any speaker once—or across the full call
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Click any detected speaker tag inside the studio or review screen to reassign a single turn or update every occurrence across the transcript and participant roster.
              </p>
              <div className="pt-2 space-y-1.5 text-xs text-zinc-700 dark:text-zinc-300">
                <div className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Automatic speaker list indexing</span>
                </div>
                <div className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Speaker-wise grouped transcript view</span>
                </div>
                <div className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Manual timestamped note insertion</span>
                </div>
              </div>
            </div>

            <div className="md:col-span-7 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-4 divide-y divide-zinc-200 dark:divide-zinc-800 text-xs">
              {[
                { name: "Speaker 1 → Maya Nair", turns: "14 turns", time: "00:18 – 08:40" },
                { name: "Speaker 2 → Rohan Kulkarni", turns: "11 turns", time: "01:05 – 09:12" },
                { name: "Speaker 3 → Elena Brooks", turns: "8 turns", time: "03:22 – 10:04" },
              ].map((row) => (
                <div
                  key={row.name}
                  className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
                >
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                    {row.name}
                  </span>
                  <div className="flex items-center gap-3 font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    <span>{row.turns}</span>
                    <span aria-hidden="true">·</span>
                    <span>{row.time}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {walkthroughTab === "summary" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-4 space-y-3">
              <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Confirmed Decisions
              </p>
              <ol className="space-y-2 text-xs text-zinc-700 dark:text-zinc-300">
                <li className="flex items-start gap-2">
                  <span className="font-mono tabular-nums text-zinc-400">01.</span>
                  <span>Use Browser Tab Audio as primary source for remote engineering standups.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-mono tabular-nums text-zinc-400">02.</span>
                  <span>Require explicit owner assignment on all post-release verification tasks.</span>
                </li>
              </ol>
            </div>

            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-4 space-y-3">
              <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Extracted Action Items
              </p>
              <div className="space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-zinc-900 dark:text-zinc-100">
                      Publish A4 PDF summary for leadership sync
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      @Maya Nair · Due Friday
                    </p>
                  </div>
                  <span className="font-mono tabular-nums text-[11px] text-indigo-600 dark:text-indigo-400 shrink-0">
                    Open
                  </span>
                </div>
                <div className="pt-2.5 border-t border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-zinc-900 dark:text-zinc-100">
                      Revoke external read-only share link post-review
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      @Rohan Kulkarni · Due Monday
                    </p>
                  </div>
                  <span className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                    Completed
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {walkthroughTab === "search" && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            <div className="md:col-span-5 space-y-3">
              <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                Cross-Meeting Retrieval
              </p>
              <h3 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                Every answer cites the exact meeting and date
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Ask questions across your saved meeting archive or run keyword searches across summaries, decisions, tasks, and full transcripts.
              </p>
            </div>
            <div className="md:col-span-7 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-4 space-y-3">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Archive Question
              </p>
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                &ldquo;What authentication and storage rules were approved for external sharing?&rdquo;
              </p>
              <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed space-y-1.5">
                <p>
                  Share links generate cryptographic read-only tokens scoped to a single snapshot, while private recordings remain owner-locked in Storage.
                </p>
                <p className="text-[11px] font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                  Source: Architecture &amp; Security Sync · Nov 28 · 04:39
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 selection:bg-indigo-600 selection:text-white">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 border-b border-zinc-200/80 dark:border-zinc-800/80 bg-zinc-50/90 dark:bg-[#09090B]/90 backdrop-blur-md">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => navigateToPage("overview")}
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap shrink-0 text-left"
          >
            <BrandMark className="w-7 h-7 shrink-0" />
            <span>Vinxa Live</span>
          </button>

          {/* Zone 2: 5 concise single-line text links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-600 dark:text-zinc-400"
          >
            <button
              type="button"
              onClick={() => navigateToPage("overview")}
              className={`hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
                activePage === "overview"
                  ? "text-zinc-900 dark:text-zinc-100 underline underline-offset-4"
                  : ""
              }`}
            >
              Overview
            </button>
            <button
              type="button"
              onClick={() => navigateToPage("product")}
              className={`hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
                activePage === "product"
                  ? "text-zinc-900 dark:text-zinc-100 underline underline-offset-4"
                  : ""
              }`}
            >
              Product
            </button>
            <button
              type="button"
              onClick={() => navigateToPage("security")}
              className={`hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
                activePage === "security"
                  ? "text-zinc-900 dark:text-zinc-100 underline underline-offset-4"
                  : ""
              }`}
            >
              Security
            </button>
            <button
              type="button"
              onClick={() => navigateToPage("company")}
              className={`hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
                activePage === "company"
                  ? "text-zinc-900 dark:text-zinc-100 underline underline-offset-4"
                  : ""
              }`}
            >
              Company
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth("login")}
              className="hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Sign In
            </button>
          </nav>

          {/* Zone 3: 1 Primary CTA (+ mobile drawer toggle on < md) */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenAuth("signup")}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
            >
              Get Started
            </button>
            <button
              type="button"
              onClick={() => setMobileNavOpen(!mobileNavOpen)}
              className="md:hidden p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300"
              aria-label={mobileNavOpen ? "Close navigation menu" : "Open navigation menu"}
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Panel */}
        {mobileNavOpen && (
          <div className="md:hidden border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0D0D10] px-6 py-3 space-y-1">
            {(
              [
                { id: "overview", label: "Overview" },
                { id: "product", label: "Product" },
                { id: "security", label: "Security" },
                { id: "company", label: "Company" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateToPage(item.id)}
                className={`w-full min-h-[44px] px-3 rounded-lg text-left text-sm font-medium ${
                  activePage === item.id
                    ? "bg-zinc-200/70 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                    : "text-zinc-600 dark:text-zinc-400"
                }`}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                onOpenAuth("login");
              }}
              className="w-full min-h-[44px] px-3 rounded-lg text-left text-sm font-medium text-indigo-600 dark:text-indigo-400"
            >
              Sign In
            </button>
          </div>
        )}
      </header>

      <main id="top">
        {/* ================================================================= */}
        {/* PAGE 1: COMPANY PRODUCT OVERVIEW PAGE                              */}
        {/* ================================================================= */}
        {activePage === "overview" && (
          <>
            {/* Hero Split with subtle architectural grid backdrop */}
            <section className="relative vinxa-hero-grid border-b border-zinc-200/80 dark:border-zinc-800/80">
              <div className="max-w-[1200px] mx-auto px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
                  <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      <span>Vinxa Live by EVOCS</span>
                      <span aria-hidden="true">·</span>
                      <span>Real-Time Transcription</span>
                      <span aria-hidden="true">·</span>
                      <span>Private Cloud Archive</span>
                    </div>

                    <h1
                      className="font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-[1.08]"
                      style={{
                        fontSize: "clamp(2.25rem, 4vw, 3.5rem)",
                        textWrap: "balance",
                      }}
                    >
                      Every live conversation turned into verifiable decisions.
                    </h1>

                    <p className="text-base leading-relaxed text-zinc-600 dark:text-zinc-400 max-w-xl">
                      Capture browser meeting tabs or room microphones with explicit consent, identify every speaker in real time, and organize decisions and action items inside your isolated team workspace.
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
                        onClick={() => navigateToPage("product")}
                        className="text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
                      >
                        Explore product architecture
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-6">
                    <div className="relative h-full min-h-[280px] lg:min-h-[390px] rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-zinc-200 dark:bg-zinc-900 vinxa-card-lift">
                      {!heroImgFailed ? (
                        <img
                          src="/src/assets/images/hero_meeting_workspace_1796294896727.jpg"
                          alt="Team meeting inside modern office studio with laptops and conference audio equipment"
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
                          Unified Studio · Speaker Diarization · Grounded Action Items
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 4-Column Full-Width Grounded Specification Strip */}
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
                      Browser meeting tab audio and local microphones
                    </p>
                  </div>
                  <div className="p-5">
                    <p className="font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                      PDF &amp; MD
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                      Structured report export plus private audio replay
                    </p>
                  </div>
                  <div className="p-5">
                    <p className="font-mono tabular-nums text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
                      Isolated
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                      Per-user Firestore records &amp; owner-locked Storage
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {/* Interactive Product Walkthrough Section */}
            <section className="py-16 lg:py-20 bg-zinc-50 dark:bg-[#09090B]">
              <RevealBlock className="max-w-[1200px] mx-auto px-6 space-y-8">
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                  <div className="max-w-2xl space-y-2.5">
                    <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                      Interactive Workspace Preview
                    </p>
                    <h2
                      className="text-2xl lg:text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
                      style={{ textWrap: "balance" }}
                    >
                      Inspect the Live Meeting Studio before creating an account.
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateToPage("product")}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    <span>View full capture specifications</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {renderInteractiveWalkthrough()}
              </RevealBlock>
            </section>

            {/* Complete Features Section (Interactive Filterable Grid) */}
            <section
              id="features"
              className="border-t border-zinc-200 dark:border-zinc-800/80 py-16 lg:py-20 bg-white dark:bg-[#0D0D10]"
            >
              <RevealBlock className="max-w-[1200px] mx-auto px-6 space-y-10">
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                  <div className="max-w-2xl space-y-3">
                    <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                      Complete Platform Capabilities
                    </p>
                    <h2
                      className="text-2xl lg:text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
                      style={{ textWrap: "balance" }}
                    >
                      Every capability built inside your Vinxa Live workspace.
                    </h2>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      Filter across capture pipelines, speaker intelligence, archive organization, and account security controls.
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
                        className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#111114] hover:border-indigo-500/40 p-6 flex flex-col justify-between gap-5 vinxa-card-lift"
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
              </RevealBlock>
            </section>

            {/* Core Capabilities Asymmetric Bento Showcase */}
            <section
              id="capabilities"
              className="border-t border-zinc-200 dark:border-zinc-800/80 py-16 lg:py-20"
            >
              <RevealBlock className="max-w-[1200px] mx-auto px-6 space-y-10">
                <div className="max-w-2xl space-y-3">
                  <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                    Workspace Architecture
                  </p>
                  <h2
                    className="text-2xl lg:text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
                    style={{ textWrap: "balance" }}
                  >
                    Designed around live rooms, fast review, and reliable records.
                  </h2>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Replace fragmented manual notes with speaker-attributed transcripts, confirmed decisions, and assigned follow-ups stored safely under your account.
                  </p>
                </div>

                {/* Asymmetric Bento Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  {/* Card 01 (col-span-2) */}
                  <div className="lg:col-span-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden grid grid-cols-1 md:grid-cols-12 vinxa-card-lift">
                    <div className="md:col-span-6 p-6 lg:p-7 flex flex-col justify-between space-y-6">
                      <div className="space-y-3">
                        <p className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                          01. Live Conference Studio
                        </p>
                        <h3 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">
                          Capture in-room microphones or browser calls
                        </h3>
                        <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                          Choose Browser Tab Audio for Google Meet, Zoom Web, and Teams calls, or pick a specific room microphone. Both feed the unified 3-panel Live Meeting Studio.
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
                          alt="Studio desktop microphone and audio spectrum monitor"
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
                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-6 lg:p-7 flex flex-col justify-between space-y-6 vinxa-card-lift">
                    <div className="space-y-3">
                      <p className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                        02. Speaker Attribution
                      </p>
                      <h3 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">
                        Inline speaker naming and clean timestamps
                      </h3>
                      <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                        Every utterance is tagged with a timestamp and participant name. Rename speakers inline across one turn or the entire meeting.
                      </p>
                    </div>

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
                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-6 lg:p-7 space-y-4 vinxa-card-lift">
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
                      Download structured meeting briefs as formatted PDFs or Markdown documents, replay private meeting audio, or copy a revocable read-only link.
                    </p>
                  </div>

                  {/* Card 04 (col-span-2) */}
                  <div className="lg:col-span-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-6 lg:p-7 flex flex-col justify-between space-y-6 vinxa-card-lift">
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
                          Query your entire saved meeting archive to locate past decisions, open deliverables, or exact quotes with cited meeting dates and titles.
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
                          Cited from Architecture &amp; Product Sync · Approved email and Google account authentication with cloud transcript persistence.
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </RevealBlock>
            </section>

            {/* Workflow Section */}
            <section
              id="workflow"
              className="border-t border-zinc-200 dark:border-zinc-800/80 py-16 lg:py-20 bg-white dark:bg-[#0D0D10]"
            >
              <RevealBlock className="max-w-[1200px] mx-auto px-6 space-y-10">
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
                      Create your private workspace with email or Google Sign-In, name your meeting, and pick Browser Tab Audio or Microphone capture with explicit permission consent.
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
                      Watch real-time diarized transcription, rename speakers inline, highlight pivotal moments, review emerging decisions, and stop when ready.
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
                      Review your executive summary and decisions, check off assigned action items across meetings, replay saved audio, or export PDF and Markdown reports.
                    </p>
                  </div>
                </div>
              </RevealBlock>
            </section>

            {/* Security & Conversion CTA Section */}
            <section
              id="security"
              className="border-t border-zinc-200 dark:border-zinc-800/80 py-16 lg:py-20"
            >
              <RevealBlock className="max-w-[1200px] mx-auto px-6">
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
                      Your meetings, audio recordings, transcripts, and action items remain isolated to your authenticated account with consent-first capture and full export or delete controls.
                    </p>
                    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs text-zinc-700 dark:text-zinc-300">
                      <li className="flex items-center gap-2">
                        <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <span>Email, Google &amp; password reset auth</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <span>Owner-locked Firestore &amp; Storage</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <span>Instant PDF, Markdown &amp; JSON export</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <span>Revocable read-only share links</span>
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
                      onClick={() => navigateToPage("security")}
                      className="w-full sm:w-auto lg:w-64 inline-flex items-center justify-center px-6 py-3 text-sm font-medium text-zinc-800 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg transition-colors whitespace-nowrap"
                    >
                      Read Security Architecture
                    </button>
                  </div>
                </div>
              </RevealBlock>
            </section>
          </>
        )}

        {/* ================================================================= */}
        {/* PAGE 2: DEDICATED PRODUCT & CAPTURE SPECIFICATIONS PAGE           */}
        {/* ================================================================= */}
        {activePage === "product" && (
          <div className="max-w-[1200px] mx-auto px-6 py-12 lg:py-16 space-y-16">
            <section className="space-y-6">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <span>Vinxa Live Product</span>
                <span aria-hidden="true">·</span>
                <span>Meeting Intelligence Specification</span>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
                <div className="lg:col-span-8 space-y-4">
                  <h1
                    className="font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-[1.08]"
                    style={{
                      fontSize: "clamp(2rem, 3.6vw, 3.1rem)",
                      textWrap: "balance",
                    }}
                  >
                    One meeting studio built for both online calls and in-person rooms.
                  </h1>
                  <p className="text-base text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-2xl">
                    Every capture path converges into the same low-latency studio, real-time transcription pipeline, post-meeting intelligence report, and searchable archive.
                  </p>
                </div>
                <div className="lg:col-span-4 flex lg:justify-end">
                  <button
                    type="button"
                    onClick={() => onOpenAuth("signup")}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <span>Launch Workspace</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </section>

            {/* Capture Methods Comparison */}
            <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-7 space-y-5 vinxa-card-lift">
                <div className="flex items-center justify-between">
                  <span className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                    Capture Mode A · Remote Browser Meetings
                  </span>
                  <Monitor className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                </div>
                <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">
                  Browser Tab Audio Recording
                </h2>
                <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Capture clean audio directly from Google Meet, Zoom Web, or Microsoft Teams Web without installing desktop bots or virtual drivers.
                </p>
                <ol className="space-y-2.5 text-xs text-zinc-700 dark:text-zinc-300 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                  <li>01. Keep your active meeting open in another browser tab.</li>
                  <li>02. Select &ldquo;Record Browser Tab&rdquo; and allow audio sharing in the browser prompt.</li>
                  <li>03. Vinxa extracts audio tracks only, monitors share status, and streams speech live.</li>
                </ol>
              </div>

              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-7 space-y-5 vinxa-card-lift">
                <div className="flex items-center justify-between">
                  <span className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                    Capture Mode B · Physical &amp; Local Rooms
                  </span>
                  <Mic className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                </div>
                <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">
                  Microphone Recording
                </h2>
                <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Built for physical conference rooms, interviews, classroom lectures, and 1:1 conversations using any connected audio input device.
                </p>
                <ol className="space-y-2.5 text-xs text-zinc-700 dark:text-zinc-300 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                  <li>01. Grant microphone consent and pick your preferred hardware device.</li>
                  <li>02. Confirm real-time voice detection with the acoustic spectrum bar.</li>
                  <li>03. Pause, resume, mute, or bookmark important moments at any time.</li>
                </ol>
              </div>
            </section>

            {/* Interactive Studio Walkthrough */}
            <section className="space-y-6">
              <div className="space-y-2">
                <h2 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
                  Interactive Studio Walkthrough
                </h2>
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  Explore how live capture, speaker labeling, summaries, and archive Q&amp;A connect inside one workflow.
                </p>
              </div>
              {renderInteractiveWalkthrough()}
            </section>
          </div>
        )}

        {/* ================================================================= */}
        {/* PAGE 3: SECURITY, PRIVACY & ARCHITECTURE PAGE                     */}
        {/* ================================================================= */}
        {activePage === "security" && (
          <div className="max-w-[1200px] mx-auto px-6 py-12 lg:py-16 space-y-14">
            <section className="space-y-4 max-w-3xl">
              <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">
                <Lock className="w-4 h-4" />
                <span>Security &amp; Data Governance</span>
              </div>
              <h1
                className="font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-[1.08]"
                style={{
                  fontSize: "clamp(2rem, 3.6vw, 3.1rem)",
                  textWrap: "balance",
                }}
              >
                Account isolation and consent-first audio capture by design.
              </h1>
              <p className="text-base text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Every stage of Vinxa Live—from browser audio capture to WebSocket streaming, Firestore document storage, and external link sharing—is enforced at both the application and rule layers.
              </p>
            </section>

            {/* 4 Pillars */}
            <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {[
                {
                  icon: Mic,
                  num: "01",
                  title: "Explicit Participant Consent",
                  body: "Audio recording never begins silently in the background. Every session requires explicit browser tab or microphone permission and displays an active capture state indicator.",
                },
                {
                  icon: KeyRound,
                  num: "02",
                  title: "Verified Authentication & Tokens",
                  body: "Users authenticate via Firebase Email/Password, Google Sign-In, or email Password Reset. Backend API routes and WebSocket capture rooms validate signed Bearer ID tokens.",
                },
                {
                  icon: Database,
                  num: "03",
                  title: "Owner-Locked Cloud Storage",
                  body: "Meeting records, large transcript segments, and recorded audio blobs are stored under user-scoped paths guarded by strict Firestore and Storage security rules.",
                },
                {
                  icon: Share2,
                  num: "04",
                  title: "Controlled Sharing & Full Deletion",
                  body: "External sharing is opt-in per meeting using random 16+ character tokens with collection listing blocked. Links can be revoked instantly, and full archive JSON export or deletion is one click.",
                },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.num}
                    className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-7 space-y-3 vinxa-card-lift"
                  >
                    <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                      <span className="font-mono tabular-nums">{card.num}</span>
                      <Icon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    </div>
                    <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                      {card.title}
                    </h2>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      {card.body}
                    </p>
                  </div>
                );
              })}
            </section>

            {/* Technical Control Matrix Table */}
            <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden">
              <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800">
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Security Control Summary
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 text-zinc-500 dark:text-zinc-400">
                      <th className="py-3 px-6 font-medium">Layer</th>
                      <th className="py-3 px-6 font-medium">Mechanism</th>
                      <th className="py-3 px-6 font-medium">Guarantee</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                    {SECURITY_ARCHITECTURE_ROWS.map((row) => (
                      <tr key={row.layer} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40">
                        <td className="py-3.5 px-6 font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          {row.layer}
                        </td>
                        <td className="py-3.5 px-6 text-zinc-600 dark:text-zinc-300">
                          {row.mechanism}
                        </td>
                        <td className="py-3.5 px-6 text-zinc-600 dark:text-zinc-400">
                          {row.guarantee}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* ================================================================= */}
        {/* PAGE 4: COMPANY, FAQ & VALIDATED CONTACT PAGE                     */}
        {/* ================================================================= */}
        {activePage === "company" && (
          <div className="max-w-[1200px] mx-auto px-6 py-12 lg:py-16 space-y-16">
            {/* Company Hero + Bespoke Editorial Photo */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-center space-y-5">
                <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">
                  <Building2 className="w-4 h-4" />
                  <span>About EVOCS · Vinxa Live</span>
                </div>
                <h1
                  className="font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-[1.08]"
                  style={{
                    fontSize: "clamp(2rem, 3.6vw, 3.1rem)",
                    textWrap: "balance",
                  }}
                >
                  Focused meeting intelligence without workspace bloat.
                </h1>
                <p className="text-base text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Vinxa Live is the dedicated meeting intelligence layer within the EVOCS platform. Instead of bundling a cluttered CRM or project tracker, we focus on making live audio capture, speaker attribution, grounded summaries, and searchable meeting notes dependable every day.
                </p>
                <div className="grid grid-cols-3 gap-4 pt-3 border-t border-zinc-200 dark:border-zinc-800">
                  <div>
                    <p className="font-mono tabular-nums text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                      EVOCS
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Engineering organization
                    </p>
                  </div>
                  <div>
                    <p className="font-mono tabular-nums text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                      Web Track
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Browser-native studio
                    </p>
                  </div>
                  <div>
                    <p className="font-mono tabular-nums text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                      Cloud Sync
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Private Firebase storage
                    </p>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6">
                <div className="relative h-full min-h-[260px] lg:min-h-[360px] rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-zinc-200 dark:bg-zinc-900">
                  {!companyImgFailed ? (
                    <img
                      src="/src/assets/images/company_collaboration_room_1796306622454.jpg"
                      alt="Modern studio office collaboration conference room with glass acoustic walls"
                      referrerPolicy="no-referrer"
                      onError={() => setCompanyImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
                      <Building2 className="w-10 h-10 text-indigo-600 dark:text-indigo-400 mb-3" />
                      <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        EVOCS · Vinxa Live
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Interactive FAQ Accordion + Validated Contact Form */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
              {/* FAQ Accordion */}
              <div className="lg:col-span-7 space-y-4">
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                    Technical FAQ
                  </p>
                  <h2 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
                    Common questions about deployment and daily use
                  </h2>
                </div>

                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] divide-y divide-zinc-200 dark:divide-zinc-800">
                  {FAQ_ITEMS.map((item, idx) => {
                    const isOpen = openFaqIndex === idx;
                    return (
                      <div key={item.q}>
                        <button
                          type="button"
                          onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                          aria-expanded={isOpen}
                          className="w-full px-6 py-4 text-left flex items-center justify-between gap-4 hover:bg-zinc-50 dark:hover:bg-zinc-900/40 transition-colors"
                        >
                          <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            {item.q}
                          </span>
                          <ChevronDown
                            className={`w-4 h-4 text-zinc-500 shrink-0 transition-transform duration-200 ${
                              isOpen ? "rotate-180" : ""
                            }`}
                          />
                        </button>
                        {isOpen && (
                          <div className="px-6 pb-5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                            {item.a}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Validated Team Contact Form */}
              <div className="lg:col-span-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-7 space-y-5">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                    Contact &amp; Team Access
                  </p>
                  <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                    Ask our product engineering team
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Questions about workspace rollout, security reviews, or custom deployments.
                  </p>
                </div>

                {inquirySubmitted ? (
                  <div className="p-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Inquiry recorded for {inquiryName}</span>
                    </div>
                    <p className="text-xs text-emerald-700/90 dark:text-emerald-300/90 leading-relaxed">
                      We logged your message for {inquiryEmail}. You can also create a workspace account immediately to test live capture right away.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setInquirySubmitted(false);
                        setInquiryName("");
                        setInquiryEmail("");
                        setInquiryCompany("");
                        setInquiryNotes("");
                      }}
                      className="text-xs font-medium text-emerald-700 dark:text-emerald-300 underline underline-offset-4"
                    >
                      Send another message
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleInquirySubmit} className="space-y-3.5" noValidate>
                    {inquiryError && (
                      <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{inquiryError}</span>
                      </div>
                    )}

                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Full Name
                      </label>
                      <input
                        type="text"
                        value={inquiryName}
                        onChange={(e) => setInquiryName(e.target.value)}
                        placeholder="Alex Morgan"
                        className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Work Email
                      </label>
                      <input
                        type="email"
                        value={inquiryEmail}
                        onChange={(e) => setInquiryEmail(e.target.value)}
                        placeholder="alex@company.com"
                        className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Organization (optional)
                      </label>
                      <input
                        type="text"
                        value={inquiryCompany}
                        onChange={(e) => setInquiryCompany(e.target.value)}
                        placeholder="Northstar Systems"
                        className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Message
                      </label>
                      <textarea
                        rows={3}
                        value={inquiryNotes}
                        onChange={(e) => setInquiryNotes(e.target.value)}
                        placeholder="Tell us about your team's meeting workflow or security questions..."
                        className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
                      />
                    </div>

                    <button
                      type="submit"
                      className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-lg text-xs transition-colors"
                    >
                      Submit Inquiry
                    </button>
                  </form>
                )}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Structured Quiet Company Footer */}
      <footer className="border-t border-zinc-200 dark:border-zinc-800/80 py-12 bg-white dark:bg-[#0D0D10]">
        <div className="max-w-[1200px] mx-auto px-6 space-y-10">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
            <div className="md:col-span-5 space-y-3">
              <div className="flex items-center gap-2.5">
                <BrandMark className="w-6 h-6 shrink-0" />
                <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                  Vinxa Live
                </span>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed max-w-sm">
                Meeting intelligence by EVOCS. Real-time browser tab and microphone capture, speaker attribution, grounded decisions, and private cloud records.
              </p>
            </div>

            <div className="md:col-span-2 space-y-2.5 text-xs">
              <p className="font-semibold text-zinc-900 dark:text-zinc-100">Product</p>
              <ul className="space-y-2 text-zinc-500 dark:text-zinc-400">
                <li>
                  <button
                    type="button"
                    onClick={() => navigateToPage("overview")}
                    className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                  >
                    Overview
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => navigateToPage("product")}
                    className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                  >
                    Capture &amp; Studio
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => navigateToPage("overview", "features")}
                    className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                  >
                    All Features
                  </button>
                </li>
              </ul>
            </div>

            <div className="md:col-span-2 space-y-2.5 text-xs">
              <p className="font-semibold text-zinc-900 dark:text-zinc-100">Trust</p>
              <ul className="space-y-2 text-zinc-500 dark:text-zinc-400">
                <li>
                  <button
                    type="button"
                    onClick={() => navigateToPage("security")}
                    className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                  >
                    Security Architecture
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => navigateToPage("overview", "workflow")}
                    className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                  >
                    3-Step Workflow
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => navigateToPage("company")}
                    className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                  >
                    FAQ &amp; Compliance
                  </button>
                </li>
              </ul>
            </div>

            <div className="md:col-span-3 space-y-2.5 text-xs">
              <p className="font-semibold text-zinc-900 dark:text-zinc-100">Company &amp; Access</p>
              <ul className="space-y-2 text-zinc-500 dark:text-zinc-400">
                <li>
                  <button
                    type="button"
                    onClick={() => navigateToPage("company")}
                    className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                  >
                    About EVOCS &amp; Contact
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onOpenAuth("login")}
                    className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                  >
                    Sign In to Workspace
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onOpenAuth("signup")}
                    className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                  >
                    Create Account
                  </button>
                </li>
              </ul>
            </div>
          </div>

          <div className="pt-6 border-t border-zinc-200 dark:border-zinc-800/80 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500 dark:text-zinc-400">
            <p>© {new Date().getFullYear()} EVOCS · Vinxa Live. All rights reserved.</p>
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
