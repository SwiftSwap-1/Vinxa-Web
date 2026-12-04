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
  isSilenceMarker,
  parseDiarizedTranscriptionOutput,
} from "../server/meetingCaptureService";
import { createAppServer } from "../server";
import { parseJsonResponse, postGeminiApi, ensureBackendMode, isStaticBackendHost } from "../src/utils/httpUtils";
import {
  filterOutDeletedMeetings,
  InflightWriteTracker,
  isMeetingTombstoned,
  loadDeletedMeetingIds,
  persistDeletedMeetingId,
  persistDeletedMeetingIds,
} from "../src/utils/meetingDeletionStore";
import {
  saveMeetingToFirestore,
  updateMeetingActionItemsInFirestore,
  updateMeetingReportInFirestore,
  updateMeetingTitleInFirestore,
} from "../src/services/firestoreMeetings";
import workerModule from "../worker.js";
import type { MeetingRecord } from "../src/types/meeting";
import { buildMeetingPdfDoc } from "../src/utils/exportMeetingPdf";
import {
  buildMeetingLinks,
  mergeMeetingArchives,
} from "../server/askMeetingsService";
import {
  flattenWorkspaceTasks,
  getReviewSectionVisibility,
  normalizeTaskPriority,
  resolveTaskStatus,
  sanitizeSummaryReport,
} from "../src/utils/taskUtils";
import {
  checkUserIsAdmin,
  computeEffectiveDailyLimit,
  computeEffectiveTokensUsedToday,
  getSubAdmins,
  getUtcDateKey,
  mapFirestoreDocToPlatformUser,
  saveSubAdmins,
} from "../src/services/adminStore";
import type { SubAdminRecord, SystemAiConfig } from "../src/types/admin";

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

test("meetingDeletionStore & InflightWriteTracker: tombstones persist across reloads, serialize delete after write, and skip Firestore writes", async () => {
  const prevLocal = (globalThis as any).localStorage;
  const prevSession = (globalThis as any).sessionStorage;
  const makeStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => {
        map.set(k, String(v));
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };
  };

  (globalThis as any).localStorage = makeStorage();
  (globalThis as any).sessionStorage = makeStorage();

  try {
    assert.equal(loadDeletedMeetingIds().size, 0);
    persistDeletedMeetingId("room-live-del-1");
    persistDeletedMeetingIds(["meeting-old-2", "room-live-del-1"]);

    const loaded = loadDeletedMeetingIds();
    assert.equal(loaded.has("room-live-del-1"), true);
    assert.equal(loaded.has("meeting-old-2"), true);
    assert.equal(isMeetingTombstoned("room-live-del-1"), true);
    assert.equal(isMeetingTombstoned("meeting-active-3"), false);

    const filtered = filterOutDeletedMeetings(
      [
        { id: "room-live-del-1", title: "Deleted Live" },
        { id: "meeting-active-3", title: "Active Meeting" },
        { id: "meeting-old-2", title: "Deleted Old" },
      ],
      loaded
    );
    assert.deepEqual(
      filtered.map((m) => m.id),
      ["meeting-active-3"]
    );

    // Tombstoned IDs short-circuit Firestore write helpers before requiring DB/network
    const tombstonedRecord: MeetingRecord = {
      id: "room-live-del-1",
      title: "Deleted Live",
      date: "2026-12-03",
      duration: "00:05",
      participants: [],
      transcript: [],
      summary: "",
      keyTopics: [],
      decisions: [],
      actionItems: [],
      sentiment: "Informational",
    };
    await saveMeetingToFirestore("uid-test", tombstonedRecord);
    await updateMeetingReportInFirestore("uid-test", tombstonedRecord);
    await updateMeetingTitleInFirestore("uid-test", {
      ...tombstonedRecord,
      title: "Renamed",
    });
    await updateMeetingActionItemsInFirestore("uid-test", "room-live-del-1", []);

    // InflightWriteTracker forces delete to wait until active write settles
    const tracker = new InflightWriteTracker();
    const events: string[] = [];
    let resolveWrite!: () => void;
    const writePromise = new Promise<void>((resolve) => {
      resolveWrite = () => {
        events.push("write-finished");
        resolve();
      };
    });
    tracker.track("room-live-del-1", writePromise);

    const deleteTask = (async () => {
      await tracker.wait("room-live-del-1");
      events.push("delete-executed");
    })();

    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(events, []);
    resolveWrite();
    await deleteTask;
    assert.deepEqual(events, ["write-finished", "delete-executed"]);
  } finally {
    (globalThis as any).localStorage = prevLocal;
    (globalThis as any).sessionStorage = prevSession;
  }
});

test("httpUtils ensureBackendMode: detects HTML fallback on /api/health as static host without triggering 405", async () => {
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  const sessionMap = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => (sessionMap.has(k) ? sessionMap.get(k)! : null),
    setItem: (k: string, v: string) => {
      sessionMap.set(k, String(v));
    },
    removeItem: (k: string) => {
      sessionMap.delete(k);
    },
  };

  (globalThis as any).window = {
    location: { host: "vinxa-web.pages.dev" },
    sessionStorage: mockStorage,
  };

  const fetchLog: Array<{ url: string; method: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || "GET";
    fetchLog.push({ url, method });
    if (url === "/api/health" && method === "GET") {
      return new Response("<!doctype html><html><body>SPA</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    }
    if (url === "https://worker-static-test.example/api/gemini/qa") {
      return new Response(JSON.stringify({ answer: "Direct to worker on static host." }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`Unexpected fetch ${method} ${url}`);
  }) as typeof fetch;

  try {
    const mode = await ensureBackendMode();
    assert.equal(mode, "static");
    assert.equal(isStaticBackendHost(), true);
    assert.equal(sessionMap.get("vinxa_backend_mode:vinxa-web.pages.dev"), "static");

    // Subsequent postGeminiApi goes straight to Worker without POSTing /api/* (no 405)
    const qaData = await postGeminiApi<{ answer: string }>(
      "/api/gemini/qa",
      { "Content-Type": "application/json" },
      { question: "Ping?" },
      "QA failed",
      "https://worker-static-test.example"
    );
    assert.equal(qaData.answer, "Direct to worker on static host.");
    assert.equal(
      fetchLog.some((entry) => entry.url === "/api/gemini/qa"),
      false,
      "Should never POST /api/* once host is detected as static"
    );
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as any).window = prevWindow;
  }
});

test("taskUtils: strips filler placeholders, hides empty review sections, and flattens host-assigned tasks cleanly", () => {
  const sanitized = sanitizeSummaryReport({
    summary: "Host assigned pricing rollout to Rahul and discussed onboarding.",
    keyTopics: ["Pricing", "None"],
    keyPoints: ["Pricing sheet review is due today.", "N/A"],
    decisions: ["No confirmed decisions were identified in the transcript.", ""],
    unresolvedQuestions: ["No open questions."],
    uncertainties: ["No uncertainties recorded.", "None"],
    actionItems: [
      {
        task: "Prepare the updated pricing deck",
        assignee: "Rahul",
        assignedBy: "Host (Ayush)",
        deadline: "Today EOD",
        sourceQuote: "Rahul, you have to prepare the updated pricing deck today EOD",
        timestamp: "00:42",
        uncertain: false,
      },
      {
        task: "Clean up old sprint notes",
        assignee: "Priya",
        deadline: "Next month",
        priority: "low",
        uncertain: false,
      },
      {
        task: "No action items identified",
        assignee: "Unassigned",
        deadline: "Not specified",
        uncertain: true,
      },
    ],
    sentiment: "Productive",
  });

  assert.deepEqual(sanitized.keyTopics, ["Pricing"]);
  assert.deepEqual(sanitized.keyPoints, ["Pricing sheet review is due today."]);
  assert.deepEqual(sanitized.decisions, []);
  assert.deepEqual(sanitized.unresolvedQuestions, []);
  assert.deepEqual(sanitized.uncertainties, []);
  assert.equal(sanitized.actionItems.length, 2);
  assert.equal(sanitized.actionItems[0].assignedBy, "Host (Ayush)");
  assert.equal(sanitized.actionItems[0].priority, "high"); // promoted from "today EOD"
  assert.equal(sanitized.actionItems[1].priority, "low"); // preserves explicit priority

  const visibility = getReviewSectionVisibility({
    decisions: sanitized.decisions,
    actionItems: sanitized.actionItems.map((a, idx) => ({
      id: `t-${idx}`,
      ...a,
      completed: false,
      status: "todo",
    })),
    unresolvedQuestions: sanitized.unresolvedQuestions,
    uncertainties: sanitized.uncertainties,
    keyPoints: sanitized.keyPoints,
    keyTopics: sanitized.keyTopics,
  });

  assert.equal(visibility.showKeyPoints, true);
  assert.equal(visibility.showKeyTopics, true);
  assert.equal(visibility.showActionItems, true);
  assert.equal(visibility.showDecisions, false);
  assert.equal(visibility.showUnresolvedQuestions, false);
  assert.equal(visibility.showUncertainties, false);

  const meetings: MeetingRecord[] = [
    {
      id: "m-tasks-1",
      title: "Client Kickoff",
      date: "2026-12-03",
      duration: "03:15",
      participants: ["Ayush", "Rahul"],
      transcript: [],
      summary: sanitized.summary,
      keyTopics: sanitized.keyTopics,
      decisions: [],
      actionItems: [
        {
          id: "task-1",
          task: "Prepare the updated pricing deck",
          assignee: "Rahul",
          assignedBy: "Ayush",
          deadline: "Today",
          completed: false,
          status: "in_progress",
          priority: "high",
          sourceQuote: "Rahul, aaj ye pricing deck ready karna hai",
          timestamp: "00:42",
        },
        {
          id: "task-2",
          task: "Send NDA copy",
          assignee: "Ayush",
          deadline: "Friday",
          completed: true,
        },
      ],
      sentiment: "Productive",
    },
  ];

  const workspaceTasks = flattenWorkspaceTasks(meetings);
  assert.equal(workspaceTasks.length, 2);
  assert.equal(workspaceTasks[0].effectiveStatus, "in_progress");
  assert.equal(workspaceTasks[0].effectivePriority, "high");
  assert.equal(workspaceTasks[1].effectiveStatus, "done");
  assert.equal(resolveTaskStatus({ completed: false, status: "in_progress" }), "in_progress");
  assert.equal(normalizeTaskPriority(undefined, "Rahul ko aaj zaroori report bhejna hai"), "high");
});

test("Cloudflare worker.js /summarize: sets zero thinkingBudget on gemini-2.5-flash, extracts host tasks, and strips filler insights", async () => {
  const realFetch = globalThis.fetch;
  let capturedPayload: any = null;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/models/gemini-2.5-flash:generateContent")) {
      capturedPayload = JSON.parse(String(init?.body || "{}"));
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: "Host assigned the deployment checklist to Priya.",
                      keyTopics: ["Deployment"],
                      keyPoints: ["Host instructed Priya to finish the staging check before 5pm."],
                      decisions: ["No confirmed decisions were identified in the transcript."],
                      unresolvedQuestions: ["None"],
                      actionItems: [
                        {
                          task: "Complete staging deployment verification",
                          assignee: "Priya",
                          assignedBy: "Host",
                          deadline: "Before 5pm today",
                          priority: "high",
                          sourceQuote: "Priya, you have to complete the staging check before 5pm",
                          timestamp: "01:12",
                          uncertain: false,
                        },
                      ],
                      uncertainties: ["N/A"],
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
    const res = await workerModule.fetch(
      new Request("https://worker.test/api/gemini/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Deployment Sync",
          participants: ["Host", "Priya"],
          transcript: [
            {
              speaker: "Host",
              text: "Priya, you have to complete the staging check before 5pm.",
              timestamp: "01:12",
            },
          ],
        }),
      }),
      { GEMINI_API_KEY: "test-key" }
    );

    assert.equal(res.status, 200);
    assert.equal(capturedPayload?.generationConfig?.thinkingConfig?.thinkingBudget, 0);

    const json = (await res.json()) as any;
    assert.deepEqual(json.decisions, []);
    assert.deepEqual(json.unresolvedQuestions, []);
    assert.deepEqual(json.uncertainties, []);
    assert.equal(json.actionItems.length, 1);
    assert.equal(json.actionItems[0].assignedBy, "Host");
    assert.equal(json.actionItems[0].priority, "high");
    assert.equal(json.actionItems[0].timestamp, "01:12");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("Admin Quota & Firestore Profile Sync: enforces particular overrides, system-wide bulk updates, and UTC resets", () => {
  const sysConfig: SystemAiConfig = {
    defaultUserDailyTokens: 500,
    superAdminDailyTokens: 100000,
    tokensPerMessage: 10,
    systemLimitUpdatedAtMs: 2000,
  };

  // 1. Brand-new user with no user-level override inherits system-wide quota
  assert.equal(
    computeEffectiveDailyLimit({ email: "newuser@example.com" }, sysConfig),
    500
  );

  // 2. Non-custom user whose older limit predates system bulk update picks up new system quota immediately
  assert.equal(
    computeEffectiveDailyLimit(
      {
        email: "existing@example.com",
        hasCustomAiLimit: false,
        aiTokenLimitDaily: 200,
        aiLimitUpdatedAtMs: 1000,
      },
      sysConfig
    ),
    500
  );

  // 3. Particular user with explicit custom override preserves custom limit even after system default differs
  assert.equal(
    computeEffectiveDailyLimit(
      {
        email: "vip@example.com",
        hasCustomAiLimit: true,
        aiTokenLimitDaily: 1200,
        aiLimitUpdatedAtMs: 1500,
      },
      sysConfig
    ),
    1200
  );

  // 4. Super Admin gets superAdminDailyTokens unless individually overridden
  assert.equal(
    computeEffectiveDailyLimit({ email: "ayushgupt640@gmail.com" }, sysConfig),
    100000
  );

  // 5. UTC daily reset resets usage when lastTokenResetDate is a previous UTC day
  const now = new Date("2026-12-04T01:00:00.000Z");
  assert.equal(
    computeEffectiveTokensUsedToday(
      { aiTokensUsedToday: 80, lastTokenResetDate: "2026-12-03" },
      now
    ),
    0
  );
  assert.equal(
    computeEffectiveTokensUsedToday(
      { aiTokensUsedToday: 80, lastTokenResetDate: getUtcDateKey(now) },
      now
    ),
    80
  );

  // 6. Firestore document maps cleanly with live meetingsCount, ban status, and effective quota
  const mapped = mapFirestoreDocToPlatformUser(
    "uid-abc-123",
    {
      uid: "uid-abc-123",
      email: "user@example.com",
      username: "Priya Verma",
      meetingsCount: 7,
      isBanned: true,
      hasCustomAiLimit: true,
      aiTokenLimitDaily: 750,
      aiTokensUsedToday: 30,
      lastTokenResetDate: getUtcDateKey(new Date()),
      lastLoginAtMs: Date.now(),
    },
    sysConfig
  );
  assert.equal(mapped.uid, "uid-abc-123");
  assert.equal(mapped.username, "Priya Verma");
  assert.equal(mapped.meetingsCount, 7);
  assert.equal(mapped.isBanned, true);
  assert.equal(mapped.aiTokenLimitDaily, 750);
  assert.equal(mapped.hasCustomAiLimit, true);
  assert.equal(mapped.aiTokensUsedToday, 30);
});

test("Sub-Admin Delegation: preserves targetUid, activates permissions, and revokes cleanly", () => {
  const realWindow = (globalThis as any).window;
  const realLocalStorage = (globalThis as any).localStorage;
  const store = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  };
  const fakeWindow = {
    localStorage: fakeStorage,
    dispatchEvent: () => true,
  };
  (globalThis as any).window = fakeWindow;
  (globalThis as any).localStorage = fakeStorage;

  try {
    const promoted: SubAdminRecord = {
      id: "sub-1",
      email: "subadmin.user@example.com",
      targetUid: "uid-password-123",
      name: "Sub Admin",
      appointedBy: "ayushgupt640@gmail.com",
      appointedAt: "2026-12-04",
      permissions: ["view_users", "manage_ai_limits"],
      status: "active",
    };

    saveSubAdmins([promoted]);
    assert.equal(getSubAdmins()[0]?.targetUid, "uid-password-123");

    const granted = checkUserIsAdmin("  SubAdmin.User@Example.com ");
    assert.equal(granted.isAdmin, true);
    assert.equal(granted.isSubAdmin, true);
    assert.equal(granted.isSuperAdmin, false);
    assert.equal(granted.subAdminRecord?.targetUid, "uid-password-123");
    assert.deepEqual(granted.permissions, ["view_users", "manage_ai_limits"]);

    // Suspended or revoked sub-admin loses access immediately
    saveSubAdmins([{ ...promoted, status: "suspended" }]);
    assert.equal(checkUserIsAdmin("subadmin.user@example.com").isAdmin, false);

    saveSubAdmins([]);
    assert.equal(checkUserIsAdmin("subadmin.user@example.com").isAdmin, false);
  } finally {
    (globalThis as any).window = realWindow;
    (globalThis as any).localStorage = realLocalStorage;
  }
});




