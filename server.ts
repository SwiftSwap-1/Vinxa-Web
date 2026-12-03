import http from "http";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { WebSocketServer } from "ws";
import { ThinkingLevel } from "@google/genai";
import { askAcrossMeetings } from "./server/askMeetingsService";
import {
  attachMeetingCaptureWebSocket,
  extractGeminiErrorMessage,
  generateFinalMeetingReport,
  getServerGenAIClient,
} from "./server/meetingCaptureService";
import {
  deleteAllMeetingsForUser,
  deleteMeetingPermanently,
  enableShareForMeeting,
  getSharedMeetingByToken,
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

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const identity = await verifyFirebaseBearerToken(req.headers.authorization);
  if (!identity) {
    return res.status(401).json({ error: "Authentication required." });
  }
  req.authUser = identity;
  return next();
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

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws/meeting-capture",
  });
  attachMeetingCaptureWebSocket(wss);

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Permissions-Policy",
      "microphone=(self), display-capture=(self), camera=(), geolocation=()"
    );
    next();
  });

  app.use(express.json({ limit: "15mb" }));

  const meetingsRateLimit = createRateLimiter({
    windowMs: 60_000,
    max: 120,
    message: "Too many meeting requests. Please wait a moment and try again.",
  });

  const aiRateLimit = createRateLimiter({
    windowMs: 60_000,
    max: 30,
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
      const { title, transcript, participants } = req.body;
      if (!transcript || !Array.isArray(transcript) || transcript.length === 0) {
        return res.status(400).json({ error: "Transcript is empty or missing." });
      }

      const report = await generateFinalMeetingReport({
        title: title || "Untitled Meeting",
        transcript,
        participants: Array.isArray(participants) ? participants : [],
      });

      return res.json(report);
    } catch (error: any) {
      const info = extractGeminiErrorMessage(error);
      console.error("Gemini summarize error:", info.message);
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
            .map((item: any) => `[${item.timestamp}] ${item.speaker}: ${item.text}`)
            .join("\n")
        : "";

      const prompt = `Based strictly on the meeting summary and transcript below, answer the user's question accurately. If the answer is not in the transcript or summary, clearly say so instead of guessing.

Meeting Summary: ${summary || "N/A"}

Transcript:
${transcriptText}

User Question: ${question.trim()}`;

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          systemInstruction:
            "You are a grounded meeting analyst. Never invent facts, owners, deadlines, or decisions unsupported by the provided transcript and summary.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      return res.json({
        answer:
          response.text || "I couldn't find an answer in the meeting transcript.",
      });
    } catch (error: any) {
      const info = extractGeminiErrorMessage(error);
      console.error("Gemini QA error:", info.message);
      return res.status(info.status).json({ error: info.message });
    }
  });

  app.post("/api/gemini/transcribe", requireAuth, aiRateLimit, async (req, res) => {
    try {
      const ai = getServerGenAIClient();
      const { audioBase64, mimeType } = req.body;
      if (!audioBase64 || typeof audioBase64 !== "string") {
        return res.status(400).json({ error: "Audio payload is required." });
      }

      const response = await ai.models.generateContent({
        model: "gemini-3.5-transcribe",
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: mimeType || "audio/webm",
                data: audioBase64,
              },
            },
            {
              text: "Transcribe only clear spoken words verbatim. If there is only silence, breathing, or background noise with no clear speech, return an empty string.",
            },
          ],
        },
      });

      const text = (response.text || "").trim();
      const lower = text.toLowerCase();
      if (
        !text ||
        lower === "[silence]" ||
        lower === "(silence)" ||
        lower === "silence" ||
        lower === "no speech" ||
        lower === "[inaudible]"
      ) {
        return res.json({ text: "" });
      }

      return res.json({ text });
    } catch (error: any) {
      const info = extractGeminiErrorMessage(error);
      console.error("Gemini transcribe error:", info.message);
      return res.status(info.status).json({ error: info.message });
    }
  });

  app.post("/api/gemini/ask-meetings", requireAuth, aiRateLimit, async (req, res) => {
    try {
      const { question, meetings, history } = req.body;
      const result = await askAcrossMeetings(
        question,
        meetings || [],
        history || []
      );
      return res.json(result);
    } catch (error: any) {
      const status = error?.status || 500;
      console.error("Ask across meetings error:", error?.message || error);
      return res.status(status).json({
        error: error?.message || "Failed to query saved meetings.",
      });
    }
  });

  // Vite middleware for development, static serving in production
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Vinxa Live running on http://localhost:${PORT}`);
  });
}

startServer();
