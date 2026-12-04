import http from "http";
import fs from "fs/promises";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { WebSocketServer } from "ws";
import type { MeetingRecord } from "./src/types/meeting";
import type { SubAdminPermission } from "./src/types/admin";
import {
  askAcrossMeetings,
  mergeMeetingArchives,
  type SavedMeeting,
} from "./server/askMeetingsService";
import {
  attachMeetingCaptureWebSocket,
  extractGeminiErrorMessage,
  generateFinalMeetingReport,
  generateLiveIntelligenceForTranscript,
  getServerGenAIClient,
  identifyTabParticipantsFromImage,
  transcribeDiarizedHttpSegment,
} from "./server/meetingCaptureService";
import {
  appendAuditLogServer,
  appointSubAdminServer,
  bootstrapAdminStateServer,
  checkAdminAuthorizationServer,
  clearAuditLogsServer,
  deletePlatformUserServer,
  listAdminUsersServer,
  listAuditLogsServer,
  listSubAdminsServer,
  resetUserTokensUsedServer,
  revokeSubAdminServer,
  setUserBanStatusServer,
  updateAllUsersAiLimitServer,
  updateUserAiLimitServer,
} from "./server/adminPersistence";
import {
  deleteAllMeetingsForUser,
  deleteMeetingPermanently,
  enableShareForMeeting,
  finalizeRoomRedirectForUser,
  getMeetingForUser,
  getSharedMeetingByToken,
  listMeetingsForUser,
  listSharedMeetingsForUser,
  revokeShareForMeeting,
  searchMeetingsForUser,
  syncMeetingsForUser,
  verifyFirebaseBearerToken,
} from "./server/meetingsStore";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface AuthenticatedRequest extends Request {
  authUser?: { uid: string; email: string };
}

type TokenVerifier = (
  authHeader: string | undefined
) => Promise<{ uid: string; email: string } | null>;

function createRequireAuth(verifier: TokenVerifier = verifyFirebaseBearerToken) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const identity = await verifier(req.headers.authorization);
    if (!identity) {
      return res.status(401).json({ error: "Authentication required." });
    }
    req.authUser = identity;
    return next();
  };
}

interface RateBucket {
  count: number;
  resetAtMs: number;
}

function createRateLimiter(options: {
  windowMs: number;
  max: number;
  message: string;
}) {
  const buckets = new Map<string, RateBucket>();
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const key =
      req.authUser?.uid ||
      (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
      req.ip ||
      "anonymous";
    const now = Date.now();
    const existing = buckets.get(key);

    if (!existing || existing.resetAtMs <= now) {
      buckets.set(key, { count: 1, resetAtMs: now + options.windowMs });
      if (buckets.size > 2000) {
        for (const [k, v] of buckets.entries()) {
          if (v.resetAtMs <= now) buckets.delete(k);
        }
      }
      return next();
    }

    if (existing.count >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      return res.status(429).json({ error: options.message });
    }

    existing.count += 1;
    return next();
  };
}

function resolvePublicOrigin(req: Request): string {
  const forwardedProto = (req.headers["x-forwarded-proto"] as string)
    ?.split(",")[0]
    ?.trim();
  const forwardedHost = (req.headers["x-forwarded-host"] as string)
    ?.split(",")[0]
    ?.trim();
  const host = forwardedHost || req.get("host") || "";
  if (host && !host.startsWith("localhost") && !host.startsWith("127.0.0.1")) {
    const protocol = forwardedProto || req.protocol || "https";
    return `${protocol}://${host}`;
  }
  const configured = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  const protocol = forwardedProto || req.protocol || "http";
  return `${protocol}://${host || "localhost:3000"}`;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function injectSeoMeta(
  html: string,
  origin: string,
  requestPath: string,
  options?: { sharedMeeting?: MeetingRecord | null; isSharedRoute?: boolean }
): string {
  const normalizedPath = requestPath.startsWith("/") ? requestPath : `/${requestPath}`;
  const canonicalUrl = `${origin}${normalizedPath}`;
  const ogImageUrl = `${origin}/og-preview.jpg`;
  const logoUrl = `${origin}/logo-512.png`;

  let output = html
    .replace(
      /<!--\s*canonical-url-placeholder\s*-->|<link rel="canonical" href="[^"]*"\s*\/?>/i,
      `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />`
    )
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />`)
    .replace(/<meta property="og:image" content="[^"]*"\s*\/?>/i, `<meta property="og:image" content="${escapeHtmlAttr(ogImageUrl)}" />`)
    .replace(/<meta property="og:image:secure_url" content="[^"]*"\s*\/?>/i, `<meta property="og:image:secure_url" content="${escapeHtmlAttr(ogImageUrl)}" />`)
    .replace(/<meta property="og:logo" content="[^"]*"\s*\/?>/i, `<meta property="og:logo" content="${escapeHtmlAttr(logoUrl)}" />`)
    .replace(/<meta name="twitter:image" content="[^"]*"\s*\/?>/i, `<meta name="twitter:image" content="${escapeHtmlAttr(ogImageUrl)}" />`)
    .replace(/"url":\s*"\/"/g, `"url": ${JSON.stringify(origin + "/")}`)
    .replace(/"image":\s*"\/og-preview\.jpg"/g, `"image": ${JSON.stringify(ogImageUrl)}`)
    .replace(/"screenshot":\s*"\/og-preview\.jpg"/g, `"screenshot": ${JSON.stringify(ogImageUrl)}`)
    .replace(/"logo":\s*"\/logo-512\.png"/g, `"logo": ${JSON.stringify(logoUrl)}`);

  let pageTitle = "Vinxa Live — AI Meeting Capture, Notes & Transcripts";
  let pageDescription =
    "AI-powered online live meetings, audio capture, real-time transcription, speaker identification, and automated meeting intelligence.";

  if (options?.isSharedRoute) {
    const m = options.sharedMeeting;
    if (m) {
      pageTitle = `${truncateText(m.title || "Shared Meeting Notes", 44)} — Vinxa Live`;
      const summaryExcerpt = m.summary
        ? truncateText(m.summary, 155)
        : `Shared meeting report (${m.duration}, ${m.participants.length} speakers) captured with Vinxa Live.`;
      pageDescription = summaryExcerpt;
    } else {
      pageTitle = "Shared Meeting Notes — Vinxa Live";
      pageDescription =
        "View structured meeting summaries, key decisions, action items, and speaker-attributed transcripts captured with Vinxa Live.";
    }
    output = output.replace(
      /<meta property="og:type" content="[^"]*"\s*\/?>/i,
      `<meta property="og:type" content="article" />`
    );
  } else if (normalizedPath === "/product") {
    pageTitle = "Product & Live Studio — Vinxa Live";
    pageDescription =
      "Explore browser tab audio capture, microphone recording, real-time speaker attribution, and automated meeting notes in Vinxa Live.";
  } else if (normalizedPath === "/security") {
    pageTitle = "Security & Data Architecture — Vinxa Live";
    pageDescription =
      "Learn how Vinxa Live protects meeting transcripts, audio recordings, and shared links with per-user authentication and isolated storage.";
  } else if (normalizedPath === "/company") {
    pageTitle = "About Vinxa & FAQ — Vinxa Live";
    pageDescription =
      "Learn about Vinxa Live, read answers to common capture questions, or send a team inquiry.";
  }

  const safeTitle = escapeHtmlAttr(pageTitle);
  const safeDesc = escapeHtmlAttr(pageDescription);

  output = output
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${safeDesc}" />`)
    .replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${safeTitle}" />`)
    .replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${safeDesc}" />`)
    .replace(/<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${safeTitle}" />`)
    .replace(/<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${safeDesc}" />`);

  return output;
}

export async function createAppServer(options?: {
  disableVite?: boolean;
  verifyToken?: TokenVerifier;
}) {
  const requireAuth = createRequireAuth(options?.verifyToken || verifyFirebaseBearerToken);
  const app = express();
  app.set("trust proxy", 1);
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws/meeting-capture",
  });
  attachMeetingCaptureWebSocket(wss, options?.verifyToken);

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Permissions-Policy",
      "microphone=(self), display-capture=(self), camera=(), geolocation=()"
    );
    next();
  });

  app.use(express.json({ limit: "25mb" }));

  const meetingsRateLimit = createRateLimiter({
    windowMs: 60_000,
    max: 120,
    message: "Too many meeting requests. Please wait a moment and try again.",
  });

  const aiRateLimit = createRateLimiter({
    windowMs: 60_000,
    max: 90,
    message: "AI request rate limit reached. Please wait a minute before trying again.",
  });

  const sharedRateLimit = createRateLimiter({
    windowMs: 60_000,
    max: 60,
    message: "Too many shared link requests. Please try again shortly.",
  });

  app.use("/api/meetings", meetingsRateLimit);

  // --- Authenticated Meeting Archive, Search, Sharing & Deletion APIs ---

  app.post("/api/meetings/sync", requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser!.uid;
    const incoming = Array.isArray(req.body?.meetings)
      ? req.body.meetings
      : req.body?.meeting
      ? [req.body.meeting]
      : [];
    syncMeetingsForUser(uid, incoming);
    return res.json({ ok: true, count: incoming.length });
  });

  app.get("/api/meetings/search", requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser!.uid;
    const q = String(req.query.q || "");
    const sentiment = String(req.query.sentiment || "All");
    const results = searchMeetingsForUser(uid, q, sentiment);
    return res.json({ results });
  });

  app.get("/api/meetings/shared", requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser!.uid;
    const meetings = listSharedMeetingsForUser(uid);
    return res.json({ meetings });
  });

  app.post("/api/meetings/finalize-room", requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser!.uid;
    const roomId = String(req.body?.roomId || "").trim();
    const meeting = req.body?.meeting as MeetingRecord | undefined;
    if (!meeting?.id) {
      return res.status(400).json({ error: "Meeting payload is required." });
    }
    finalizeRoomRedirectForUser(uid, roomId, meeting);
    return res.json({ ok: true, meeting });
  });

  app.get("/api/meetings/:id", requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser!.uid;
    const { meeting, redirectedMeetingId } = getMeetingForUser(uid, req.params.id);
    if (!meeting) {
      return res.status(404).json({ error: "Meeting record not found." });
    }
    return res.json({ meeting, redirectedMeetingId });
  });

  app.post(
    "/api/meetings/:id/share",
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const uid = req.authUser!.uid;
      const meetingId = req.params.id;
      const result = enableShareForMeeting(uid, meetingId, req.body?.meeting);
      if (!result) {
        return res.status(404).json({ error: "Meeting record not found." });
      }
      return res.json({
        token: result.token,
        sharedAt: result.sharedAt,
        meeting: result.meeting,
      });
    }
  );

  app.delete(
    "/api/meetings/:id/share",
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const uid = req.authUser!.uid;
      const updated = revokeShareForMeeting(uid, req.params.id);
      if (!updated) {
        return res.status(404).json({ error: "Meeting record not found." });
      }
      return res.json({ meeting: updated });
    }
  );

  app.delete("/api/meetings/:id", requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser!.uid;
    const deleted = deleteMeetingPermanently(uid, req.params.id);
    return res.json({ ok: true, deleted });
  });

  app.delete("/api/meetings", requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.authUser!.uid;
    const deletedCount = deleteAllMeetingsForUser(uid);
    return res.json({ ok: true, deletedCount });
  });

  // --- Public Read-Only Shared Meeting Endpoint ---
  app.get("/api/shared/:token", sharedRateLimit, (req, res) => {
    const meeting = getSharedMeetingByToken(req.params.token);
    if (!meeting) {
      return res.status(404).json({
        error:
          "This shared meeting note link is invalid, private, or has been revoked.",
      });
    }
    return res.json({ meeting });
  });

  // --- Authenticated Gemini Meeting Intelligence Endpoints (No Mock Fallbacks) ---

  app.post("/api/gemini/summarize", requireAuth, aiRateLimit, async (req, res) => {
    try {
      const { title, transcript, participants, meetingEndedAtIso, timeZone } = req.body;
      if (!transcript || !Array.isArray(transcript) || transcript.length === 0) {
        return res.status(400).json({ error: "Transcript is empty or missing." });
      }

      const report = await generateFinalMeetingReport({
        title: title || "Untitled Meeting",
        transcript,
        participants: Array.isArray(participants) ? participants : [],
        meetingEndedAtIso: typeof meetingEndedAtIso === "string" ? meetingEndedAtIso : undefined,
        timeZone: typeof timeZone === "string" ? timeZone : undefined,
      });

      return res.json(report);
    } catch (error: any) {
      const info = extractGeminiErrorMessage(error);
      if (info.status === 503) {
        console.warn("Gemini summarize unavailable:", info.message);
      } else {
        console.error("Gemini summarize error:", info.message);
      }
      return res.status(info.status).json({ error: info.message });
    }
  });

  app.post("/api/gemini/qa", requireAuth, aiRateLimit, async (req, res) => {
    try {
      const ai = getServerGenAIClient();
      const { question, transcript, summary } = req.body;

      if (!question || typeof question !== "string" || !question.trim()) {
        return res.status(400).json({ error: "Question is required." });
      }

      const transcriptText = Array.isArray(transcript)
        ? transcript
            .map((item: any) => {
              const orig = String(item?.originalText || item?.text || "").trim();
              const eng = String(item?.englishText || "").trim();
              const lang = item?.detectedLanguage ? ` [${item.detectedLanguage}]` : "";
              const body =
                eng && orig && eng.toLowerCase() !== orig.toLowerCase()
                  ? `${orig} (English translation: ${eng})`
                  : orig;
              return `[${item.timestamp}] ${item.speaker}${lang}: ${body}`;
            })
            .join("\n")
        : "";

      const prompt = `Based strictly on the meeting summary and transcript below, answer the user's question accurately. If the answer is not in the transcript or summary, clearly say so instead of guessing.

Meeting Summary: ${summary || "N/A"}

Transcript:
${transcriptText}

User Question: ${question.trim()}`;

      const qaModels = [
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-4-hydrogen",
      ];
      let response: any;
      for (let i = 0; i < qaModels.length; i++) {
        try {
          const model = qaModels[i];
          response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              systemInstruction:
                "You are a grounded meeting analyst. Never invent facts, owners, deadlines, or decisions unsupported by the provided transcript and summary.",
              ...(model.startsWith("gemini-2.5-flash")
                ? { thinkingConfig: { thinkingBudget: 0 } }
                : model === "gemini-4-hydrogen"
                ? { thinkingConfig: { thinkingLevel: "LOW" as any } }
                : {}),
            },
          });
          break;
        } catch (err: any) {
          const isLast = i === qaModels.length - 1;
          const retryable =
            err?.status === 404 ||
            err?.status === 429 ||
            err?.status === 500 ||
            err?.status === 502 ||
            err?.status === 503 ||
            err?.status === 504;
          if (isLast || !retryable) {
            throw err;
          }
        }
      }

      return res.json({
        answer:
          response.text || "I couldn't find an answer in the meeting transcript.",
      });
    } catch (error: any) {
      const info = extractGeminiErrorMessage(error);
      if (info.status === 503) {
        console.warn("Gemini QA unavailable:", info.message);
      } else {
        console.error("Gemini QA error:", info.message);
      }
      return res.status(info.status).json({ error: info.message });
    }
  });

  app.post("/api/gemini/transcribe", requireAuth, aiRateLimit, async (req, res) => {
    try {
      const {
        audioBase64,
        mimeType,
        sessionId,
        timestamp,
        knownSpeakers,
        speakerAliases,
        recentTranscript,
        acousticFeatures,
        localSpeakerName,
        participantRoster,
        activeVisualSpeaker,
      } = req.body || {};

      if (!audioBase64 || typeof audioBase64 !== "string") {
        return res.status(400).json({ error: "Audio payload is required." });
      }

      const result = await transcribeDiarizedHttpSegment({
        audioBase64,
        mimeType: typeof mimeType === "string" ? mimeType : "audio/wav",
        sessionId: typeof sessionId === "string" ? sessionId : undefined,
        timestamp: typeof timestamp === "string" ? timestamp : undefined,
        knownSpeakers: Array.isArray(knownSpeakers) ? knownSpeakers : undefined,
        speakerAliases:
          speakerAliases && typeof speakerAliases === "object"
            ? speakerAliases
            : undefined,
        recentTranscript: Array.isArray(recentTranscript)
          ? recentTranscript
          : undefined,
        acousticFeatures:
          acousticFeatures && typeof acousticFeatures === "object"
            ? acousticFeatures
            : undefined,
        localSpeakerName:
          typeof localSpeakerName === "string" ? localSpeakerName : undefined,
        participantRoster: Array.isArray(participantRoster)
          ? participantRoster
          : undefined,
        activeVisualSpeaker:
          typeof activeVisualSpeaker === "string" ? activeVisualSpeaker : undefined,
      });

      return res.json(result);
    } catch (error: any) {
      const info = extractGeminiErrorMessage(error);
      if (info.status === 503) {
        console.warn("Gemini transcribe unavailable:", info.message);
      } else {
        console.error("Gemini transcribe error:", info.message);
      }
      return res.status(info.status).json({ error: info.message });
    }
  });

  app.post(
    "/api/gemini/identify-tab-participants",
    requireAuth,
    aiRateLimit,
    async (req, res) => {
      try {
        const { imageBase64, mimeType } = req.body || {};
        if (!imageBase64 || typeof imageBase64 !== "string") {
          return res.status(400).json({ error: "Tab frame imageBase64 is required." });
        }
        const snapshot = await identifyTabParticipantsFromImage({
          imageBase64,
          mimeType: typeof mimeType === "string" ? mimeType : "image/jpeg",
        });
        return res.json(snapshot);
      } catch (error: any) {
        const info = extractGeminiErrorMessage(error);
        if (info.status === 503) {
          console.warn("Gemini tab participant identification unavailable:", info.message);
        } else {
          console.error("Gemini tab participant identification error:", info.message);
        }
        return res.status(info.status).json({ error: info.message });
      }
    }
  );

  app.post(
    "/api/gemini/live-intelligence",
    requireAuth,
    aiRateLimit,
    async (req, res) => {
      try {
        const { title, transcript, speakers } = req.body || {};
        if (!Array.isArray(transcript) || transcript.length === 0) {
          return res.status(400).json({ error: "Transcript is required for live intelligence." });
        }
        const intel = await generateLiveIntelligenceForTranscript({
          title: typeof title === "string" ? title : "Live Meeting",
          transcript,
          speakers: Array.isArray(speakers) ? speakers : [],
        });
        return res.json(intel);
      } catch (error: any) {
        const info = extractGeminiErrorMessage(error);
        if (info.status === 503) {
          console.warn("Gemini live intelligence unavailable:", info.message);
        } else {
          console.error("Gemini live intelligence error:", info.message);
        }
        return res.status(info.status).json({ error: info.message });
      }
    }
  );

  app.post(
    "/api/gemini/ask-meetings",
    requireAuth,
    aiRateLimit,
    async (req: AuthenticatedRequest, res) => {
      try {
        const uid = req.authUser!.uid;
        const { question, meetings, history, currentDateTimeIso, timeZone } = req.body || {};
        const clientMeetings = Array.isArray(meetings) ? (meetings as SavedMeeting[]) : [];
        const serverMeetings = listMeetingsForUser(uid) as unknown as SavedMeeting[];
        const mergedMeetings = mergeMeetingArchives(clientMeetings, serverMeetings);

        const result = await askAcrossMeetings(
          question,
          mergedMeetings,
          Array.isArray(history) ? history : [],
          {
            currentDateTimeIso:
              typeof currentDateTimeIso === "string" ? currentDateTimeIso : undefined,
            timeZone: typeof timeZone === "string" ? timeZone : undefined,
            origin: resolvePublicOrigin(req),
          }
        );
        return res.json(result);
      } catch (error: any) {
        const status = error?.status || 500;
        if (status === 503) {
          console.warn("Ask across meetings unavailable:", error?.message || error);
        } else {
          console.error("Ask across meetings error:", error?.message || error);
        }
        return res.status(status).json({
          error: error?.message || "Failed to query saved meetings.",
        });
      }
    }
  );

  // --- Authenticated Admin & Sub-Admin Role, Moderation & Audit Endpoints ---

  const handleBootstrapAdmin = (req: AuthenticatedRequest, res: Response) => {
    const authUser = req.authUser!;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const state = bootstrapAdminStateServer({
      uid: authUser.uid,
      email: authUser.email,
      username: typeof body.username === "string" ? body.username : undefined,
      meetingsCount:
        typeof body.meetingsCount === "number" ? body.meetingsCount : undefined,
      storageUsedBytes:
        typeof body.storageUsedBytes === "number" ? body.storageUsedBytes : undefined,
    });
    return res.json(state);
  };

  app.get("/api/admin/bootstrap", requireAuth, handleBootstrapAdmin);
  app.post("/api/admin/bootstrap", requireAuth, handleBootstrapAdmin);

  app.post("/api/admin/subadmins", requireAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.authUser!;
    const callerAuth = checkAdminAuthorizationServer(caller.email);
    if (!callerAuth.isSuperAdmin) {
      return res
        .status(403)
        .json({ error: "Only Super Administrators can appoint Sub-Admins." });
    }
    const { email, name, permissions } = req.body || {};
    if (!email || typeof email !== "string" || !email.trim()) {
      return res.status(400).json({ error: "Sub-Admin email is required." });
    }
    const record = appointSubAdminServer(caller.email, {
      email,
      name: typeof name === "string" ? name : "",
      permissions: Array.isArray(permissions)
        ? (permissions as SubAdminPermission[])
        : [],
    });
    return res.json({
      subAdmin: record,
      subAdmins: listSubAdminsServer(),
      users: listAdminUsersServer(),
      auditLogs: listAuditLogsServer(),
    });
  });

  app.delete("/api/admin/subadmins/:id", requireAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.authUser!;
    const callerAuth = checkAdminAuthorizationServer(caller.email);
    if (!callerAuth.isSuperAdmin) {
      return res
        .status(403)
        .json({ error: "Only Super Administrators can revoke Sub-Admins." });
    }
    const revoked = revokeSubAdminServer(caller.email, req.params.id);
    if (!revoked) {
      return res.status(404).json({ error: "Sub-Admin record not found." });
    }
    return res.json({
      revoked,
      subAdmins: listSubAdminsServer(),
      users: listAdminUsersServer(),
      auditLogs: listAuditLogsServer(),
    });
  });

  app.post("/api/admin/users/:uid/ban", requireAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.authUser!;
    const callerAuth = checkAdminAuthorizationServer(caller.email);
    if (!callerAuth.isSuperAdmin && !callerAuth.permissions.includes("ban_users")) {
      return res
        .status(403)
        .json({ error: "Permission denied: 'ban_users' permission required." });
    }
    const updated = setUserBanStatusServer(
      caller.email,
      req.params.uid,
      Boolean(req.body?.isBanned)
    );
    if (!updated) {
      return res.status(404).json({ error: "User record not found." });
    }
    return res.json({
      user: updated,
      users: listAdminUsersServer(),
      auditLogs: listAuditLogsServer(),
    });
  });

  app.delete("/api/admin/users/:uid", requireAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.authUser!;
    const callerAuth = checkAdminAuthorizationServer(caller.email);
    if (!callerAuth.isSuperAdmin && !callerAuth.permissions.includes("delete_data")) {
      return res
        .status(403)
        .json({ error: "Permission denied: 'delete_data' permission required." });
    }
    const result = deletePlatformUserServer(caller.email, req.params.uid);
    if (!result.success) {
      return res.status(404).json({ error: "User record not found." });
    }
    return res.json({
      ...result,
      users: listAdminUsersServer(),
      auditLogs: listAuditLogsServer(),
    });
  });

  app.post(
    "/api/admin/users/:uid/ai-limit",
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const caller = req.authUser!;
      const callerAuth = checkAdminAuthorizationServer(caller.email);
      if (
        !callerAuth.isSuperAdmin &&
        !callerAuth.permissions.includes("manage_ai_limits")
      ) {
        return res.status(403).json({
          error: "Permission denied: 'manage_ai_limits' permission required.",
        });
      }
      const updated = updateUserAiLimitServer(
        caller.email,
        req.params.uid,
        Number(req.body?.newLimit)
      );
      if (!updated) {
        return res.status(404).json({ error: "User record not found." });
      }
      return res.json({
        user: updated,
        users: listAdminUsersServer(),
        auditLogs: listAuditLogsServer(),
      });
    }
  );

  app.post(
    "/api/admin/users/:uid/reset-tokens",
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const caller = req.authUser!;
      const callerAuth = checkAdminAuthorizationServer(caller.email);
      if (
        !callerAuth.isSuperAdmin &&
        !callerAuth.permissions.includes("manage_ai_limits")
      ) {
        return res.status(403).json({
          error: "Permission denied: 'manage_ai_limits' permission required.",
        });
      }
      const updated = resetUserTokensUsedServer(caller.email, req.params.uid);
      if (!updated) {
        return res.status(404).json({ error: "User record not found." });
      }
      return res.json({
        user: updated,
        users: listAdminUsersServer(),
        auditLogs: listAuditLogsServer(),
      });
    }
  );

  app.post("/api/admin/ai-limits/bulk", requireAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.authUser!;
    const callerAuth = checkAdminAuthorizationServer(caller.email);
    if (
      !callerAuth.isSuperAdmin &&
      !callerAuth.permissions.includes("manage_ai_limits")
    ) {
      return res.status(403).json({
        error: "Permission denied: 'manage_ai_limits' permission required.",
      });
    }
    const users = updateAllUsersAiLimitServer(
      caller.email,
      Number(req.body?.newLimit)
    );
    return res.json({
      users,
      auditLogs: listAuditLogsServer(),
    });
  });

  app.post("/api/admin/audit-logs", requireAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.authUser!;
    const callerAuth = checkAdminAuthorizationServer(caller.email);
    if (!callerAuth.isAdmin) {
      return res.status(403).json({ error: "Administrative access required." });
    }
    const { action, targetUser, details } = req.body || {};
    if (!action || !details) {
      return res.status(400).json({ error: "Action and details are required." });
    }
    const log = appendAuditLogServer({
      adminEmail: caller.email,
      action: String(action).slice(0, 64),
      targetUser: typeof targetUser === "string" ? targetUser.slice(0, 254) : undefined,
      details: String(details).slice(0, 1000),
    });
    return res.json({ log, auditLogs: listAuditLogsServer() });
  });

  app.delete("/api/admin/audit-logs", requireAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.authUser!;
    const callerAuth = checkAdminAuthorizationServer(caller.email);
    if (!callerAuth.isSuperAdmin) {
      return res
        .status(403)
        .json({ error: "Only Super Administrators can clear audit logs." });
    }
    clearAuditLogsServer();
    return res.json({ ok: true, auditLogs: [] });
  });

  app.get("/api/health", (_req, res) => {
    const apiConfigured = Boolean(
      (process.env.API_KEY || process.env.GEMINI_API_KEY || "").trim()
    );
    return res.json({
      status: "ok",
      service: "Vinxa Live Server",
      apiConfigured,
      models: {
        transcribe: ["gemini-3.5-transcribe", "gemini-2.5-flash"],
        reasoning: [
          "gemini-2.5-flash",
          "gemini-2.5-flash-lite",
          "gemini-3.1-flash-lite",
          "gemini-4-hydrogen",
        ],
      },
    });
  });

  app.all("/api/*", (_req, res) => {
    return res.status(404).json({ error: "API endpoint not found." });
  });

  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      return next(err);
    }
    if (req.path.startsWith("/api/")) {
      const status = Number(err?.status || err?.statusCode || 500);
      const message =
        err?.type === "entity.too.large"
          ? "Request payload is too large for the meeting API."
          : err?.message || "Unexpected server error.";
      return res.status(status >= 400 && status < 600 ? status : 500).json({
        error: message,
      });
    }
    return next(err);
  });

  // --- Search Engine Discovery & Social Crawler Routes ---
  app.get("/robots.txt", (req, res) => {
    const origin = resolvePublicOrigin(req);
    res.type("text/plain").send(
      [
        "User-agent: *",
        "Allow: /",
        "Allow: /product",
        "Allow: /security",
        "Allow: /company",
        "Allow: /shared/",
        "Disallow: /api/",
        "Disallow: /ws/",
        "",
        `Sitemap: ${origin}/sitemap.xml`,
      ].join("\n")
    );
  });

  app.get("/sitemap.xml", (req, res) => {
    const origin = resolvePublicOrigin(req);
    const today = new Date().toISOString().split("T")[0];
    const urls = [
      { path: "/", priority: "1.0", changefreq: "weekly" },
      { path: "/product", priority: "0.9", changefreq: "weekly" },
      { path: "/security", priority: "0.8", changefreq: "monthly" },
      { path: "/company", priority: "0.8", changefreq: "monthly" },
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (entry) => `  <url>
    <loc>${escapeHtmlAttr(origin + entry.path)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
  )
  .join("\n")}
</urlset>`;
    res.type("application/xml").send(xml);
  });

  // Serve public brand assets (OG preview PNG, icons, manifest) before SPA handlers
  app.use(
    express.static(path.resolve(__dirname, "public"), {
      maxAge: "1h",
    })
  );

  // Vite middleware for development, static serving in production
  if (!options?.disableVite) {
    if (process.env.NODE_ENV !== "production") {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      });

      app.get(
        ["/", "/product", "/security", "/company", "/shared/:token", "/meeting/:token"],
        async (req, res, next) => {
          try {
            const origin = resolvePublicOrigin(req);
            const rawHtml = await fs.readFile(
              path.resolve(__dirname, "index.html"),
              "utf-8"
            );
            const transformed = await vite.transformIndexHtml(
              req.originalUrl,
              rawHtml
            );
            const token = req.params?.token;
            const isSharedRoute = Boolean(token);
            const sharedMeeting = token ? getSharedMeetingByToken(token) : null;
            const finalHtml = injectSeoMeta(transformed, origin, req.path, {
              sharedMeeting,
              isSharedRoute,
            });
            res.status(200).set({ "Content-Type": "text/html" }).end(finalHtml);
          } catch (err) {
            vite.ssrFixStacktrace(err as Error);
            next(err);
          }
        }
      );

      app.use(vite.middlewares);
    } else {
      const distPath = path.resolve(__dirname, "dist");
      app.use(express.static(distPath, { index: false }));
      app.get("*", async (req, res) => {
        try {
          const origin = resolvePublicOrigin(req);
          const rawHtml = await fs.readFile(
            path.join(distPath, "index.html"),
            "utf-8"
          );
          const sharedMatch = req.path.match(/^\/(?:shared|meeting)\/([^/]+)$/);
          const token = sharedMatch?.[1];
          const isSharedRoute = Boolean(token);
          const sharedMeeting = token ? getSharedMeetingByToken(token) : null;
          const finalHtml = injectSeoMeta(rawHtml, origin, req.path, {
            sharedMeeting,
            isSharedRoute,
          });
          res.status(200).set({ "Content-Type": "text/html" }).end(finalHtml);
        } catch (err) {
          res.sendFile(path.join(distPath, "index.html"));
        }
      });
    }
  }

  return { app, httpServer, wss };
}

const isMainModule =
  typeof process !== "undefined" &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  createAppServer().then(({ httpServer }) => {
    const PORT = Number(process.env.PORT || 3000);
    httpServer.listen(PORT, "0.0.0.0", () => {
      console.log(`Vinxa Live running on http://localhost:${PORT}`);
    });
  });
}
