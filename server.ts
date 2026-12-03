import http from "http";
import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { WebSocketServer } from "ws";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { askAcrossMeetings } from "./server/askMeetingsService";
import {
  attachMeetingCaptureWebSocket,
  extractGeminiErrorMessage,
  generateFinalMeetingReport,
} from "./server/meetingCaptureService";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: "/ws/meeting-capture" });
  attachMeetingCaptureWebSocket(wss);

  app.use(express.json({ limit: "15mb" }));

  const createAiClient = () => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return null;
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  };

  // API Routes
  app.post("/api/gemini/summarize", async (req, res) => {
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

      res.json(report);
    } catch (error: any) {
      const info = extractGeminiErrorMessage(error);
      console.error("Gemini summarize error:", info.message);
      res.status(info.status).json({
        error: info.message,
      });
    }
  });

  app.post("/api/gemini/qa", async (req, res) => {
    try {
      const ai = createAiClient();
      const { question, transcript, summary } = req.body;

      if (!question) {
        return res.status(400).json({ error: "Question is required." });
      }

      if (!ai) {
        const qLower = question.toLowerCase();
        let matchText = summary || "";
        if (transcript && Array.isArray(transcript)) {
          const found = transcript.find((t: any) => t.text && t.text.toLowerCase().includes(qLower));
          if (found) {
            matchText = `According to ${found.speaker} at ${found.timestamp}: "${found.text}"`;
          }
        }
        return res.json({
          answer: matchText || `Based on the meeting records regarding "${question}": ${summary || "Discussed during the session."}`
        });
      }

      const transcriptText = transcript
        ? transcript.map((item: any) => `[${item.timestamp}] ${item.speaker}: ${item.text}`).join("\n")
        : "";

      const prompt = `Based on the meeting summary and transcript below, answer the user's question accurately and helpfully.

Meeting Summary: ${summary || "N/A"}

Transcript:
${transcriptText}

User Question: ${question}`;

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          systemInstruction:
            "You are a helpful meeting analyst. Answer concisely and accurately based on the provided transcript and summary.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      res.json({ answer: response.text || "I couldn't find an answer in the meeting transcript." });
    } catch (error: any) {
      console.error("Gemini QA error:", error);
      res.status(error?.status || 500).json({ error: error.message || "Failed to answer question." });
    }
  });

  app.post("/api/gemini/assistant", async (req, res) => {
    try {
      const ai = createAiClient();
      const { query, history, context } = req.body;
      if (!query || typeof query !== "string" || !query.trim()) {
        return res.status(400).json({ error: "Query is required." });
      }

      if (!ai) {
        const q = query.toLowerCase();
        let reply = "I'm your Vinxa Live assistant. How can I help you with your meetings?";
        if (q.includes("summary") && context?.summary) {
          reply = `Here is the summary of ${context.meetingTitle || "the meeting"}:\n\n${context.summary}`;
        } else if (q.includes("action") && context?.actionItems) {
          reply = `Action items for ${context.meetingTitle || "the meeting"}:\n` + context.actionItems.map((a: any) => `- [${a.completed ? "Done" : "Open"}] ${a.task} (@${a.assignee})`).join("\n");
        } else if (q.includes("participant") && context?.participants) {
          reply = `Participants: ${context.participants.join(", ")}`;
        } else {
          reply = `Regarding "${query}", I've analyzed your current session "${context?.meetingTitle || "Active Meeting"}". Let me know if you need specific action item summaries or transcript search!`;
        }
        return res.json({ reply });
      }

      const contextLines: string[] = [];
      if (context?.activeView) {
        contextLines.push(`Current Workspace View: ${context.activeView}`);
      }
      if (context?.meetingTitle) {
        contextLines.push(`Active/Selected Meeting: ${context.meetingTitle}`);
      }
      if (Array.isArray(context?.participants) && context.participants.length > 0) {
        contextLines.push(`Participants: ${context.participants.join(", ")}`);
      }
      if (context?.summary) {
        contextLines.push(`Meeting Summary: ${context.summary}`);
      }
      if (Array.isArray(context?.actionItems) && context.actionItems.length > 0) {
        contextLines.push(
          `Action Items:\n${context.actionItems
            .slice(0, 12)
            .map((a: any) => `- [${a.completed ? "Done" : "Open"}] ${a.task} (@${a.assignee}, due ${a.deadline})`)
            .join("\n")}`
        );
      }
      if (Array.isArray(context?.transcript) && context.transcript.length > 0) {
        contextLines.push(
          `Recent Transcript:\n${context.transcript
            .slice(-25)
            .map((t: any) => `[${t.timestamp}] ${t.speaker}: ${t.text}`)
            .join("\n")}`
        );
      }

      const formattedHistory = Array.isArray(history)
        ? history
            .slice(-10)
            .map((m: any) => `${m.role === "assistant" ? "Assistant" : "User"}: ${m.text}`)
            .join("\n")
        : "";

      const promptParts = [];
      if (contextLines.length > 0) {
        promptParts.push(`Workspace Context:\n${contextLines.join("\n")}`);
      }
      if (formattedHistory) {
        promptParts.push(`Conversation History:\n${formattedHistory}`);
      }
      promptParts.push(`User Query: ${query.trim()}`);

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: promptParts.join("\n\n"),
        config: {
          systemInstruction:
            "You are a fast, helpful general & meeting assistant inside Vinxa Live. Answer all user queries clearly and concisely. When workspace or meeting context is provided and relevant to the query, reference it accurately; for general questions, answer directly and helpfully.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      res.json({ reply: response.text || "No response generated." });
    } catch (error: any) {
      console.error("Gemini assistant error:", error);
      res.status(error?.status || 500).json({
        error: error.message || "Assistant request failed.",
      });
    }
  });

  app.post("/api/gemini/transcribe", async (req, res) => {
    try {
      const ai = createAiClient();
      const { audioBase64, mimeType } = req.body;
      if (!audioBase64 || typeof audioBase64 !== "string") {
        return res.status(400).json({ error: "Audio payload is required." });
      }

      if (!ai) {
        return res.status(503).json({
          error:
            "Gemini API key is not configured. Please add GEMINI_API_KEY in Settings > Secrets.",
        });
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

      res.json({ text });
    } catch (error: any) {
      console.error("Gemini transcribe error:", error);
      res.status(error?.status || 500).json({
        error: error.message || "Audio transcription failed.",
      });
    }
  });

  app.post("/api/gemini/ask-meetings", async (req, res) => {
    try {
      const { question, meetings, history } = req.body;
      const result = await askAcrossMeetings(question, meetings || [], history || []);
      res.json(result);
    } catch (error: any) {
      console.error("Ask across meetings error:", error);
      res.status(error?.status || 500).json({
        error: error.message || "Failed to query saved meetings.",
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
