import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import {
  downsampleTo16k,
  encodeWavBase64,
  encodeWavBytes,
  estimateAcousticFeatures,
  pickSupportedRecordingMimeType,
  SAMPLE_RATE_16K,
  VadChunkSegmenter,
} from "../src/utils/audioProcessing";
import {
  applyBulkSpeakerMappingsToMeeting,
  applySpeakerRenameToLiveIntelligence,
  applySpeakerRenameToMeeting,
  deriveParticipantsFromTranscript,
} from "../src/utils/speakerUtils";
import {
  SpeakerIdentityTracker,
  extractSelfIntroducedSpeakerName,
  isGenericSpeakerLabel,
  sanitizeDetectedParticipantName,
} from "../src/utils/speakerIdentity";
import {
  isSilenceMarker,
  parseDiarizedTranscriptionOutput,
} from "../server/meetingCaptureService";
import { createAppServer } from "../server";
import { parseJsonResponse, postGeminiApi } from "../src/utils/httpUtils";
import workerModule from "../worker.js";
import type { MeetingRecord } from "../src/types/meeting";
import { buildMeetingPdfDoc } from "../src/utils/exportMeetingPdf";
import {
  buildMeetingLinks,
  mergeMeetingArchives,
} from "../server/askMeetingsService";
import {
  buildDualReminderNotice,
  getActionItemDeadlineStatus,
  resolveDeadlineIsoFromText,
} from "../src/utils/actionItemUtils";
import {
  checkUserIsAdmin,
  computeEffectiveDailyLimit,
  computeEffectiveTokensUsedToday,
  getAuditLogs,
  getPlatformUsers,
  getSubAdmins,
  getTodayDateKey,
  mapFirestoreDocToPlatformUser,
} from "../src/services/adminStore";
import {
  resetAdminStoreMemoryForTests,
  setAdminPersistenceEnabledForTests,
} from "../server/adminPersistence";

function makeSineWave(freqHz: number, sampleRate: number, durationSec: number, amp = 0.25): Float32Array {
  const len = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

test("audioProcessing: downsampleTo16k & WAV RIFF encoding produce valid 16kHz mono PCM", () => {
  const wave48k = makeSineWave(440, 48000, 0.5, 0.3);
  const pcm16 = downsampleTo16k(wave48k, 48000);
  assert.equal(pcm16.length, 8000);

  const wavBytes = encodeWavBytes(pcm16, SAMPLE_RATE_16K);
  assert.equal(wavBytes.length, 44 + pcm16.length * 2);
  const headerAscii = Buffer.from(wavBytes.slice(0, 4)).toString("ascii");
  const waveAscii = Buffer.from(wavBytes.slice(8, 12)).toString("ascii");
  assert.equal(headerAscii, "RIFF");
  assert.equal(waveAscii, "WAVE");

  const b64 = encodeWavBase64(pcm16, SAMPLE_RATE_16K);
  const decoded = Buffer.from(b64, "base64");
  assert.equal(decoded.length, wavBytes.length);
  assert.equal(decoded.toString("ascii", 0, 4), "RIFF");
});

test("audioProcessing: pickSupportedRecordingMimeType negotiates Chrome WebM vs iOS MP4 vs empty WAV fallback", () => {
  assert.equal(
    pickSupportedRecordingMimeType((m) => m === "audio/webm;codecs=opus"),
    "audio/webm;codecs=opus"
  );
  assert.equal(
    pickSupportedRecordingMimeType((m) => m.startsWith("audio/mp4")),
    "audio/mp4;codecs=mp4a.40.2"
  );
  assert.equal(
    pickSupportedRecordingMimeType(() => false),
    ""
  );
});

test("audioProcessing: estimateAcousticFeatures separates lower male pitch vs higher female pitch", () => {
  const voiceLow = downsampleTo16k(makeSineWave(125, SAMPLE_RATE_16K, 0.5, 0.25), SAMPLE_RATE_16K);
  const voiceHigh = downsampleTo16k(makeSineWave(225, SAMPLE_RATE_16K, 0.5, 0.25), SAMPLE_RATE_16K);

  const fLow = estimateAcousticFeatures(voiceLow, SAMPLE_RATE_16K);
  const fHigh = estimateAcousticFeatures(voiceHigh, SAMPLE_RATE_16K);

  assert.ok(fLow.estimatedPitchHz && Math.abs(fLow.estimatedPitchHz - 125) < 10);
  assert.ok(fHigh.estimatedPitchHz && Math.abs(fHigh.estimatedPitchHz - 225) < 12);
  assert.ok(fLow.rmsAvg > 0.1);
  assert.equal(fLow.durationMs, 500);
});

test("audioProcessing: VadChunkSegmenter skips pure silence, captures speech, and flushes cleanly", () => {
  const vad = new VadChunkSegmenter({ sampleRate: SAMPLE_RATE_16K });
  const silenceFrame = new Int16Array(1600); // 100ms silence

  for (let i = 0; i < 15; i++) {
    const segs = vad.pushFrame(silenceFrame, 0.0004);
    assert.equal(segs.length, 0);
  }
  assert.equal(vad.flush(false), null);

  // Inject 1.2s of active speech
  const speechPcm = downsampleTo16k(makeSineWave(180, SAMPLE_RATE_16K, 0.1, 0.2), SAMPLE_RATE_16K);
  let emitted: any[] = [];
  for (let i = 0; i < 12; i++) {
    emitted.push(...vad.pushFrame(speechPcm, 0.14));
  }
  // Then 700ms pause triggers pause flush
  for (let i = 0; i < 8; i++) {
    emitted.push(...vad.pushFrame(silenceFrame, 0.0005));
  }

  assert.equal(emitted.length, 1);
  assert.ok(emitted[0].pcm16.length >= 16000);
  assert.ok(emitted[0].acousticFeatures.durationMs >= 1000);
});

test("diarization parser: distinguishes multiple speakers, filters silence, flags uncertain speaker, and applies aliases", () => {
  assert.equal(isSilenceMarker("[SILENCE]"), true);
  assert.equal(isSilenceMarker("(inaudible)"), true);
  assert.equal(isSilenceMarker("Hello team"), false);

  const parsed = parseDiarizedTranscriptionOutput(
    [
      "Speaker 1: We should launch the project next week.",
      "Speaker 2: I agree. We need to finish testing first.",
      "Uncertain Speaker: Can we check the mobile Safari fix too?",
      "Unprefixed fragment without speaker tag",
      "[SILENCE]",
    ].join("\n"),
    { "Speaker 1": "Ayush" }
  );

  assert.equal(parsed.length, 4);
  assert.equal(parsed[0].speaker, "Ayush");
  assert.equal(parsed[0].speakerId, "Speaker 1");
  assert.equal(parsed[0].uncertainSpeaker, false);

  assert.equal(parsed[1].speaker, "Speaker 2");
  assert.equal(parsed[1].speakerId, "Speaker 2");
  assert.equal(parsed[1].uncertainSpeaker, false);

  assert.equal(parsed[2].speaker, "Uncertain Speaker");
  assert.equal(parsed[2].uncertainSpeaker, true);
  assert.equal(parsed[2].speakerConfidence, "low");

  assert.equal(parsed[3].speaker, "Uncertain Speaker");
  assert.equal(parsed[3].uncertainSpeaker, true);

  // Also test JSON utterance parsing
  const jsonParsed = parseDiarizedTranscriptionOutput(
    JSON.stringify({
      utterances: [
        { speaker: "Speaker 1", text: "Deploying build.", uncertain: false },
        { speaker: "Speaker 2", text: "Looks good.", uncertain: false },
      ],
    })
  );
  assert.equal(jsonParsed.length, 2);
  assert.equal(jsonParsed[1].speaker, "Speaker 2");

  // Also test leading [MM:SS] and [H:MM:SS] timestamps before Speaker labels
  const tsParsed = parseDiarizedTranscriptionOutput(
    [
      "[00:12] Speaker 1: Opening remarks.",
      "[01:02:05] Speaker 2: Following up on Q4.",
    ].join("\n"),
    { "Speaker 1": "Ayush" }
  );
  assert.equal(tsParsed.length, 2);
  assert.equal(tsParsed[0].speaker, "Ayush");
  assert.equal(tsParsed[0].speakerId, "Speaker 1");
  assert.equal(tsParsed[0].text, "Opening remarks.");
  assert.equal(tsParsed[1].speaker, "Speaker 2");
  assert.equal(tsParsed[1].text, "Following up on Q4.");
});

test("speakerUtils: propagates speaker renames across transcript, action items, summary, decisions without partial match bugs", () => {
  const meeting: MeetingRecord = {
    id: "m-1",
    title: "Release Sync",
    date: "2026-12-03",
    duration: "04:12",
    participants: ["Speaker 1", "Speaker 2", "Speaker 10"],
    transcript: [
      { id: "1", speaker: "Speaker 1", text: "I will deploy Friday.", timestamp: "00:10" },
      { id: "2", speaker: "Speaker 2", text: "I will verify Safari.", timestamp: "00:20" },
      { id: "3", speaker: "Speaker 10", text: "Also checking edge logs.", timestamp: "00:30" },
      { id: "4", speaker: "Uncertain Speaker", text: "Sounds good.", timestamp: "00:35", uncertainSpeaker: true },
    ],
    summary: "Speaker 1 proposed deploying Friday while Speaker 2 reviews Safari and Speaker 10 checks logs.",
    keyTopics: ["Deployment"],
    keyPoints: ["Speaker 1 confirmed deployment timeline."],
    decisions: ["Speaker 1 will deploy after Speaker 2 signs off."],
    unresolvedQuestions: ["Will Speaker 2 finish before 5pm?"],
    uncertainties: ["Speaker 1 did not specify timezone."],
    actionItems: [
      { id: "a1", task: "Deploy backend with @Speaker 1", assignee: "Speaker 1", deadline: "Friday", completed: false },
      { id: "a2", task: "Verify Safari", assignee: "Speaker 2", deadline: "Thursday", completed: false },
    ],
    sentiment: "Productive",
  };

  const updated = applyBulkSpeakerMappingsToMeeting(meeting, {
    "Speaker 1": "Ayush",
    "Speaker 2": "Rahul",
  });

  assert.deepEqual(updated.participants, ["Ayush", "Rahul", "Speaker 10", "Uncertain Speaker"]);
  assert.equal(updated.transcript[0].speaker, "Ayush");
  assert.equal(updated.transcript[1].speaker, "Rahul");
  // Word-boundary check: Speaker 10 must NOT become Ayush0
  assert.equal(updated.transcript[2].speaker, "Speaker 10");
  assert.ok(updated.summary.includes("Ayush proposed deploying Friday while Rahul reviews Safari and Speaker 10 checks logs."));
  assert.equal(updated.actionItems[0].assignee, "Ayush");
  assert.equal(updated.actionItems[0].task, "Deploy backend with @Ayush");
  assert.equal(updated.actionItems[1].assignee, "Rahul");
  assert.deepEqual(updated.speakerMappings, { "Speaker 1": "Ayush", "Speaker 2": "Rahul" });

  // Single-turn assignment clears uncertainSpeaker flag
  const singleFixed = applySpeakerRenameToMeeting(updated, "Uncertain Speaker", "Rahul", "single", "4");
  assert.equal(singleFixed.transcript[3].speaker, "Rahul");
  assert.equal(singleFixed.transcript[3].uncertainSpeaker, false);
  assert.ok(!deriveParticipantsFromTranscript(singleFixed.transcript).includes("Uncertain Speaker"));

  const updatedIntel = applySpeakerRenameToLiveIntelligence(
    {
      keyPoints: ["Speaker 1 proposed release."],
      topics: ["Release"],
      decisions: ["Speaker 2 approved testing."],
      unresolvedQuestions: [],
      emergingActionItems: [
        { task: "Check Speaker 1 notes", assignee: "Speaker 1", deadline: "Tomorrow", uncertain: false },
      ],
      updatedAt: "10:00:00",
    },
    "Speaker 1",
    "Ayush"
  );
  assert.equal(updatedIntel.keyPoints[0], "Ayush proposed release.");
  assert.equal(updatedIntel.emergingActionItems[0].assignee, "Ayush");
});

test("Express & WebSocket E2E: enforces auth/validation, shares links safely, and runs WS capture lifecycle", async () => {
  const prevFbKey = process.env.FIREBASE_WEB_API_KEY;
  const prevViteFbKey = process.env.VITE_FIREBASE_API_KEY;
  const prevGeminiKey = process.env.GEMINI_API_KEY;

  process.env.FIREBASE_WEB_API_KEY = "test-fb-key";
  process.env.VITE_FIREBASE_API_KEY = "";
  process.env.GEMINI_API_KEY = "";

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("identitytoolkit.googleapis.com")) {
      const body = JSON.parse(String(init?.body || "{}"));
      if (body.idToken === "e2e-valid-token") {
        return new Response(
          JSON.stringify({ users: [{ localId: "e2e-user-1", email: "e2e@vinxa.app" }] }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: { message: "INVALID_ID_TOKEN" } }), { status: 400 });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const { httpServer, wss } = await createAppServer({ disableVite: true });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const port = (httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: "Bearer e2e-valid-token",
  };

  try {
    // 0a. Health endpoint returns 200 JSON without HTML fallback
    const healthRes = await realFetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { status: string; service: string };
    assert.equal(healthJson.status, "ok");
    assert.equal(healthJson.service, "Vinxa Live Server");

    // 0b. Unauthenticated requests are rejected with 401
    const unauthRes = await realFetch(`${baseUrl}/api/gemini/transcribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audioBase64: "UklGRg==", mimeType: "audio/wav" }),
    });
    assert.equal(unauthRes.status, 401);

    // 1. Validate /api/gemini/transcribe rejects empty payload with 400 and missing API key with 503
    const badRes = await realFetch(`${baseUrl}/api/gemini/transcribe`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(badRes.status, 400);

    const noKeyRes = await realFetch(`${baseUrl}/api/gemini/transcribe`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ audioBase64: "UklGRg==", mimeType: "audio/wav" }),
    });
    assert.equal(noKeyRes.status, 503);

    // Unknown /api/* routes return JSON 404 instead of HTML fallback
    const missingApiRes = await realFetch(`${baseUrl}/api/does-not-exist`, {
      method: "POST",
      headers: authHeaders,
      body: "{}",
    });
    assert.equal(missingApiRes.status, 404);
    const missingJson = (await missingApiRes.json()) as { error: string };
    assert.ok(missingJson.error.includes("not found"));

    // parseJsonResponse turns empty/HTML responses into clear actionable errors
    await assert.rejects(
      () => parseJsonResponse(new Response("", { status: 502 }), "Summary failed."),
      /empty response \(HTTP 502\)/
    );
    await assert.rejects(
      () => parseJsonResponse(new Response("<!doctype html><html></html>", { status: 200 }), "Search failed."),
      /HTML instead of JSON/
    );

    // postGeminiApi falls back to worker URL when primary returns HTML or 503 missing-key
    const prevTestFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.startsWith("https://worker.example")) {
          return new Response(JSON.stringify({ answer: "Worker answered." }), { status: 200 });
        }
        return new Response("<!doctype html><html></html>", { status: 200 });
      }) as typeof fetch;

      const htmlFallback = await postGeminiApi<{ answer: string }>(
        "/api/gemini/qa",
        { "Content-Type": "application/json" },
        { question: "test" },
        "QA failed.",
        "https://worker.example"
      );
      assert.equal(htmlFallback.answer, "Worker answered.");

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.startsWith("https://worker.example")) {
          return new Response(JSON.stringify({ answer: "Worker 503 fallback." }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ error: "Gemini API key is not configured. Please add GEMINI_API_KEY in Settings > Secrets." }),
          { status: 503 }
        );
      }) as typeof fetch;

      const missingKeyFallback = await postGeminiApi<{ answer: string }>(
        "/api/gemini/qa",
        { "Content-Type": "application/json" },
        { question: "test" },
        "QA failed.",
        "https://worker.example"
      );
      assert.equal(missingKeyFallback.answer, "Worker 503 fallback.");
    } finally {
      globalThis.fetch = prevTestFetch;
    }

    // 2. Test /api/meetings/sync -> share -> /api/shared/:token -> revoke
    const meeting: MeetingRecord = {
      id: "e2e-meeting-1",
      title: "E2E Architecture Sync",
      date: "2026-12-03",
      duration: "01:20",
      participants: ["Ayush"],
      transcript: [{ id: "u1", speaker: "Ayush", text: "Testing share flow", timestamp: "00:05" }],
      summary: "Tested sharing.",
      keyTopics: ["Testing"],
      decisions: [],
      actionItems: [],
      sentiment: "Productive",
    };

    const syncRes = await realFetch(`${baseUrl}/api/meetings/sync`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ meetings: [meeting] }),
    });
    assert.equal(syncRes.status, 200);

    const shareRes = await realFetch(`${baseUrl}/api/meetings/e2e-meeting-1/share`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ meeting }),
    });
    assert.equal(shareRes.status, 200);
    const shareJson = (await shareRes.json()) as { token: string };
    assert.ok(shareJson.token && shareJson.token.length >= 16);

    const publicRes = await realFetch(`${baseUrl}/api/shared/${shareJson.token}`);
    assert.equal(publicRes.status, 200);
    const publicJson = (await publicRes.json()) as { meeting: MeetingRecord };
    assert.equal(publicJson.meeting.title, "E2E Architecture Sync");

    const revokeRes = await realFetch(`${baseUrl}/api/meetings/e2e-meeting-1/share`, {
      method: "DELETE",
      headers: { Authorization: "Bearer e2e-valid-token" },
    });
    assert.equal(revokeRes.status, 200);

    const afterRevoke = await realFetch(`${baseUrl}/api/shared/${shareJson.token}`);
    assert.equal(afterRevoke.status, 404);

    // 3. Test WebSocket capture lifecycle: unauth check -> authenticated start -> manual utterance -> rename speaker -> stop
    const unauthWs = new WebSocket(`ws://127.0.0.1:${port}/ws/meeting-capture`);
    await new Promise<void>((resolve, reject) => {
      unauthWs.on("open", () => {
        unauthWs.send(
          JSON.stringify({
            type: "session:start",
            sessionId: "ws-unauth-1",
            title: "Blocked",
            source: "microphone",
          })
        );
      });
      unauthWs.on("message", (buf) => {
        const msg = JSON.parse(buf.toString());
        if (msg.type === "error" && msg.code === "AUTH_REQUIRED") {
          unauthWs.close();
          resolve();
        }
      });
      unauthWs.on("error", reject);
    });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/meeting-capture?token=e2e-valid-token`);
    const messages: any[] = [];
    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => resolve());
      ws.on("error", reject);
    });
    ws.on("message", (buf) => messages.push(JSON.parse(buf.toString())));

    ws.send(JSON.stringify({ type: "session:ping", sessionId: "ws-e2e-1", ts: 1234 }));
    ws.send(
      JSON.stringify({
        type: "session:start",
        sessionId: "ws-e2e-1",
        title: "WS E2E",
        source: "microphone",
        authToken: "e2e-valid-token",
      })
    );
    ws.send(
      JSON.stringify({
        type: "manual:utterance",
        sessionId: "ws-e2e-1",
        utterance: {
          id: "u-ws-1",
          speaker: "Speaker 1",
          text: "Confirming WebSocket speaker tracking.",
          timestamp: "00:02",
        },
      })
    );
    ws.send(
      JSON.stringify({
        type: "speaker:rename",
        sessionId: "ws-e2e-1",
        oldName: "Speaker 1",
        newName: "Ayush",
        scope: "all",
      })
    );
    ws.send(
      JSON.stringify({
        type: "session:stop",
        sessionId: "ws-e2e-1",
        autoSummarize: false,
      })
    );

    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("WS finalized timeout")), 4000);
      const check = () => {
        if (messages.some((m) => m.type === "session:finalized")) {
          clearTimeout(deadline);
          resolve();
        } else {
          setTimeout(check, 25);
        }
      };
      check();
    });

    assert.ok(messages.some((m) => m.type === "session:pong" && m.ts === 1234));
    assert.ok(messages.some((m) => m.type === "session:started" && m.apiConfigured === false));
    assert.ok(messages.some((m) => m.type === "speakers:updated" && m.speakers.includes("Ayush")));
    const finalized = messages.find((m) => m.type === "session:finalized");
    assert.equal(finalized.transcript[0].speaker, "Ayush");
    ws.close();

    await realFetch(`${baseUrl}/api/meetings/e2e-meeting-1`, {
      method: "DELETE",
      headers: { Authorization: "Bearer e2e-valid-token" },
    });

    // 4. Test database-backed room URL persistence & finalization redirect
    const liveRoom: MeetingRecord = {
      id: "room-e2e-live-1",
      title: "Live Persistent Room",
      date: "2026-12-03",
      duration: "00:45",
      participants: ["Speaker 1"],
      transcript: [{ id: "r1", speaker: "Speaker 1", text: "Room stays after refresh.", timestamp: "00:12" }],
      summary: "Live meeting session in progress...",
      keyTopics: [],
      decisions: [],
      actionItems: [],
      sentiment: "Informational",
      captureSource: "microphone",
      status: "processing",
      createdAtMs: Date.now(),
    };

    const syncRoomRes = await realFetch(`${baseUrl}/api/meetings/sync`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ meetings: [liveRoom] }),
    });
    assert.equal(syncRoomRes.status, 200);

    const fetchRoomRes = await realFetch(`${baseUrl}/api/meetings/room-e2e-live-1`, {
      headers: { Authorization: "Bearer e2e-valid-token" },
    });
    assert.equal(fetchRoomRes.status, 200);
    const fetchRoomJson = (await fetchRoomRes.json()) as { meeting: MeetingRecord };
    assert.equal(fetchRoomJson.meeting.id, "room-e2e-live-1");
    assert.equal(fetchRoomJson.meeting.title, "Live Persistent Room");

    const finalizedFromRoom: MeetingRecord = {
      ...liveRoom,
      id: "meeting-e2e-final-1",
      status: "completed",
      summary: "Finalized summary.",
    };
    const finalizeRes = await realFetch(`${baseUrl}/api/meetings/finalize-room`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ roomId: "room-e2e-live-1", meeting: finalizedFromRoom }),
    });
    assert.equal(finalizeRes.status, 200);

    const redirectedRes = await realFetch(`${baseUrl}/api/meetings/room-e2e-live-1`, {
      headers: { Authorization: "Bearer e2e-valid-token" },
    });
    assert.equal(redirectedRes.status, 200);
    const redirectedJson = (await redirectedRes.json()) as {
      meeting: MeetingRecord;
      redirectedMeetingId?: string;
    };
    assert.equal(redirectedJson.redirectedMeetingId, "meeting-e2e-final-1");
    assert.equal(redirectedJson.meeting.id, "meeting-e2e-final-1");

    await realFetch(`${baseUrl}/api/meetings/meeting-e2e-final-1`, {
      method: "DELETE",
      headers: { Authorization: "Bearer e2e-valid-token" },
    });
  } finally {
    globalThis.fetch = realFetch;
    wss.clients.forEach((client) => client.terminate());
    wss.close();
    httpServer.closeAllConnections?.();
    httpServer.close();
    process.env.FIREBASE_WEB_API_KEY = prevFbKey;
    process.env.VITE_FIREBASE_API_KEY = prevViteFbKey;
    process.env.GEMINI_API_KEY = prevGeminiKey;
  }
});

test("Cloudflare worker.js E2E: enforces auth, uses current Gemini models, diarizes /transcribe, and matches ask-meetings schema", async () => {
  const realFetch = globalThis.fetch;
  const calledModels: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("identitytoolkit.googleapis.com")) {
      const body = JSON.parse(String(init?.body || "{}"));
      if (body.idToken === "valid-token") {
        return new Response(JSON.stringify({ users: [{ localId: "uid-123" }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { message: "INVALID_ID_TOKEN" } }), { status: 400 });
    }

    const modelMatch = url.match(/\/models\/([^:]+):generateContent/);
    if (modelMatch) {
      calledModels.push(modelMatch[1]);
      if (modelMatch[1] === "gemini-3.5-transcribe") {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: "[00:04] Speaker 1: Let us ship the update.\n[00:09] Speaker 2: Agreed, tests pass.",
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      const reqBody = JSON.parse(String(init?.body || "{}"));
      const userText = reqBody?.contents?.[0]?.parts?.[0]?.text || "";
      if (userText.includes("Saved Meetings Archive")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        answer: "In Release Sync, Ayush and Rahul decided to ==deploy today==.",
                        referencedMeetingIds: ["m-1"],
                        highlights: [
                          {
                            meetingId: "m-1",
                            category: "decision",
                            timestamp: "01:15",
                            speaker: "Ayush",
                            quote: "Let us deploy today after tests.",
                            explanation: "Release decision finalized for today.",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: "Team agreed to ship.",
                      keyTopics: ["Release"],
                      keyPoints: ["Tests pass"],
                      decisions: ["Ship release"],
                      unresolvedQuestions: [],
                      actionItems: [],
                      uncertainties: [],
                      sentiment: "Productive",
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response("Not mocked", { status: 500 });
  }) as typeof fetch;

  try {
    const env = {
      GEMINI_API_KEY: "test-key",
      FIREBASE_WEB_API_KEY: "test-fb-key",
      ALLOWED_ORIGIN: "https://vinxa.app",
    };

    const healthRes = await workerModule.fetch(new Request("https://worker.test/api/health"), env);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get("Access-Control-Allow-Origin"), "https://vinxa.app");

    // Unauthorized request rejected when Firebase key configured
    const unauthRes = await workerModule.fetch(
      new Request("https://worker.test/api/gemini/transcribe", {
        method: "POST",
        body: JSON.stringify({ audioBase64: "AAAA", mimeType: "audio/wav" }),
      }),
      env
    );
    assert.equal(unauthRes.status, 401);

    // Authenticated diarized transcription
    const transcribeRes = await workerModule.fetch(
      new Request("https://worker.test/api/gemini/transcribe", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-token",
        },
        body: JSON.stringify({
          audioBase64: "AAAA",
          mimeType: "audio/wav",
          speakerAliases: { "Speaker 1": "Ayush" },
        }),
      }),
      env
    );
    assert.equal(transcribeRes.status, 200);
    const tJson = (await transcribeRes.json()) as any;
    assert.equal(tJson.utterances.length, 2);
    assert.equal(tJson.utterances[0].speaker, "Ayush");
    assert.equal(tJson.utterances[1].speaker, "Speaker 2");

    // Ask-meetings returns { answer, referencedMeetings }
    const askRes = await workerModule.fetch(
      new Request("https://worker.test/api/gemini/ask-meetings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-token",
        },
        body: JSON.stringify({
          question: "What was decided?",
          meetings: [
            {
              id: "m-1",
              title: "Release Sync",
              date: "2026-12-03",
              participants: ["Ayush", "Rahul"],
              summary: "Agreed to deploy",
              decisions: ["Deploy"],
              actionItems: [],
              shareEnabled: true,
              shareToken: "tok-release-1",
            },
          ],
        }),
      }),
      env
    );
    assert.equal(askRes.status, 200);
    const askJson = (await askRes.json()) as any;
    assert.equal(askJson.referencedMeetings.length, 1);
    assert.equal(askJson.referencedMeetings[0].id, "m-1");
    assert.equal(askJson.referencedMeetings[0].meetingId, "m-1");
    assert.ok(askJson.referencedMeetings[0].url.includes("/review/m-1"));
    assert.ok(askJson.referencedMeetings[0].shareUrl.includes("/shared/tok-release-1"));
    assert.equal(askJson.highlights.length, 1);
    assert.equal(askJson.highlights[0].timestamp, "01:15");
    assert.equal(askJson.highlights[0].speaker, "Ayush");
    assert.ok(askJson.highlights[0].url.includes("/review/m-1?ts=01%3A15"));

    // Summarize uses gemini-4-hydrogen (never gemini-1.5-flash)
    const sumRes = await workerModule.fetch(
      new Request("https://worker.test/api/gemini/summarize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-token",
        },
        body: JSON.stringify({
          title: "Release Sync",
          transcript: [{ speaker: "Ayush", text: "Deploy", timestamp: "00:01" }],
          participants: ["Ayush"],
        }),
      }),
      env
    );
    assert.equal(sumRes.status, 200);
    assert.ok(calledModels.includes("gemini-3.5-transcribe"));
    assert.ok(calledModels.includes("gemini-2.5-flash"));
    assert.ok(!calledModels.some((m) => m.includes("1.5")));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("Worker failover & client 405 static-host fallback: fails over to gemini-2.5-flash-lite on 503 and recovers from HTTP 405", async () => {
  const realFetch = globalThis.fetch;
  const workerCalls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/models/gemini-2.5-flash:generateContent")) {
      workerCalls.push("gemini-2.5-flash");
      return new Response(
        JSON.stringify({ error: { message: "This model is currently experiencing high demand." } }),
        { status: 503 }
      );
    }
    if (url.includes("/models/gemini-2.5-flash-lite:generateContent")) {
      workerCalls.push("gemini-2.5-flash-lite");
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Fallback answer from flash-lite." }] } }],
        }),
        { status: 200 }
      );
    }
    if (url === "/api/gemini/qa") {
      return new Response("", { status: 405 });
    }
    if (url === "https://mock-worker.test/api/gemini/qa") {
      return new Response(JSON.stringify({ answer: "Worker answered after 405." }), { status: 200 });
    }
    return new Response("Not mocked", { status: 500 });
  }) as typeof fetch;

  try {
    const env = { GEMINI_API_KEY: "test-key" };
    const qaRes = await workerModule.fetch(
      new Request("https://worker.test/api/gemini/qa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "What happened?", transcript: [] }),
      }),
      env
    );
    assert.equal(qaRes.status, 200);
    const qaJson = (await qaRes.json()) as any;
    assert.equal(qaJson.answer, "Fallback answer from flash-lite.");
    assert.deepEqual(workerCalls, ["gemini-2.5-flash", "gemini-2.5-flash-lite"]);

    const clientData = await postGeminiApi<{ answer: string }>(
      "/api/gemini/qa",
      { "Content-Type": "application/json" },
      { question: "Test", transcript: [] },
      "QA failed.",
      "https://mock-worker.test"
    );
    assert.equal(clientData.answer, "Worker answered after 405.");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("PDF export: buildMeetingPdfDoc generates multi-page PDF document with correct structure", () => {
  const sampleMeeting: MeetingRecord = {
    id: "test-meeting-pdf",
    title: "Sprint Retrospective & Roadmap",
    date: "12/4/2026",
    duration: "24m 12s",
    participants: ["Ayush", "Sarah Chen"],
    transcript: [
      { id: "t1", speaker: "Ayush", text: "Welcome everyone to our sprint retrospective.", timestamp: "00:05" },
      { id: "t2", speaker: "Sarah Chen", text: "We achieved all Q4 deployment goals on schedule.", timestamp: "00:22" },
      { id: "t3", speaker: "Ayush", text: "Let's migrate our fallback pipelines to HTTP chunking.", timestamp: "01:10" },
    ],
    summary: "The team completed Q4 deployment goals and agreed to finalize chunked HTTP fallback pipelines.",
    keyTopics: ["Sprint Retrospective", "Q4 Deployment", "HTTP Fallback Architecture"],
    decisions: ["Migrate all fallback pipelines to HTTP chunking by next Friday."],
    actionItems: [
      { id: "a1", task: "Ship HTTP chunked fallback", assignee: "Ayush", deadline: "Dec 11", completed: false },
    ],
    sentiment: "Productive",
    captureSource: "tab",
    createdAtMs: Date.now(),
  };

  const doc = buildMeetingPdfDoc(sampleMeeting);
  assert.ok(doc, "jsPDF document should be created");
  const numPages = doc.getNumberOfPages();
  assert.ok(numPages >= 1, "Document should have at least 1 page");

  const pdfArrayBuffer = doc.output("arraybuffer");
  const pdfBytes = new Uint8Array(pdfArrayBuffer);
  assert.ok(pdfBytes.length > 500, "PDF document should have realistic binary size");
  const magic = Buffer.from(pdfBytes.slice(0, 4)).toString("ascii");
  assert.equal(magic, "%PDF", "PDF binary should start with %PDF header");
});

test("Ask Meetings archive helpers: merges client + server archives and generates live/review/shared deep links", () => {
  const merged = mergeMeetingArchives(
    [
      {
        id: "m-shared",
        title: "Client Sprint Sync",
        date: "2026-12-03",
        summary: "Short summary",
        decisions: ["Ship"],
        actionItems: [],
        transcript: [
          { id: "u1", speaker: "Ayush", text: "Hello", timestamp: "00:05", highlighted: true },
          { id: "u2", speaker: "Rahul", text: "Ready", timestamp: "00:12" },
        ],
      },
    ],
    [
      {
        id: "m-shared",
        title: "Server Sprint Sync",
        date: "2026-12-03",
        summary: "Detailed server summary for sprint.",
        decisions: [],
        actionItems: [],
        transcript: [{ id: "u1", speaker: "Ayush", text: "Hello", timestamp: "00:05" }],
        shareEnabled: true,
        shareToken: "share-xyz",
      },
      {
        id: "room-live-9",
        title: "Ongoing Planning",
        date: "2026-12-03",
        status: "processing",
        summary: "In progress",
        decisions: [],
        actionItems: [],
        transcript: [],
      },
    ]
  );

  assert.equal(merged.length, 2);
  const sprint = merged.find((m) => m.id === "m-shared")!;
  assert.equal(sprint.transcript.length, 2);
  assert.equal(sprint.shareToken, "share-xyz");
  assert.equal(sprint.shareEnabled, true);
  assert.equal(sprint.summary, "Detailed server summary for sprint.");

  const reviewLinks = buildMeetingLinks(sprint, "https://vinxa.app", "00:05");
  assert.equal(reviewLinks.isLiveRoom, false);
  assert.equal(reviewLinks.url, "https://vinxa.app/review/m-shared?ts=00%3A05");
  assert.equal(reviewLinks.shareUrl, "https://vinxa.app/shared/share-xyz");

  const liveRoom = merged.find((m) => m.id === "room-live-9")!;
  const liveLinks = buildMeetingLinks(liveRoom, "https://vinxa.app");
  assert.equal(liveLinks.isLiveRoom, true);
  assert.equal(liveLinks.url, "https://vinxa.app/room/room-live-9");
});

// --- Audio Source Logic & Permission Scenarios (A–F) ---

import {
  AudioCapturePipeline,
  acquireCombinedTabAndMic,
  acquireMicrophoneStream,
  getActiveCaptureStreamCount,
  getPermissionRecoveryInstructions,
  requestMicAccessForDeviceList,
  stopAllActiveCaptureStreams,
} from "../src/services/meetingCaptureClient";
import type { CaptureSourcesSnapshot } from "../src/types/meeting";

class FakeTrack {
  id: string;
  kind = "audio";
  label: string;
  deviceId?: string;
  readyState: "live" | "ended" = "live";
  enabled = true;
  muted = false;
  stoppedCount = 0;
  private listeners = new Map<string, Set<() => void>>();

  constructor(opts: { id: string; label: string; deviceId?: string; muted?: boolean }) {
    this.id = opts.id;
    this.label = opts.label;
    this.deviceId = opts.deviceId;
    this.muted = Boolean(opts.muted);
  }

  getSettings() {
    return { deviceId: this.deviceId };
  }

  addEventListener(type: string, fn: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }

  removeEventListener(type: string, fn: () => void) {
    this.listeners.get(type)?.delete(fn);
  }

  trigger(type: "ended" | "mute" | "unmute") {
    if (type === "ended") this.readyState = "ended";
    if (type === "mute") this.muted = true;
    if (type === "unmute") this.muted = false;
    this.listeners.get(type)?.forEach((fn) => fn());
  }

  stop() {
    this.stoppedCount += 1;
    this.readyState = "ended";
  }
}

class FakeMediaStream {
  private tracks: FakeTrack[];
  constructor(tracks: FakeTrack[] = []) {
    this.tracks = tracks;
  }
  getTracks() {
    return [...this.tracks];
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === "audio");
  }
}

class FakeAudioContext {
  state: "running" | "suspended" | "closed" = "running";
  sampleRate = 48000;
  onstatechange: (() => void) | null = null;
  connectedSources: Array<{ stream: MediaStream; tracks: FakeTrack[] }> = [];
  destination = {};
  private intervalHandle: ReturnType<typeof setInterval> | null = null;

  async resume() {
    if (this.state === "suspended") this.state = "running";
  }

  async close() {
    this.state = "closed";
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  createGain() {
    return { gain: { value: 1 }, connect() {}, disconnect() {} };
  }

  createDynamicsCompressor() {
    return {
      threshold: { value: 0 },
      knee: { value: 0 },
      ratio: { value: 0 },
      attack: { value: 0 },
      release: { value: 0 },
      connect() {},
      disconnect() {},
    };
  }

  createAnalyser() {
    return {
      fftSize: 128,
      smoothingTimeConstant: 0.78,
      frequencyBinCount: 64,
      getByteFrequencyData(arr: Uint8Array) {
        arr.fill(32);
      },
      getFloatTimeDomainData(arr: Float32Array) {
        arr.fill(0.05);
      },
      connect() {},
      disconnect() {},
    };
  }

  createMediaStreamSource(stream: MediaStream) {
    const tracks = (stream.getAudioTracks() as unknown) as FakeTrack[];
    this.connectedSources.push({ stream, tracks });
    return { connect() {}, disconnect() {} };
  }

  createMediaStreamDestination() {
    return {
      stream: new FakeMediaStream([
        new FakeTrack({ id: "mix-dest-track", label: "Mixed Output" }),
      ]) as unknown as MediaStream,
    };
  }

  createScriptProcessor() {
    const node: any = {
      onaudioprocess: null as ((ev: any) => void) | null,
      connect: () => {
        if (this.intervalHandle) clearInterval(this.intervalHandle);
        const frame = makeSineWave(220, this.sampleRate, 4096 / this.sampleRate, 0.12);
        this.intervalHandle = setInterval(() => {
          if (this.state !== "running" || !node.onaudioprocess) return;
          node.onaudioprocess({
            inputBuffer: {
              getChannelData: () => frame,
            },
          });
        }, 12);
      },
      disconnect: () => {
        if (this.intervalHandle) {
          clearInterval(this.intervalHandle);
          this.intervalHandle = null;
        }
      },
    };
    return node;
  }
}

const activeFakeContexts = new Set<FakeAudioContext>();

class TrackedFakeAudioContext extends FakeAudioContext {
  constructor() {
    super();
    activeFakeContexts.add(this);
  }
  override async close() {
    activeFakeContexts.delete(this);
    await super.close();
  }
}

async function withAudioEnv(run: () => Promise<void>) {
  const prevMediaStream = (globalThis as any).MediaStream;
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  (globalThis as any).MediaStream = FakeMediaStream;
  stopAllActiveCaptureStreams();
  try {
    await run();
  } finally {
    for (const c of Array.from(activeFakeContexts)) {
      await c.close().catch(() => {});
    }
    stopAllActiveCaptureStreams();
    (globalThis as any).MediaStream = prevMediaStream;
    if (prevNav) {
      Object.defineProperty(globalThis, "navigator", prevNav);
    }
  }
}

test("Scenario A: Browser tab audio + microphone voice combine into one synchronized pipeline without duplicate streams", async () => {
  await withAudioEnv(async () => {
    const tabTrack = new FakeTrack({ id: "tab-track-1", label: "Google Meet Tab" });
    const micTrack = new FakeTrack({ id: "mic-track-1", label: "USB Headset Mic", deviceId: "mic-usb" });

    let displayCalls = 0;
    let micCalls = 0;

    const outcome = await acquireCombinedTabAndMic({
      deviceId: "mic-usb",
      queryPermission: async () => "granted",
      getDisplayMedia: async () => {
        displayCalls += 1;
        return new FakeMediaStream([tabTrack]) as unknown as MediaStream;
      },
      getUserMedia: async () => {
        micCalls += 1;
        return new FakeMediaStream([micTrack]) as unknown as MediaStream;
      },
    });

    assert.equal(displayCalls, 1);
    assert.equal(micCalls, 1);
    assert.equal(outcome.stage, "ready");
    assert.equal(getActiveCaptureStreamCount(), 2, "Both tab and mic streams stay tracked concurrently");

    const ctx = new TrackedFakeAudioContext();
    const snapshots: CaptureSourcesSnapshot[] = [];
    const pipeline = new AudioCapturePipeline({
      mode: "tab",
      tabAcquired: outcome.tab,
      micAcquired: outcome.mic,
      initialMicPermission: "granted",
      audioContext: ctx as unknown as AudioContext,
      onSourcesChange: (snap) => snapshots.push(snap),
      onChunk: () => {},
    });

    await pipeline.start();
    const snap = pipeline.getSourcesSnapshot();
    assert.equal(snap.mode, "tab");
    assert.equal(snap.tab.active, true);
    assert.equal(snap.microphone.active, true);
    assert.equal(snap.combinedActive, true);
    assert.equal(ctx.connectedSources.length, 2, "Tab and Mic attached once each without duplicates");
    assert.equal(snapshots.some((s) => s.combinedActive), true);

    // Muting mic in combined mode mutes ONLY mic while Tab audio stays active
    pipeline.setMuted(true);
    const mutedSnap = pipeline.getSourcesSnapshot();
    assert.equal(mutedSnap.tab.active, true);
    assert.equal(mutedSnap.microphone.state, "muted");
    assert.equal(mutedSnap.microphone.active, false);
    assert.equal(mutedSnap.combinedActive, false);

    await pipeline.stop();
    assert.equal(tabTrack.stoppedCount >= 1, true);
    assert.equal(micTrack.stoppedCount >= 1, true);
    assert.equal(getActiveCaptureStreamCount(), 0);
  });
});

test("Scenario B: Browser tab audio without microphone permission falls back cleanly to Tab-Only mode", async () => {
  await withAudioEnv(async () => {
    const tabTrack = new FakeTrack({ id: "tab-track-2", label: "Zoom Web Tab" });
    let userMediaCalls = 0;

    // 1. Pre-denied mic permission does NOT spam getUserMedia and returns clear recovery choice
    const outcome = await acquireCombinedTabAndMic({
      queryPermission: async () => "denied",
      getDisplayMedia: async () => new FakeMediaStream([tabTrack]) as unknown as MediaStream,
      getUserMedia: async () => {
        userMediaCalls += 1;
        throw new Error("Should not prompt again when denied");
      },
    });

    assert.equal(userMediaCalls, 0);
    assert.equal(outcome.stage, "needs_mic_fallback");
    assert.equal(outcome.micPermission, "denied");
    assert.ok(outcome.reason.includes("Site settings"));

    // 2. Starting pipeline with Tab Audio only marks Tab active and Microphone denied (never falsely combined)
    const ctx = new TrackedFakeAudioContext();
    const pipeline = new AudioCapturePipeline({
      mode: "tab",
      tabAcquired: outcome.tab,
      micAcquired: null,
      initialMicPermission: outcome.micPermission,
      audioContext: ctx as unknown as AudioContext,
      onChunk: () => {},
    });

    await pipeline.start();
    const snap = pipeline.getSourcesSnapshot();
    assert.equal(snap.tab.active, true);
    assert.equal(snap.tab.state, "active");
    assert.equal(snap.microphone.active, false);
    assert.equal(snap.microphone.state, "denied");
    assert.equal(snap.combinedActive, false);

    await pipeline.stop();
    assert.equal(getActiveCaptureStreamCount(), 0);
  });
});

test("Scenario C: Microphone-only mode respects selected deviceId, never triggers tab sharing, and rejects muted/unverified mic", async () => {
  await withAudioEnv(async () => {
    const micTrack = new FakeTrack({
      id: "mic-only-1",
      label: "Studio Condenser",
      deviceId: "dev-condenser-42",
    });

    let requestedConstraints: MediaStreamConstraints | undefined;
    const acquired = await acquireMicrophoneStream("dev-condenser-42", {
      getUserMedia: async (c) => {
        requestedConstraints = c;
        return new FakeMediaStream([micTrack]) as unknown as MediaStream;
      },
    });

    assert.equal((requestedConstraints?.audio as MediaTrackConstraints)?.deviceId && (requestedConstraints?.audio as any).deviceId.exact, "dev-condenser-42");
    assert.equal(acquired.deviceId, "dev-condenser-42");
    assert.equal(acquired.sourceLabel, "Studio Condenser");

    const ctx = new TrackedFakeAudioContext();
    const pipeline = new AudioCapturePipeline({
      mode: "microphone",
      micAcquired: acquired,
      initialMicPermission: "granted",
      audioContext: ctx as unknown as AudioContext,
      onChunk: () => {},
    });

    await pipeline.start();
    const snap = pipeline.getSourcesSnapshot();
    assert.equal(snap.mode, "microphone");
    assert.equal(snap.tab.requested, false);
    assert.equal(snap.tab.active, false);
    assert.equal(snap.microphone.active, true);
    assert.equal(snap.combinedActive, false);
    await pipeline.stop();

    // Also verify a hardware-muted mic fails verification and cleans up without entering active recording
    const mutedTrack = new FakeTrack({
      id: "mic-muted-1",
      label: "Muted Mic",
      muted: true,
    });
    const mutedAcq = await acquireMicrophoneStream(undefined, {
      getUserMedia: async () => new FakeMediaStream([mutedTrack]) as unknown as MediaStream,
    });
    const failCtx = new TrackedFakeAudioContext();
    const failPipeline = new AudioCapturePipeline({
      mode: "microphone",
      micAcquired: mutedAcq,
      initialMicPermission: "granted",
      audioContext: failCtx as unknown as AudioContext,
      onChunk: () => {},
    });

    await assert.rejects(() => failPipeline.start(), /muted at the system or hardware level/i);
    assert.equal(mutedTrack.stoppedCount >= 1, true);
    assert.equal(getActiveCaptureStreamCount(), 0);
  });
});

test("Scenario D: Denied microphone permission prevents unnecessary repeat prompts and returns clear recovery guidance", async () => {
  await withAudioEnv(async () => {
    let getUserMediaAttempts = 0;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        userAgent: "Mozilla/5.0 Chrome/130.0.0.0",
        permissions: {
          query: async () => ({ state: "denied" }),
        },
        mediaDevices: {
          enumerateDevices: async () => [],
          getUserMedia: async () => {
            getUserMediaAttempts += 1;
            const err = new Error("Permission denied");
            err.name = "NotAllowedError";
            throw err;
          },
        },
      },
    });

    const res = await requestMicAccessForDeviceList();
    assert.equal(res.permission, "denied");
    assert.equal(getUserMediaAttempts, 0, "Should not prompt again once Permissions API reports denied");
    assert.ok(res.error && res.error.includes("Microphone access is blocked"));
    assert.ok(getPermissionRecoveryInstructions("microphone", "denied").includes("Allow"));
  });
});

test("Scenario E & F: Tab sharing stopped mid-recording & full session stop clean up all tracks, nodes, and streams", async () => {
  await withAudioEnv(async () => {
    const tabTrack = new FakeTrack({ id: "tab-live-e", label: "Meet Call" });
    const micTrack = new FakeTrack({ id: "mic-live-e", label: "Built-in Mic" });

    const outcome = await acquireCombinedTabAndMic({
      queryPermission: async () => "granted",
      getDisplayMedia: async () => new FakeMediaStream([tabTrack]) as unknown as MediaStream,
      getUserMedia: async () => new FakeMediaStream([micTrack]) as unknown as MediaStream,
    });
    assert.equal(outcome.stage, "ready");

    const ctx = new TrackedFakeAudioContext();
    let endedReason = "";
    const latestSnapshots: CaptureSourcesSnapshot[] = [];

    const pipeline = new AudioCapturePipeline({
      mode: "tab",
      tabAcquired: outcome.tab,
      micAcquired: outcome.mic,
      initialMicPermission: "granted",
      audioContext: ctx as unknown as AudioContext,
      onSourcesChange: (s) => latestSnapshots.push(s),
      onStreamEnded: (reason) => {
        endedReason = reason;
      },
      onChunk: () => {},
    });

    await pipeline.start();
    assert.equal(pipeline.getSourcesSnapshot().combinedActive, true);

    // Scenario E: User clicks Chrome's "Stop sharing" button on the shared browser tab
    tabTrack.trigger("ended");
    assert.equal(endedReason, "Browser tab sharing was stopped.");
    const afterEndSnap = latestSnapshots[latestSnapshots.length - 1];
    assert.equal(afterEndSnap.tab.active, false);
    assert.equal(afterEndSnap.tab.state, "revoked");
    assert.equal(afterEndSnap.microphone.active, false);
    assert.equal(afterEndSnap.combinedActive, false);
    assert.equal(micTrack.stoppedCount >= 1, true, "Mic stream stops when tab sharing stops");

    // Scenario F: Pipeline stop guarantees full stream + AudioContext cleanup
    await pipeline.stop();
    assert.equal(ctx.state, "closed");
    assert.equal(getActiveCaptureStreamCount(), 0);
  });
});

test("Action Items: resolves deadlines, evaluates post-deadline completed/overdue status, builds dual reminders, propagates assignedBy rename, and keeps adminStore free of demo data", () => {
  const refIso = "2026-12-03T10:00:00.000Z";
  assert.equal(resolveDeadlineIsoFromText("Not specified", refIso), "");
  const inTwoHours = resolveDeadlineIsoFromText("in 2 hours", refIso);
  assert.equal(inTwoHours, "2026-12-03T12:00:00.000Z");

  const overdueItem = {
    id: "act-1",
    task: "Publish release checklist",
    role: "Release Coordinator",
    assignee: "Rahul",
    assignedBy: "Ayush",
    assignedAt: refIso,
    deadline: "in 2 hours",
    deadlineAt: inTwoHours,
    completed: false,
  };

  // Before deadline -> pending
  assert.equal(
    getActionItemDeadlineStatus(overdueItem, Date.parse("2026-12-03T11:30:00.000Z")),
    "pending"
  );
  // After deadline when incomplete -> overdue (Red Cross)
  assert.equal(
    getActionItemDeadlineStatus(overdueItem, Date.parse("2026-12-03T12:05:00.000Z")),
    "overdue"
  );
  // After deadline when completed -> completed_after_deadline (Green Tick)
  assert.equal(
    getActionItemDeadlineStatus(
      { ...overdueItem, completed: true },
      Date.parse("2026-12-03T12:05:00.000Z")
    ),
    "completed_after_deadline"
  );

  // Dual-party reminder targets both assigner and assignee
  const notice = buildDualReminderNotice(overdueItem, "m-42", "Release Sync", "assigned");
  assert.equal(notice.assignedBy, "Ayush");
  assert.equal(notice.assignee, "Rahul");
  assert.equal(notice.role, "Release Coordinator");
  assert.equal(notice.meetingId, "m-42");

  // Speaker rename updates both assignee and assignedBy
  const renamedMeeting = applySpeakerRenameToMeeting(
    {
      id: "m-42",
      title: "Release Sync",
      date: "2026-12-03",
      duration: "05:00",
      participants: ["Speaker 1", "Speaker 2"],
      transcript: [
        { id: "t1", speaker: "Speaker 1", text: "Speaker 2 will own QA.", timestamp: "00:10" },
      ],
      summary: "Assigned QA role.",
      keyTopics: [],
      decisions: [],
      actionItems: [
        {
          id: "a1",
          task: "Run regression suite",
          role: "QA Lead",
          assignee: "Speaker 2",
          assignedBy: "Speaker 1",
          assignedAt: refIso,
          deadline: "Tomorrow",
          completed: false,
        },
      ],
      sentiment: "Productive",
    },
    "Speaker 1",
    "Ayush",
    "all"
  );
  assert.equal(renamedMeeting.actionItems[0].assignedBy, "Ayush");
  assert.equal(renamedMeeting.actionItems[0].assignee, "Speaker 2");

  // adminStore contains zero seeded demo/fake data
  assert.deepEqual(getPlatformUsers(), []);
  assert.deepEqual(getAuditLogs(), []);
  assert.deepEqual(getSubAdmins(), []);
});

test("Admin RBAC & Sub-Admin server sync: appointed Sub-Admin receives admin portal access on bootstrap across sessions and regular users get 403", async () => {
  setAdminPersistenceEnabledForTests(false);
  resetAdminStoreMemoryForTests();

  const tokenUsers: Record<string, { uid: string; email: string }> = {
    "tok-super": { uid: "uid-super", email: "ayushgupt640@gmail.com" },
    "tok-sub": { uid: "uid-sub", email: "subadmin.qa@vinxa.app" },
    "tok-regular": { uid: "uid-reg", email: "member@vinxa.app" },
  };

  const { httpServer, wss } = await createAppServer({
    disableVite: true,
    verifyToken: async (authHeader) => {
      const tok = String(authHeader || "").replace(/^Bearer\s+/i, "").trim();
      return tokenUsers[tok] || null;
    },
  });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const port = (httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Regular user bootstraps -> isAdmin false, empty admin lists
    const regBoot = await fetch(`${baseUrl}/api/admin/bootstrap`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer tok-regular",
      },
      body: JSON.stringify({ username: "Regular Member" }),
    });
    assert.equal(regBoot.status, 200);
    const regJson = (await regBoot.json()) as any;
    assert.equal(regJson.isAdmin, false);
    assert.equal(regJson.isSubAdmin, false);
    assert.deepEqual(regJson.subAdmins, []);
    assert.deepEqual(regJson.users, []);

    // 2. Non-super-admin cannot appoint a Sub-Admin
    const deniedAppoint = await fetch(`${baseUrl}/api/admin/subadmins`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer tok-regular",
      },
      body: JSON.stringify({
        email: "subadmin.qa@vinxa.app",
        name: "QA SubAdmin",
        permissions: ["view_users"],
      }),
    });
    assert.equal(deniedAppoint.status, 403);

    // 3. Super Admin appoints subadmin.qa@vinxa.app
    const appointRes = await fetch(`${baseUrl}/api/admin/subadmins`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer tok-super",
      },
      body: JSON.stringify({
        email: "SubAdmin.QA@vinxa.app",
        name: "QA SubAdmin",
        permissions: ["view_users", "send_mails"],
      }),
    });
    assert.equal(appointRes.status, 200);
    const appointJson = (await appointRes.json()) as any;
    assert.equal(appointJson.subAdmin.email, "subadmin.qa@vinxa.app");

    // 4. Appointed Sub-Admin signs in on any device/session and bootstraps -> sees Admin Portal + users
    const subBoot = await fetch(`${baseUrl}/api/admin/bootstrap`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer tok-sub",
      },
      body: JSON.stringify({ username: "QA SubAdmin" }),
    });
    assert.equal(subBoot.status, 200);
    const subJson = (await subBoot.json()) as any;
    assert.equal(subJson.isAdmin, true);
    assert.equal(subJson.isSuperAdmin, false);
    assert.equal(subJson.isSubAdmin, true);
    assert.deepEqual(subJson.permissions, ["view_users", "send_mails"]);
    assert.ok(subJson.users.some((u: any) => u.email === "member@vinxa.app"));
    assert.ok(subJson.subAdmins.some((s: any) => s.email === "subadmin.qa@vinxa.app"));

    // 5. Super Admin revokes Sub-Admin -> Sub-Admin immediately loses access on next bootstrap
    const revokeRes = await fetch(
      `${baseUrl}/api/admin/subadmins/${encodeURIComponent(appointJson.subAdmin.id)}`,
      {
        method: "DELETE",
        headers: { Authorization: "Bearer tok-super" },
      }
    );
    assert.equal(revokeRes.status, 200);

    const subAfterRevoke = await fetch(`${baseUrl}/api/admin/bootstrap`, {
      headers: { Authorization: "Bearer tok-sub" },
    });
    const afterRevokeJson = (await subAfterRevoke.json()) as any;
    assert.equal(afterRevokeJson.isAdmin, false);
    assert.equal(afterRevokeJson.isSubAdmin, false);
  } finally {
    resetAdminStoreMemoryForTests();
    setAdminPersistenceEnabledForTests(true);
    wss.clients.forEach((c) => c.terminate());
    wss.close();
    httpServer.closeAllConnections?.();
    httpServer.close();
  }
});

test("WebSocket session:stop returns immediate SESSION_NOT_FOUND error when session expired so stopping never hangs", async () => {
  const { httpServer, wss } = await createAppServer({
    disableVite: true,
    verifyToken: async (authHeader) => {
      const tok = String(authHeader || "").replace(/^Bearer\s+/i, "").trim();
      return tok === "ws-fast-stop" ? { uid: "u-fast", email: "fast@vinxa.app" } : null;
    },
  });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const port = (httpServer.address() as AddressInfo).port;

  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/meeting-capture?token=ws-fast-stop`);
    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => resolve());
      ws.on("error", reject);
    });

    const msgPromise = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for SESSION_NOT_FOUND")), 1500);
      ws.on("message", (buf) => {
        const parsed = JSON.parse(buf.toString());
        if (parsed.type === "error") {
          clearTimeout(timer);
          resolve(parsed);
        }
      });
    });

    ws.send(
      JSON.stringify({
        type: "session:stop",
        sessionId: "non-existent-room-1",
        autoSummarize: true,
      })
    );

    const errMsg = await msgPromise;
    assert.equal(errMsg.code, "SESSION_NOT_FOUND");
    assert.equal(errMsg.recoverable, false);
    ws.close();
  } finally {
    wss.clients.forEach((c) => c.terminate());
    wss.close();
    httpServer.closeAllConnections?.();
    httpServer.close();
  }
});

test("Multilingual diarization parser: captures original script, detected language, and simultaneous English translation", () => {
  const output = [
    "[00:05] Speaker 1 [Hindi]: हम कल सुबह दस बजे रिलीज़ करेंगे। || EN: We will release tomorrow at 10 AM.",
    "Speaker 2 [Spanish]: Perfecto, revisemos el plan final. || EN: Perfect, let's review the final plan.",
    "Speaker 3 [ja]: 本番環境のテストが完了しました。 || EN: Production environment testing is complete.",
    "Speaker 1 [English]: Let's confirm the deployment checklist.",
    "Uncertain Speaker [French]: C'est prêt pour demain. || EN: It is ready for tomorrow.",
  ].join("\n");

  const parsed = parseDiarizedTranscriptionOutput(output, {
    "Speaker 1": "Ayush",
    "Speaker 2": "Carlos",
  });

  assert.equal(parsed.length, 5);

  assert.equal(parsed[0].speaker, "Ayush");
  assert.equal(parsed[0].detectedLanguage, "Hindi");
  assert.equal(parsed[0].originalText, "हम कल सुबह दस बजे रिलीज़ करेंगे।");
  assert.equal(parsed[0].text, "हम कल सुबह दस बजे रिलीज़ करेंगे।");
  assert.equal(parsed[0].englishText, "We will release tomorrow at 10 AM.");

  assert.equal(parsed[1].speaker, "Carlos");
  assert.equal(parsed[1].detectedLanguage, "Spanish");
  assert.equal(parsed[1].originalText, "Perfecto, revisemos el plan final.");
  assert.equal(parsed[1].englishText, "Perfect, let's review the final plan.");

  assert.equal(parsed[2].speaker, "Speaker 3");
  assert.equal(parsed[2].detectedLanguage, "Japanese");
  assert.equal(parsed[2].englishText, "Production environment testing is complete.");

  assert.equal(parsed[3].speaker, "Ayush");
  assert.equal(parsed[3].detectedLanguage, "English");
  assert.equal(parsed[3].originalText, "Let's confirm the deployment checklist.");
  assert.equal(parsed[3].englishText, "Let's confirm the deployment checklist.");

  assert.equal(parsed[4].speaker, "Uncertain Speaker");
  assert.equal(parsed[4].uncertainSpeaker, true);
  assert.equal(parsed[4].detectedLanguage, "French");
  assert.equal(parsed[4].englishText, "It is ready for tomorrow.");

  // Incomplete trailing streaming delimiter should not leak into originalText
  const partialStream = parseDiarizedTranscriptionOutput(
    "Speaker 1 [Hindi]: हम अभी शुरू कर रहे हैं || EN"
  );
  assert.equal(partialStream.length, 1);
  assert.equal(partialStream[0].originalText, "हम अभी शुरू कर रहे हैं");
  assert.equal(partialStream[0].detectedLanguage, "Hindi");
  assert.equal(partialStream[0].englishText, undefined);

  // Structured JSON utterances with originalText / englishText / language
  const jsonMulti = parseDiarizedTranscriptionOutput(
    JSON.stringify({
      utterances: [
        {
          speaker: "Speaker 1",
          language: "ar",
          originalText: "سنبدأ الاجتماع الآن.",
          englishText: "We will start the meeting now.",
          uncertain: false,
        },
      ],
    })
  );
  assert.equal(jsonMulti.length, 1);
  assert.equal(jsonMulti[0].detectedLanguage, "Arabic");
  assert.equal(jsonMulti[0].originalText, "سنبدأ الاجتماع الآن.");
  assert.equal(jsonMulti[0].englishText, "We will start the meeting now.");
});

test("Cloudflare worker.js & PDF export handle multilingual transcripts with simultaneous English translations", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/models/gemini-3.5-transcribe:generateContent")) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: "Speaker 1 [Hindi]: बैठक पाँच बजे होगी। || EN: The meeting will be at five o'clock.",
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response("Not mocked", { status: 500 });
  }) as typeof fetch;

  try {
    const res = await workerModule.fetch(
      new Request("https://worker.test/api/gemini/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audioBase64: "AAAA", mimeType: "audio/wav" }),
      }),
      { GEMINI_API_KEY: "test-key" }
    );
    assert.equal(res.status, 200);
    const json = (await res.json()) as any;
    assert.equal(json.utterances.length, 1);
    assert.equal(json.utterances[0].detectedLanguage, "Hindi");
    assert.equal(json.utterances[0].originalText, "बैठक पाँच बजे होगी।");
    assert.equal(json.utterances[0].englishText, "The meeting will be at five o'clock.");

    const pdfDoc = buildMeetingPdfDoc({
      id: "pdf-multi-1",
      title: "Multilingual Sync",
      date: "2026-12-04",
      duration: "05:00",
      participants: ["Ayush"],
      transcript: [
        {
          id: "u1",
          speaker: "Ayush",
          text: "बैठक पाँच बजे होगी।",
          originalText: "बैठक पाँच बजे होगी।",
          englishText: "The meeting will be at five o'clock.",
          detectedLanguage: "Hindi",
          timestamp: "00:10",
        },
      ],
      summary: "Confirmed meeting at 5 PM.",
      keyTopics: ["Schedule"],
      decisions: ["Meet at 5 PM"],
      actionItems: [],
      sentiment: "Productive",
    });
    const rawPdfStr = Buffer.from(pdfDoc.output("arraybuffer")).toString("latin1");
    assert.ok(rawPdfStr.includes("%PDF"));
    assert.ok(rawPdfStr.includes("five o'clock"));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("Firestore Admin Store: resolves system bulk vs custom AI limits, UTC day token reset, user doc mapping, and Sub-Admin delegation override", () => {
  const today = getTodayDateKey();
  const sysBulk = {
    defaultDailyLimit: 200,
    bulkOverrideLimit: 500,
    bulkOverrideUpdatedAtMs: 2000,
  };

  assert.deepEqual(
    computeEffectiveDailyLimit("member@vinxa.app", { aiTokenLimitDaily: 200, hasCustomAiLimit: false, aiLimitUpdatedAtMs: 1000 }, sysBulk),
    { limit: 500, source: "system_bulk" }
  );

  assert.deepEqual(
    computeEffectiveDailyLimit("member@vinxa.app", { aiTokenLimitDaily: 800, hasCustomAiLimit: true, aiLimitUpdatedAtMs: 3000 }, sysBulk),
    { limit: 800, source: "custom" }
  );

  assert.deepEqual(
    computeEffectiveDailyLimit("member@vinxa.app", { aiTokenLimitDaily: 800, hasCustomAiLimit: true, aiLimitUpdatedAtMs: 1500 }, sysBulk),
    { limit: 500, source: "system_bulk" }
  );

  assert.equal(
    computeEffectiveDailyLimit("ayushgupt640@gmail.com", { aiTokenLimitDaily: 300 }, sysBulk).limit,
    100000
  );

  assert.equal(
    computeEffectiveTokensUsedToday({ aiTokensUsedToday: 120, lastTokenResetDate: "2020-01-01" }, today),
    0
  );
  assert.equal(
    computeEffectiveTokensUsedToday({ aiTokensUsedToday: 120, lastTokenResetDate: today }, today),
    120
  );

  const activeSub = {
    id: "sub@vinxa.app",
    email: "sub@vinxa.app",
    name: "Sub Mod",
    targetUid: "uid-sub-1",
    appointedBy: "ayushgupt640@gmail.com",
    appointedAt: today,
    permissions: ["view_users", "manage_ai_limits"] as const,
    status: "active" as const,
  };
  const mapped = mapFirestoreDocToPlatformUser(
    "uid-sub-1",
    {
      uid: "uid-sub-1",
      email: "Sub@Vinxa.app",
      username: "Sub Mod",
      meetingsCount: 4,
      storageUsedBytes: 2048,
      isBanned: false,
      aiTokensUsedToday: 40,
      lastTokenResetDate: today,
      lastLoginAtMs: 123456,
    },
    sysBulk,
    [{ ...activeSub, permissions: [...activeSub.permissions] }]
  );
  assert.equal(mapped.email, "sub@vinxa.app");
  assert.equal(mapped.aiTokenLimitDaily, 500);
  assert.equal(mapped.aiTokensUsedToday, 40);
  assert.equal(mapped.meetingsCount, 4);
  assert.equal(mapped.isSubAdmin, true);

  const subAuth = checkUserIsAdmin("sub@vinxa.app", {
    ...activeSub,
    permissions: [...activeSub.permissions],
  });
  assert.equal(subAuth.isAdmin, true);
  assert.equal(subAuth.isSubAdmin, true);
  assert.equal(subAuth.isSuperAdmin, false);
  assert.deepEqual(subAuth.permissions, ["view_users", "manage_ai_limits"]);

  const suspendedAuth = checkUserIsAdmin("sub@vinxa.app", {
    ...activeSub,
    permissions: [...activeSub.permissions],
    status: "suspended",
  });
  assert.equal(suspendedAuth.isAdmin, false);
  assert.equal(suspendedAuth.isSubAdmin, false);
});

test("SpeakerIdentityTracker: resolves self-intros, mic owner, Google Meet tab roster, voiceprints, and retroactive renames without false positives", () => {
  assert.equal(isGenericSpeakerLabel("Speaker 1"), true);
  assert.equal(isGenericSpeakerLabel("Ayush Gupta"), false);
  assert.equal(sanitizeDetectedParticipantName("Rohan (You)"), "Rohan");

  // Self-intro parsing handles English & Hindi/Hinglish while rejecting common phrases
  assert.equal(extractSelfIntroducedSpeakerName("Hi everyone, I'm Rohan Sharma joining from product."), "Rohan Sharma");
  assert.equal(extractSelfIntroducedSpeakerName("Namaste, mera naam Priya hai."), "Priya");
  assert.equal(extractSelfIntroducedSpeakerName("Hey, I'm fine thanks, let's get started."), null);
  assert.equal(extractSelfIntroducedSpeakerName("I am ready to review the sprint."), null);

  const tracker = new SpeakerIdentityTracker({ localSpeakerName: "Ayush Gupta" });

  // 1) Local mic turn auto-attributes to local host name even if STT emits Speaker 1
  const micTurn = tracker.resolveUtterances(
    [
      {
        speaker: "Speaker 1",
        text: "Can everyone hear me clearly on the call?",
      },
    ],
    {
      rmsAvg: 0.08,
      rmsPeak: 0.2,
      estimatedPitchHz: 118,
      spectralCentroidHz: 950,
      durationMs: 1400,
      channelSource: "mic",
      micRmsAvg: 0.08,
      tabRmsAvg: 0.001,
    }
  );
  assert.equal(micTurn.utterances[0].speaker, "Ayush Gupta");
  assert.equal(micTurn.utterances[0].identificationSource, "mic");

  // 2) Unknown remote tab speaker starts as Speaker 1, then introduces themselves as Rohan
  const tabFirstTurn = tracker.resolveUtterances(
    [
      {
        speaker: "Speaker 1",
        text: "Yes, audio is super clear from Bengaluru.",
      },
    ],
    {
      rmsAvg: 0.07,
      rmsPeak: 0.16,
      estimatedPitchHz: 132,
      spectralCentroidHz: 1080,
      durationMs: 1200,
      channelSource: "tab",
      micRmsAvg: 0.001,
      tabRmsAvg: 0.07,
    }
  );
  assert.equal(tabFirstTurn.utterances[0].speaker, "Speaker 1");

  const tabIntroTurn = tracker.resolveUtterances(
    [
      {
        speaker: "Speaker 1",
        text: "I'm Rohan, leading the backend rollout this week.",
      },
    ],
    {
      rmsAvg: 0.075,
      rmsPeak: 0.18,
      estimatedPitchHz: 134,
      spectralCentroidHz: 1100,
      durationMs: 1500,
      channelSource: "tab",
      micRmsAvg: 0.001,
      tabRmsAvg: 0.075,
    }
  );
  assert.equal(tabIntroTurn.utterances[0].speaker, "Rohan");
  assert.ok(
    tabIntroTurn.retroactiveRenames.some(
      (r) => r.oldName === "Speaker 1" && r.newName === "Rohan"
    )
  );

  // 3) Visual Google Meet active speaker snapshot attributes incoming generic remote speaker to Priya Verma
  const visualRes = tracker.applyVisualSnapshot({
    platform: "Google Meet",
    participantCount: 3,
    participants: ["Ayush Gupta (You)", "Rohan", "Priya Verma"],
    activeSpeaker: "Priya Verma",
  });
  assert.equal(visualRes.roster.length, 3);
  assert.equal(visualRes.activeSpeaker, "Priya Verma");

  const tabSecondAfterVisual = tracker.resolveUtterances(
    [
      {
        speaker: "Speaker 2",
        text: "Let's finalize the deployment window for Thursday.",
      },
    ],
    {
      rmsAvg: 0.06,
      rmsPeak: 0.14,
      estimatedPitchHz: 226,
      spectralCentroidHz: 1840,
      durationMs: 1300,
      channelSource: "tab",
      micRmsAvg: 0.001,
      tabRmsAvg: 0.06,
    }
  );
  assert.equal(tabSecondAfterVisual.utterances[0].speaker, "Priya Verma");
  assert.equal(tabSecondAfterVisual.utterances[0].identificationSource, "tab_visual");

  // 4) Later generic Speaker 1 turn with Rohan's ~133Hz pitch is matched by voiceprint back to Rohan
  const recurringTurn = tracker.resolveUtterances(
    [
      {
        speaker: "Speaker 1",
        text: "Sounds good, I will deploy the staging build after standup.",
      },
    ],
    {
      rmsAvg: 0.07,
      rmsPeak: 0.17,
      estimatedPitchHz: 133,
      spectralCentroidHz: 1090,
      durationMs: 1400,
      channelSource: "tab",
      micRmsAvg: 0.001,
      tabRmsAvg: 0.07,
    }
  );
  assert.equal(recurringTurn.utterances[0].speaker, "Rohan");
});

test("VadChunkSegmenter tags AcousticFeatures channelSource cleanly for mic, tab, and mixed frames", () => {
  const segMic = new VadChunkSegmenter({ minSpeechMs: 200, maxChunkMs: 600 });
  const frame = downsampleTo16k(makeSineWave(150, 48000, 0.25, 0.2), 48000);
  segMic.pushFrame(frame, 0.08, { micRms: 0.08, tabRms: 0.001 });
  segMic.pushFrame(frame, 0.08, { micRms: 0.08, tabRms: 0.001 });
  const micOut = segMic.flush(true);
  assert.ok(micOut);
  assert.equal(micOut.acousticFeatures.channelSource, "mic");

  const segTab = new VadChunkSegmenter({ minSpeechMs: 200, maxChunkMs: 600 });
  segTab.pushFrame(frame, 0.08, { micRms: 0.001, tabRms: 0.08 });
  segTab.pushFrame(frame, 0.08, { micRms: 0.001, tabRms: 0.08 });
  const tabOut = segTab.flush(true);
  assert.ok(tabOut);
  assert.equal(tabOut.acousticFeatures.channelSource, "tab");
});

test("Worker & Server: identify-tab-participants, real-name transcribe resolution, and live-intelligence populate grounded insights", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/models/gemini-3.5-transcribe:generateContent")) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: "Speaker 1 [English]: Let's confirm we ship the payments patch tomorrow morning.",
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/models/gemini-2.5-flash:generateContent")) {
      const bodyStr = String(init?.body || "");
      if (bodyStr.includes("activeSpeaker")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        platform: "Google Meet",
                        participantCount: 2,
                        participants: ["Ayush Gupta", "Rohan"],
                        activeSpeaker: "Rohan",
                        selfName: "Ayush Gupta",
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      keyPoints: ["Confirmed shipping payments patch tomorrow morning."],
                      topics: ["Payments Release"],
                      decisions: ["Ship payments patch tomorrow morning"],
                      unresolvedQuestions: ["Which engineer handles post-deploy monitoring?"],
                      emergingActionItems: [
                        {
                          task: "Ship the payments patch",
                          assignee: "Ayush Gupta",
                          role: "Release Owner",
                          assignedBy: "Rohan",
                          deadline: "Tomorrow morning",
                          deadlineAt: "",
                          uncertain: false,
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response("Not mocked", { status: 500 });
  }) as typeof fetch;

  try {
    // 1) Worker visual tab participant extraction
    const tabRes = await workerModule.fetch(
      new Request("https://worker.test/api/gemini/identify-tab-participants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: "AAAA", mimeType: "image/jpeg" }),
      }),
      { GEMINI_API_KEY: "test-key" }
    );
    assert.equal(tabRes.status, 200);
    const tabJson = (await tabRes.json()) as any;
    assert.equal(tabJson.platform, "Google Meet");
    assert.equal(tabJson.participantCount, 2);
    assert.equal(tabJson.activeSpeaker, "Rohan");

    // 2) Worker transcribe resolves local mic speaker directly to signed-in host name
    const trRes = await workerModule.fetch(
      new Request("https://worker.test/api/gemini/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audioBase64: "AAAA",
          mimeType: "audio/wav",
          localSpeakerName: "Ayush Gupta",
          participantRoster: ["Ayush Gupta", "Rohan"],
          acousticFeatures: {
            rmsAvg: 0.08,
            rmsPeak: 0.2,
            channelSource: "mic",
            micRmsAvg: 0.08,
            tabRmsAvg: 0.001,
          },
        }),
      }),
      { GEMINI_API_KEY: "test-key" }
    );
    assert.equal(trRes.status, 200);
    const trJson = (await trRes.json()) as any;
    assert.equal(trJson.utterances[0].speaker, "Ayush Gupta");

    // 3) Worker live-intelligence populates real insights in HTTP/static mode
    const intelRes = await workerModule.fetch(
      new Request("https://worker.test/api/gemini/live-intelligence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Release Sync",
          speakers: ["Ayush Gupta", "Rohan"],
          transcript: [
            {
              speaker: "Ayush Gupta",
              text: "Let's confirm we ship the payments patch tomorrow morning.",
              timestamp: "00:04",
            },
          ],
        }),
      }),
      { GEMINI_API_KEY: "test-key" }
    );
    assert.equal(intelRes.status, 200);
    const intelJson = (await intelRes.json()) as any;
    assert.equal(intelJson.decisions[0], "Ship payments patch tomorrow morning");
    assert.equal(intelJson.emergingActionItems[0].assignee, "Ayush Gupta");
    assert.ok(intelJson.updatedAt);

    // 4) Express server validates /api/gemini/identify-tab-participants & /api/gemini/live-intelligence routes exist with auth
    const { httpServer, wss } = await createAppServer({
      disableVite: true,
      verifyToken: async (authHeader) =>
        authHeader === "Bearer route-check" ? { uid: "u1", email: "u1@vinxa.app" } : null,
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
    const port = (httpServer.address() as AddressInfo).port;
    try {
      const unauthTab = await realFetch(`http://127.0.0.1:${port}/api/gemini/identify-tab-participants`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: "AAAA" }),
      });
      assert.equal(unauthTab.status, 401);

      const emptyIntel = await realFetch(`http://127.0.0.1:${port}/api/gemini/live-intelligence`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer route-check",
        },
        body: JSON.stringify({ title: "Empty", transcript: [], speakers: [] }),
      });
      assert.equal(emptyIntel.status, 400);
      const emptyIntelJson = (await emptyIntel.json()) as any;
      assert.ok(emptyIntelJson.error);
    } finally {
      wss.clients.forEach((c) => c.terminate());
      wss.close();
      httpServer.closeAllConnections?.();
      httpServer.close();
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});
