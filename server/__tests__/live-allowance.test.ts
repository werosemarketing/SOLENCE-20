import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { voiceAccess, rollingVoiceUsage, chargedVoiceSeconds } from "../live-allowance-policy";

test("free accounts get 120 seconds, reset 24 hours after last use, and leave Unlimited unchanged", () => {
  const now = new Date("2026-11-13T13:00:00Z");
  const free = voiceAccess(false, 0, now);
  assert.equal(free.remainingSeconds, 120);
  assert.equal(free.maxSeconds, 120);
  assert.equal(free.resetsAt, null);
  const lastUsed = new Date("2026-11-13T12:30:00Z");
  assert.equal(voiceAccess(false, 90, now, lastUsed).maxSeconds, 30);
  assert.equal(voiceAccess(false, 120, now, lastUsed).allowed, false);
  assert.equal(voiceAccess(false, 200, now, lastUsed).remainingSeconds, 0);
  assert.equal(voiceAccess(false, 90, now, lastUsed).resetsAt, "2026-11-14T12:30:00.000Z");
  assert.equal(voiceAccess(false, 120, new Date("2026-11-14T12:30:00Z"), lastUsed).remainingSeconds, 120);
  assert.equal(voiceAccess(true, 120, now, lastUsed).maxSeconds, 180);
  assert.equal(voiceAccess(true, 120, now, lastUsed).allowed, true);
});

test("midnight no longer truncates free calls; partial connected seconds round up", () => {
  const now = new Date("2026-11-13T23:59:50Z");
  assert.equal(voiceAccess(false, 0, now).maxSeconds, 120);
  assert.equal(chargedVoiceSeconds(120, null, now), 0);
  assert.equal(chargedVoiceSeconds(120, now, new Date(now.getTime() + 30100)), 31);
  assert.equal(chargedVoiceSeconds(120, now, new Date(now.getTime() + 200000)), 120);
  assert.equal(chargedVoiceSeconds(120, now, new Date(now.getTime() - 1000)), 0);
});

test("later use moves the reset and retains the whole budget until 24 hours of inactivity", () => {
  const row = (start: string, end: string, chargedSeconds: number) => ({
    startedAt: new Date(start), endedAt: new Date(end), expiresAt: new Date(end),
    chargedSeconds, maxSeconds: 120,
  });
  const rows = [
    row("2026-11-13T19:00:00Z", "2026-11-13T19:00:02Z", 0),
    row("2026-11-13T17:00:00Z", "2026-11-13T17:00:30Z", 30),
    row("2026-11-13T13:00:00Z", "2026-11-13T13:00:20Z", 20),
    row("2026-11-12T09:00:00Z", "2026-11-12T09:00:50Z", 50),
  ];
  const now = new Date("2026-11-14T14:00:00Z");
  const usage = rollingVoiceUsage(rows, now);
  assert.equal(usage.used, 50, "older seconds do not individually expire");
  assert.equal(usage.lastUsedAt?.toISOString(), "2026-11-13T17:00:30.000Z", "failed attempts do not postpone reset");
  const access = voiceAccess(false, usage.used, now, usage.lastUsedAt);
  assert.equal(access.remainingSeconds, 70);
  assert.equal(access.resetsAt, "2026-11-14T17:00:30.000Z");
  assert.equal(rollingVoiceUsage(rows, new Date("2026-11-14T17:00:30Z")).used, 0);
});

test("database ledger serializes devices, settles once, restores failed attempts and survives restarts", {
  skip: process.env.TEST_LIVE_ALLOWANCE_DB !== "1",
}, async () => {
  const { db } = await import("../db");
  const { createLiveAllowanceStore } = await import("../live-allowance");
  const { users, liveVoiceAllowances, referralCredits } = await import("../../shared/schema");
  const { eq } = await import("drizzle-orm");
  const userId = randomUUID();
  let now = new Date("2026-11-13T13:00:00Z");
  const store = createLiveAllowanceStore(db, () => now);
  await db.insert(users).values({ id: userId, email: `allowance-${userId}@example.invalid` });
  try {
    const ids = [randomUUID(), randomUUID()];
    const concurrent = await Promise.allSettled(ids.map(id => store.reserve(userId, id)));
    assert.equal(concurrent.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(concurrent.filter(r => r.status === "rejected").length, 1);
    const firstId = ids[concurrent.findIndex(r => r.status === "fulfilled")];
    assert.equal((await store.access(userId)).remainingSeconds, 0, "unsettled time is reserved, not available to another device");
    await store.connect(firstId, now);
    now = new Date(now.getTime() + 30100);
    await store.finish(firstId, now);
    await store.finish(firstId, new Date(now.getTime() + 90000));
    assert.equal((await store.access(userId)).remainingSeconds, 89, "duplicate end cannot double charge");
    const firstReset = (await store.access(userId)).resetsAt;
    now = new Date(now.getTime() + 2 * 3600000);
    const failedId = randomUUID();
    assert.equal((await store.reserve(userId, failedId)).maxSeconds, 89);
    await store.finish(failedId, now);
    assert.equal((await store.access(userId)).remainingSeconds, 89, "no connected audio means no charge");
    assert.equal((await store.access(userId)).resetsAt, firstReset, "failed calls do not move the last-use reset");
    const secondId = randomUUID();
    assert.equal((await store.reserve(userId, secondId)).maxSeconds, 89);
    await store.connect(secondId, now);
    now = new Date(now.getTime() + 89000);
    await store.finish(secondId, now);
    assert.equal((await store.access(userId)).lastUsedAt, now.toISOString());
    assert.equal((await store.access(userId)).resetsAt, new Date(now.getTime() + 86400000).toISOString(),
      "using remaining time restarts the 24-hour wait");
    const restarted = createLiveAllowanceStore(db, () => now);
    assert.equal((await restarted.access(userId)).allowed, false);
    await assert.rejects(restarted.reserve(userId, randomUUID()), (e: any) => e.code === "DAILY_VOICE_LIMIT");
    const lastUsedAt = new Date(now);
    now = new Date("2026-11-14T00:00:01Z");
    assert.equal((await restarted.access(userId)).remainingSeconds, 0, "midnight cannot reset the budget");
    now = new Date(lastUsedAt.getTime() + 86400000 - 1);
    assert.equal((await restarted.access(userId)).remainingSeconds, 0);
    now = new Date(lastUsedAt.getTime() + 86400000);
    assert.equal((await restarted.access(userId)).remainingSeconds, 120);
    await db.update(users).set({ isPremium: true }).where(eq(users.id, userId));
    const paidId = randomUUID();
    assert.equal((await restarted.reserve(userId, paidId)).maxSeconds, 180);
    await restarted.connect(paidId, now);
    now = new Date(now.getTime() + 180000);
    await restarted.finish(paidId, now);
    await db.update(users).set({ isPremium: false }).where(eq(users.id, userId));
    assert.equal((await restarted.access(userId)).remainingSeconds, 120, "paid calls do not spend the free allowance");
    const crashId = randomUUID();
    await restarted.reserve(userId, crashId);
    now = new Date(now.getTime() + 3600000);
    assert.equal((await createLiveAllowanceStore(db, () => now).access(userId)).allowed, false,
      "a crashed process cannot restore an unfinalized reservation");
    const rows = await db.select().from(liveVoiceAllowances).where(eq(liveVoiceAllowances.userId, userId));
    assert.equal(rows.length, 5);
    await db.insert(referralCredits).values({
      userId, source: "referee", startsAt: new Date(now.getTime() - 1000), endsAt: new Date(now.getTime() + 86400000),
    });
    assert.equal((await restarted.access(userId)).isPremium, true, "existing Unlimited referral rewards remain valid");
    const referralCall = randomUUID();
    assert.equal((await restarted.reserve(userId, referralCall)).maxSeconds, 180);
    await restarted.finish(referralCall, now);
  } finally {
    await db.delete(referralCredits).where(eq(referralCredits.userId, userId));
    await db.delete(users).where(eq(users.id, userId));
  }
});
