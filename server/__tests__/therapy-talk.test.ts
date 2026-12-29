import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { therapySessions, users } from "../../shared/schema";
import { buildSessionTalkContext, verifiedSources } from "../therapy-talk";

test("a talk sees this session and the owner's others, never someone else's", async (t) => {
  const owner = randomUUID();
  const other = randomUUID();
  await db.insert(users).values([owner, other].map((id) => ({ id, email: `talk-${id}@example.invalid` })));
  t.after(async () => {
    await db.delete(users).where(eq(users.id, owner));
    await db.delete(users).where(eq(users.id, other));
  });
  const report = {
    overview: "Earlier talk about sleep", takeaways: [], topics: [], realizations: [],
    recommendations: [], observations: [], nextTopics: [],
  };
  const base = { userId: owner, inputType: "notes", status: "ready", report };
  const [current, , foreign] = await db.insert(therapySessions).values([
    { ...base, sessionDate: "2026-12-20", sourceText: "Work stress this week" },
    { ...base, sessionDate: "2026-12-01", sourceText: "older notes" },
    { ...base, userId: other, sessionDate: "2026-12-02", sourceText: "secret of another person",
      report: { ...report, overview: "another person's overview" } },
  ]).returning();
  const context = await buildSessionTalkContext(owner, current.id);
  assert.match(context, /Work stress this week/);
  assert.match(context, /Earlier talk about sleep/);
  assert.doesNotMatch(context, /another person/);
  await assert.rejects(buildSessionTalkContext(owner, foreign.id));
});

test("only passages that really exist are offered as sources", () => {
  const sessions = [{ id: 1, sessionDate: "2026-12-20", sourceText: "[0:30] Therapist: Try a short walk before work." }];
  assert.equal(verifiedSources(["Try a short walk before work."], sessions)[0].sessionId, 1);
  assert.deepEqual(verifiedSources(["Try a short walk before bed and take medication", "made up words here"], sessions), []);
});
