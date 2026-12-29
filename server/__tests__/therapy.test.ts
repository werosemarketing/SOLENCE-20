import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { actionItems, audioChunks, therapySessions, users } from "../../shared/schema";
import { registerTherapyRoutes } from "../therapy";
import { parseAnalysis } from "../therapy-ai";
import { isSupportedMedia } from "../therapy-audio";

const source = "My therapist said, \"Try a short walk before work.\" I agreed to write down three worries.";
const raw = JSON.stringify({
  title: "Work worries",
  overview: "Talked about work.",
  topics: ["work"],
  recommendations: [
    { text: "Walk before work", quote: "try a short walk before work" },
    { text: "Start medication", quote: "you should start medication" },
    { text: "No quote" },
  ],
  actions: [
    { title: "Write three worries", quote: "write down three worries", agreement: "I agreed to write down three worries" },
    { title: "Write three worries", quote: "write down three worries", agreement: "I agreed" },
    { title: "Walk before work", quote: "Try a short walk before work", agreement: "yes I will do it" },
    { title: "Meditate daily", quote: "meditate every day", agreement: "I agreed" },
  ],
});

test("only advice and tasks quoted from the user's text survive", () => {
  const result = parseAnalysis(raw, source);
  assert.deepEqual(result.report.recommendations.map((r) => r.text), ["Walk before work"]);
  assert.deepEqual(result.actions.map((a) => a.title), ["Write three worries"], "agreed tasks only, merged");
  assert.equal(result.report.recommendations[0].kind, "recommendation");
  const timed = parseAnalysis(raw, "[0:05] Speaker A: Try a short walk before work.\n[1:10] Speaker B: I agreed to write down three worries.");
  assert.equal(timed.report.recommendations[0].timestamp, "0:05");
  assert.equal(timed.actions[0].timestamp, "1:10");
  assert.throws(() => parseAnalysis("{}", source));
});

test("sessions are private, searchable, editable and deletable", async (t) => {
  const app = express();
  app.use(express.json());
  let fail = true;
  let calls = 0;
  registerTherapyRoutes(app, {
    requireAuth: (req, _res, next) => {
      req.user = { userId: req.headers.authorization!, email: "t@example.invalid" };
      next();
    },
    analyze: async (text) => {
      calls++;
      if (fail) throw new Error("provider down");
      return parseAnalysis(raw, text);
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const owner = randomUUID();
  const other = randomUUID();
  await db.insert(users).values([owner, other].map((id) => ({ id, email: `therapy-${id}@example.invalid` })));
  t.after(async () => {
    server.close();
    await db.delete(users).where(eq(users.id, owner));
    await db.delete(users).where(eq(users.id, other));
  });
  const call = async (method: string, path: string, body?: unknown, user = owner) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/therapy${path}`, {
      method,
      headers: { Authorization: user, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: res.status === 204 ? null : await res.json() };
  };
  const input = { sessionDate: "2026-12-01", inputType: "notes", sourceText: source };
  assert.equal((await call("POST", "/sessions", { ...input, sessionDate: "2026-02-31" })).status, 400);
  const created = await call("POST", "/sessions", input);
  assert.equal(created.status, 201);
  assert.equal(created.data.stalled, true);
  const path = `/sessions/${created.data.id}`;

  for (const [method, url, body] of [
    ["GET", path], ["PATCH", path, { title: "x" }], ["DELETE", path],
    ["POST", `${path}/analyze`], ["POST", `${path}/actions`, { text: "x" }],
  ] as const) {
    assert.equal((await call(method, url, body, other)).status, 404, `${method} ${url}`);
  }
  assert.equal(calls, 0);

  assert.equal((await call("POST", `${path}/analyze`)).data.status, "failed");
  fail = false;
  const ready = (await call("POST", `${path}/analyze`)).data;
  assert.equal(ready.status, "ready");
  assert.equal(ready.title, "Work worries");
  assert.equal(ready.actions.length, 1);
  await call("POST", `${path}/analyze`);
  assert.equal(calls, 2, "a ready report is never regenerated");

  assert.equal((await call("GET", "/sessions?q=WALK")).data.sessions.length, 1);
  assert.equal((await call("GET", "/sessions?q=zebra")).data.sessions.length, 0);
  assert.equal((await call("GET", "/sessions", undefined, other)).data.sessions.length, 0);

  const edited = await call("PATCH", path, { report: { ...ready.report, overview: "Corrected." } });
  assert.equal(edited.data.report.overview, "Corrected.");
  const action = `/actions/${ready.actions[0].id}`;
  assert.equal((await call("PATCH", action, { completed: true }, other)).status, 404);
  assert.equal((await call("DELETE", action, undefined, other)).status, 404);
  assert.equal((await call("PATCH", action, { completed: true })).status, 204);
  assert.equal((await call("GET", "/sessions")).data.sessions[0].openActions, 0);

  assert.equal((await call("DELETE", path)).status, 204);
  assert.equal((await db.select().from(therapySessions).where(eq(therapySessions.userId, owner))).length, 0);
  assert.equal((await db.select().from(actionItems).where(eq(actionItems.userId, owner))).length, 0);
});

test("uploaded audio is private, transcribed once, then deleted", async (t) => {
  const app = express();
  app.use(express.json());
  let fail = true;
  let received = "";
  registerTherapyRoutes(app, {
    requireAuth: (req, _res, next) => {
      req.user = { userId: req.headers.authorization!, email: "t@example.invalid" };
      next();
    },
    transcribe: async (parts) => {
      if (fail) throw new Error("provider down");
      received = parts.map(String).join("|");
      return "Speaker A: How was your week at work?";
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const owner = randomUUID();
  await db.insert(users).values({ id: owner, email: `therapy-${owner}@example.invalid` });
  t.after(async () => {
    server.close();
    await db.delete(users).where(eq(users.id, owner));
  });
  const call = async (method: string, path: string, body?: unknown, user = owner) => {
    const raw = typeof body === "string";
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/therapy${path}`, {
      method,
      headers: { Authorization: user, "Content-Type": raw ? "application/octet-stream" : "application/json" },
      body: raw ? body : body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: res.status === 204 ? null : await res.json() };
  };
  const input = { sessionDate: "2026-12-01", inputType: "recording" };
  assert.equal((await call("POST", "/recordings", input)).status, 400, "consent is required");
  const created = await call("POST", "/recordings", { ...input, consent: true });
  assert.equal(created.data.status, "uploading");
  const path = `/sessions/${created.data.id}`;
  assert.equal((await call("PUT", `${path}/audio/0/0`, "ab", randomUUID())).status, 404);
  assert.equal((await call("POST", `${path}/analyze`)).status, 400);
  for (const [url, data] of [["0/1", "cd"], ["0/0", "ab"], ["1/0", "ef"], ["1/0", "gh"]]) {
    assert.equal((await call("PUT", `${path}/audio/${url}`, data)).status, 204);
  }
  assert.equal((await call("POST", `${path}/transcribe`, { parts: [3, 1] })).status, 400);
  assert.equal((await call("POST", `${path}/transcribe`, { parts: [2, 1] })).data.status, "failed");
  fail = false;
  const done = (await call("POST", `${path}/transcribe`)).data;
  assert.equal(done.status, "transcribed");
  assert.equal(received, "abcd|gh");
  assert.equal((await db.select().from(audioChunks).where(eq(audioChunks.sessionId, created.data.id))).length, 0);
  assert.equal((await call("PUT", `${path}/audio/0/0`, "ab")).status, 400);
});

test("playlists and unknown files are not handed to ffmpeg", () => {
  assert.equal(isSupportedMedia(Buffer.from("#EXTM3U\n#EXT-X-VERSION:3\n")), false);
  assert.equal(isSupportedMedia(Buffer.from("\0\0\0\x18ftypM4A \0\0\0\0", "latin1")), true);
});

test("home, appointment and journal are private to their owner", async (t) => {
  const app = express();
  app.use(express.json());
  registerTherapyRoutes(app, {
    requireAuth: (req, _res, next) => {
      req.user = { userId: req.headers.authorization!, email: "t@example.invalid" };
      next();
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const owner = randomUUID();
  const other = randomUUID();
  await db.insert(users).values([owner, other].map((id) => ({ id, email: `therapy-${id}@example.invalid` })));
  t.after(async () => {
    server.close();
    await db.delete(users).where(eq(users.id, owner));
    await db.delete(users).where(eq(users.id, other));
  });
  const call = async (method: string, path: string, body?: unknown, user = owner) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/therapy${path}`, {
      method,
      headers: { Authorization: user, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: res.status === 204 ? null : await res.json() };
  };
  const scheduledAt = new Date(Date.now() + 86_400_000).toISOString();
  assert.equal((await call("PUT", "/appointment", { scheduledAt, notes: "ask about sleep" })).status, 204);
  assert.equal((await call("GET", "/home")).data.appointment.notes, "ask about sleep");
  assert.equal((await call("GET", "/home", undefined, other)).data.appointment, null);
  await call("PUT", "/appointment", { scheduledAt: "2020-01-01T10:00:00.000Z" });
  assert.equal((await call("GET", "/home")).data.appointment, null, "past appointments are not upcoming");

  assert.equal((await call("POST", "/journal", { body: "  " })).status, 400);
  await call("POST", "/journal", { body: "A hard day" });
  const [entry] = (await call("GET", "/journal")).data.entries;
  assert.equal((await call("GET", "/journal", undefined, other)).data.entries.length, 0);
  assert.equal((await call("PATCH", `/journal/${entry.id}`, { body: "x" }, other)).status, 404);
  assert.equal((await call("DELETE", `/journal/${entry.id}`, undefined, other)).status, 404);
  assert.equal((await call("DELETE", `/journal/${entry.id}`)).status, 204);
});
