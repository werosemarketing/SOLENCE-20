import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { actionItems, therapySessions, users } from "../../shared/schema";
import { registerTherapyRoutes } from "../therapy";
import { parseAnalysis } from "../therapy-ai";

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
    { text: "Write three worries", quote: "I agreed to write down three worries." },
    { text: "Meditate daily", quote: "meditate every day" },
  ],
});

test("only advice and tasks quoted from the user's text survive", () => {
  const result = parseAnalysis(raw, source);
  assert.deepEqual(result.report.recommendations.map((r) => r.text), ["Walk before work"]);
  assert.deepEqual(result.actions, ["Write three worries"]);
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
