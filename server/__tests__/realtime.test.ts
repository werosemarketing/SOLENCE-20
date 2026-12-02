import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { registerRealtimeRoutes } from "../realtime";
import { liveVoiceConfig, realtimeTranscript, type LiveVoiceTurn } from "../../shared/realtime";

const sdp = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const userEvent = (id: string, text: string) => ({
  type: "conversation.item.input_audio_transcription.completed", item_id: id, transcript: text,
});
const assistantEvent = (id: string, text: string) => ({
  type: "response.output_audio_transcript.done", item_id: id, transcript: text,
});

async function setup(t: { after: (fn: () => Promise<void>) => void }, enabled = true,
  overrides: Partial<Parameters<typeof registerRealtimeRoutes>[1]> = {}) {
  const app = express();
  let receive = (_event: Record<string, any>) => {};
  let failProvider = false;
  let failSave = false;
  let closed = 0;
  let created = 0;
  const rows: Array<{ id: number; turn: LiveVoiceTurn }> = [];
  registerRealtimeRoutes(app, {
    enabled,
    hasUnlimited: async () => true,
    requireAuth: (req, res, next) => {
      const userId = req.headers.authorization?.replace("Bearer ", "");
      if (!userId) { res.status(401).json({ error: "Authentication required" }); return; }
      req.user = { userId, email: "test@example.invalid" };
      next();
    },
    loadContext: async () => ({ conversationId: 42, instructions: "Solence safety boundaries", language: "es", voice: "onyx" }),
    persistTurn: async (_conversationId, turn, _createdAt, messageId) => {
      if (failSave) throw new Error("Simulated database failure");
      if (messageId) {
        rows.find((r) => r.id === messageId)!.turn = turn;
        return messageId;
      }
      const id = rows.length + 1;
      rows.push({ id, turn });
      return id;
    },
    startCall: async (_offer, config, _userId, onEvent) => {
      if (failProvider) throw new Error("Provider unavailable");
      assert.equal((config as any).audio.input.transcription.language, "es");
      receive = onEvent;
      created++;
      let ended = false;
      return { sdp, close: async () => { if (!ended) { closed++; ended = true; } } };
    },
    ...overrides,
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/chat/realtime`;
  const sessions: Array<{ id: string; user: string }> = [];
  const send = async (body: object, user = "a") => {
    const response = await fetch(base, {
      method: "POST", headers: { "Content-Type": "application/json", ...(user ? { Authorization: `Bearer ${user}` } : {}) },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (response.ok) sessions.push({ id: result.sessionId, user });
    return { response, result };
  };
  const end = async (id: string, user = "a") => {
    const response = await fetch(`${base}/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${user}` } });
    return { response, result: await response.json() };
  };
  t.after(async () => {
    for (const session of sessions) await end(session.id, session.user);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return {
    send, end, emit: (event: Record<string, any>) => receive(event), rows,
    access: async (user = "a") => {
      const response = await fetch(`${base}/access`, {
        headers: user ? { Authorization: `Bearer ${user}` } : {},
      });
      return { response, result: await response.json() };
    },
    failProvider: () => { failProvider = true; },
    failSave: () => { failSave = true; },
    counts: () => ({ closed, created }),
  };
}

test("explicit kill switch disables live voice, even to authenticated callers", async (t) => {
  const app = await setup(t, false);
  assert.equal((await app.send({ sdp })).response.status, 404);
  assert.equal(app.counts().created, 0);
});

test("free users cannot start paid calls or create conversation context", async (t) => {
  let contexts = 0;
  const app = await setup(t, true, {
    hasUnlimited: async () => false,
    loadContext: async () => { contexts++; throw new Error("Must not run"); },
  });
  const { response, result } = await app.send({ sdp });
  assert.equal(response.status, 403);
  assert.equal(result.code, "UNLIMITED_REQUIRED");
  assert.equal(contexts, 0);
  assert.equal(app.counts().created, 0);
});

test("subscription verification errors fail closed before a paid call", async (t) => {
  const app = await setup(t, true, {
    hasUnlimited: async () => { throw new Error("Database unavailable"); },
  });
  assert.equal((await app.send({ sdp })).response.status, 503);
  assert.equal(app.counts().created, 0);
});

test("subscription is checked on every start but cancellation never prevents teardown", async (t) => {
  let subscribed = true;
  const app = await setup(t, true, { hasUnlimited: async () => subscribed });
  const first = await app.send({ sdp });
  assert.equal(first.response.status, 200);
  subscribed = false;
  assert.equal((await app.end(first.result.sessionId)).response.status, 200);
  assert.equal(app.counts().closed, 1);
  assert.equal((await app.send({ sdp })).response.status, 403);
});

test("release access is enabled by default but reports only the authenticated user's entitlement", async (t) => {
  const app = await setup(t, true, {
    enabled: undefined,
    hasUnlimited: async (userId) => userId === "subscriber",
  });
  assert.equal((await app.access("")).response.status, 401);
  const free = await app.access("free");
  assert.equal(free.response.status, 200);
  assert.equal(free.result.allowed, false);
  assert.equal((await app.access("subscriber")).result.allowed, true);
  assert.equal((await app.send({ sdp }, "free")).response.status, 403);
  const paid = await app.send({ sdp }, "subscriber");
  assert.equal(paid.response.status, 200);
  assert.equal(paid.result.maxSeconds, 180);
  assert.equal(app.counts().created, 1);
});

test("free realtime calls use the server-reserved allowance and settle it once", async (t) => {
  const events: string[] = [];
  const allowance = { allowed: true, isPremium: false, dailySeconds: 120, remainingSeconds: 80,
    maxSeconds: 80, resetsAt: new Date(Date.now() + 86400000).toISOString() };
  const app = await setup(t, true, {
    hasUnlimited: async () => false,
    allowanceStore: {
      access: async () => allowance,
      reserve: async () => { events.push("reserve"); return allowance; },
      connect: async () => { events.push("connect"); },
      finish: async () => { events.push("finish"); },
    },
  });
  assert.equal((await app.access()).result.remainingSeconds, 80);
  const call = await app.send({ sdp, maxSeconds: 9000, isPremium: true });
  assert.equal(call.response.status, 200);
  assert.equal(call.result.maxSeconds, 80, "client cannot choose its own quota");
  assert.ok(call.result.expiresAt);
  await app.end(call.result.sessionId);
  await app.end(call.result.sessionId);
  assert.deepEqual(events, ["reserve", "connect", "finish"]);
});

test("exhausted free allowance denies provider calls and context creation", async (t) => {
  const app = await setup(t, true, {
    loadContext: async () => { throw new Error("Context must not be loaded"); },
    allowanceStore: {
      access: async () => { throw new Error("Not used"); },
      reserve: async () => { throw Object.assign(new Error("Daily voice time used."), { status: 429, code: "DAILY_VOICE_LIMIT" }); },
      connect: async () => { throw new Error("Must not connect"); },
      finish: async () => { throw new Error("No reservation was made"); },
    },
  });
  const result = await app.send({ sdp });
  assert.equal(result.response.status, 429);
  assert.equal(result.result.code, "DAILY_VOICE_LIMIT");
  assert.equal(app.counts().created, 0);
});

test("provider startup failures return the unused allowance reservation", async (t) => {
  let settled = 0;
  let connected = 0;
  const app = await setup(t, true, {
    allowanceStore: {
      access: async () => { throw new Error("Not used"); },
      reserve: async () => ({ allowed: true, isPremium: false, remainingSeconds: 120,
        dailySeconds: 120, maxSeconds: 120, resetsAt: new Date(Date.now() + 86400000).toISOString() }),
      connect: async () => { connected++; },
      finish: async () => { settled++; },
    },
  });
  app.failProvider();
  assert.equal((await app.send({ sdp })).response.status, 502);
  assert.equal(connected, 0);
  assert.equal(settled, 1);
});

test("the server ends a call when its reserved free time expires", async (t) => {
  let settled = 0;
  const app = await setup(t, true, {
    allowanceStore: {
      access: async () => { throw new Error("Not used"); },
      reserve: async () => ({ allowed: true, isPremium: false, remainingSeconds: 1,
        dailySeconds: 120, maxSeconds: 1, resetsAt: new Date(Date.now() + 86400000).toISOString() }),
      connect: async () => {},
      finish: async () => { settled++; },
    },
  });
  const call = await app.send({ sdp });
  assert.equal(call.result.maxSeconds, 1);
  await new Promise(resolve => setTimeout(resolve, 1150));
  assert.equal(app.counts().closed, 1);
  assert.equal(settled, 1);
});

test("a stop request on another production instance ends only the owner's stored provider call", async (t) => {
  let hungUp = false;
  const ended = { saved: 2, saveError: false, usageError: false, conversationId: 42 };
  const app = await setup(t, true, {
    hangupCall: async id => { assert.equal(id, "rtc_stored_call"); hungUp = true; },
    allowanceStore: {
      access: async () => { throw new Error("Not used"); },
      reserve: async () => { throw new Error("Not used"); },
      connect: async () => {},
      finish: async () => { throw new Error("Owner already settled"); },
      lookup: async (_id, userId) => userId !== "a" ? null : {
        providerCallId: "rtc_stored_call", conversationId: 42, endResult: hungUp ? ended : null,
      },
    },
  });
  assert.equal((await app.end("stored-session", "other")).response.status, 404);
  assert.equal(hungUp, false);
  assert.deepEqual((await app.end("stored-session")).result, ended);
  assert.equal(hungUp, true);
  assert.deepEqual((await app.end("stored-session")).result, ended);
});

test("live calls require authentication and a bounded valid offer", async (t) => {
  const app = await setup(t);
  assert.equal((await app.send({ sdp }, "")).response.status, 401);
  assert.equal((await app.send({ sdp: "invalid" })).response.status, 400);
  assert.equal((await app.send({ sdp: "v=0" + "x".repeat(64000) })).response.status, 400);
  assert.equal(app.counts().created, 0);
});

test("sessions return only connection data and enforce one active call per user", async (t) => {
  const app = await setup(t);
  const { response, result } = await app.send({ sdp });
  assert.equal(response.status, 200);
  assert.equal(result.maxSeconds, 180);
  assert.equal(result.conversationId, 42);
  assert.equal(result.sdp, sdp);
  assert.deepEqual(Object.keys(result).sort(), ["conversationId", "maxSeconds", "sdp", "sessionId"]);
  assert.equal((await app.send({ sdp })).response.status, 409);
  await app.end(result.sessionId);
  assert.equal((await app.send({ sdp })).response.status, 200);
});

test("only the owner can end a session; repeated teardown is safe", async (t) => {
  const app = await setup(t);
  const { result } = await app.send({ sdp });
  assert.equal((await app.end(result.sessionId, "other")).response.status, 404);
  assert.equal(app.counts().closed, 0);
  assert.equal((await app.end(result.sessionId)).response.status, 200);
  assert.equal((await app.end(result.sessionId)).response.status, 200);
  assert.equal(app.counts().closed, 1);
});

test("provider transcripts are saved once; client-supplied transcripts are ignored", async (t) => {
  const app = await setup(t);
  const { result } = await app.send({ sdp, transcript: "Forged client content" });
  app.emit(userEvent("user-item", "Today felt hard."));
  app.emit(userEvent("user-item", "Today felt hard."));
  app.emit(assistantEvent("assistant-item", "I'm listening."));
  const ended = await app.end(result.sessionId);
  assert.equal(ended.result.saved, 2);
  assert.equal(ended.result.saveError, false);
  assert.deepEqual(app.rows.map((r) => r.turn.text), ["Today felt hard.", "I'm listening."]);
});

test("interrupted output is replaced instead of saving words the user never heard", async (t) => {
  const app = await setup(t);
  const { result } = await app.send({ sdp });
  app.emit(assistantEvent("assistant-item", "An answer that has not finished playing."));
  app.emit({ type: "conversation.item.truncated", item_id: "assistant-item" });
  await app.end(result.sessionId);
  assert.equal(app.rows.length, 1);
  assert.equal(app.rows[0].turn.text, "[Response interrupted by the user.]");
});

test("save failures are reported to the app rather than silently losing turns", async (t) => {
  const app = await setup(t);
  const { result } = await app.send({ sdp });
  app.failSave();
  app.emit(userEvent("item", "Please save this."));
  assert.equal((await app.end(result.sessionId)).result.saveError, true);
});

test("failed provider startup releases the active-call lock", async (t) => {
  const app = await setup(t);
  app.failProvider();
  assert.equal((await app.send({ sdp })).response.status, 502);
  assert.equal((await app.send({ sdp })).response.status, 502);
});

test("development call starts are bounded independently of chat quotas", async (t) => {
  const app = await setup(t);
  for (let i = 0; i < 10; i++) {
    const { result, response } = await app.send({ sdp });
    assert.equal(response.status, 200);
    await app.end(result.sessionId);
  }
  assert.equal((await app.send({ sdp })).response.status, 429);
});

test("configuration supports natural speech and interruptions without replacing standard chat", () => {
  const config = liveVoiceConfig("Safety rules.", "es", "onyx");
  assert.equal(config.model, "gpt-realtime");
  assert.match(config.instructions, /Safety rules/);
  assert.match(config.instructions, /crisis-safety/);
  assert.equal(config.audio.input.turn_detection.interrupt_response, true);
  assert.equal(config.audio.input.transcription.language, "es");
  assert.equal(config.audio.output.voice, "cedar");
  assert.equal(realtimeTranscript({ type: "response.output_audio_transcript.delta", item_id: "a", delta: "partial" }), null);
  assert.equal(realtimeTranscript({ type: "response.output_audio_transcript.done", item_id: "a", transcript: "   " }), null);
});

test("English live calls lock spoken replies as well as transcription to the selected language", () => {
  const config = liveVoiceConfig("Mirror the user's language. Previous reply: Bonjour.", "en", "nova");
  assert.equal(config.audio.input.transcription.language, "en");
  assert.match(config.audio.input.transcription.prompt, /user is speaking English/);
  assert.match(config.audio.input.transcription.prompt, /do not translate/);
  assert.match(config.instructions, /Speak only in English/);
  assert.ok(config.instructions.indexOf("SESSION LANGUAGE POLICY:") > config.instructions.indexOf("Bonjour"));
  assert.match(config.instructions, /takes precedence over instructions to mirror/);
  assert.match(config.instructions, /Do not automatically switch languages/);
  assert.match(config.instructions, /ask them to repeat or clarify in English instead of guessing/);
  assert.match(config.instructions, /Silence and non-speech noise do not require a reply/);
});

test("Spanish live calls use the same stable language policy without imposing English", () => {
  const config = liveVoiceConfig("Safety rules.", "es", "onyx");
  assert.equal(config.audio.input.transcription.language, "es");
  assert.match(config.audio.input.transcription.prompt, /user is speaking Latin American Spanish/);
  assert.match(config.instructions, /Speak only in Latin American Spanish/);
  assert.doesNotMatch(config.instructions, /Speak only in English/);
  assert.match(config.instructions, /before starting a new call/);
});

test("missing or unsupported live voice languages consistently default to English", () => {
  for (const language of ["", "fr", "unknown"]) {
    const config = liveVoiceConfig("Safety rules.", language, "nova");
    assert.equal(config.audio.input.transcription.language, "en");
    assert.match(config.instructions, /Speak only in English/);
    assert.match(config.audio.input.transcription.prompt, /user is speaking English/);
  }
});

test("usage is persisted through start, provider responses and idempotent stop", async (t) => {
  const records: any[] = [];
  const app = await setup(t, true, { usageStore: {
    save: async record => { records.push({ ...record, usage: { ...record.usage } }); },
    summary: async () => { throw new Error("Not used"); },
  } });
  const { result } = await app.send({ sdp });
  app.emit({ type: "response.done", response: { id: "r1", usage: {
    input_tokens: 10, output_tokens: 20,
    input_token_details: { text_tokens: 10, audio_tokens: 0, cached_tokens: 0 },
    output_token_details: { text_tokens: 0, audio_tokens: 20 },
  } } });
  const ended = await app.end(result.sessionId);
  assert.equal(ended.result.usageError, false);
  assert.equal(records[0].status, "starting");
  assert.equal(records.at(-1).status, "ended");
  assert.ok(records.at(-1).connectedAt instanceof Date);
  assert.ok(records.at(-1).endedAt instanceof Date);
  assert.equal(records.at(-1).usage.responses, 1);
  assert.ok(records.at(-1).usage.estimatedUsd > 0);
  const saves = records.length;
  await app.end(result.sessionId);
  assert.equal(records.length, saves);
});

test("failure to initialize persistent usage prevents an untracked paid call", async (t) => {
  const app = await setup(t, true, { usageStore: {
    save: async () => { throw new Error("Database unavailable"); },
    summary: async () => { throw new Error("Not used"); },
  } });
  assert.equal((await app.send({ sdp })).response.status, 502);
  assert.equal(app.counts().created, 0);
});

test("completed live transcripts trigger the existing notes pipeline once, after persistence", async (t) => {
  const finalized: number[] = [];
  const app = await setup(t, true, {
    finalizeConversation: async (conversationId, language) => {
      assert.equal(app.rows.length, 2);
      assert.equal(language, "es");
      finalized.push(conversationId);
    },
  });
  const { result } = await app.send({ sdp });
  app.emit(userEvent("user", "Today felt hard."));
  app.emit(assistantEvent("assistant", "I'm listening."));
  await app.end(result.sessionId);
  await app.end(result.sessionId);
  assert.deepEqual(finalized, [42]);
});
