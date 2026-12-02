import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { voiceAccess, chargedVoiceSeconds } from "../live-allowance-policy";

test("free accounts get exactly 120 connected seconds per UTC day; Unlimited keeps its call cap", () => {
  const now = new Date("2026-11-13T13:00:00Z");
  const free = voiceAccess(false, 0, now);
  assert.equal(free.remainingSeconds, 120);
  assert.equal(free.maxSeconds, 120);
  assert.equal(free.resetsAt, "2026-11-14T00:00:00.000Z");
  assert.equal(voiceAccess(false, 90, now).maxSeconds, 30);
  assert.equal(voiceAccess(false, 120, now).allowed, false);
  assert.equal(voiceAccess(false, 200, now).remainingSeconds, 0);
  assert.equal(voiceAccess(true, 120, now).maxSeconds, 180);
  assert.equal(voiceAccess(true, 120, now).allowed, true);
});

test("free calls cannot reserve time beyond midnight; partial connected seconds round up", () => {
  const now = new Date("2026-11-13T23:59:50Z");
  assert.equal(voiceAccess(false, 0, now).maxSeconds, 10);
  assert.equal(chargedVoiceSeconds(120, null, now), 0);
  assert.equal(chargedVoiceSeconds(120, now, new Date(now.getTime() + 30100)), 31);
  assert.equal(chargedVoiceSeconds(120, now, new Date(now.getTime() + 200000)), 120);
  assert.equal(chargedVoiceSeconds(120, now, new Date(now.getTime() - 1000)), 0);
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
    const failedId = randomUUID();
    assert.equal((await store.reserve(userId, failedId)).maxSeconds, 89);
    await store.finish(failedId, now);
    assert.equal((await store.access(userId)).remainingSeconds, 89, "no connected audio means no charge");
    const secondId = randomUUID();
    assert.equal((await store.reserve(userId, secondId)).maxSeconds, 89);
    await store.connect(secondId, now);
    now = new Date(now.getTime() + 89000);
    await store.finish(secondId, now);
    const restarted = createLiveAllowanceStore(db, () => now);
    assert.equal((await restarted.access(userId)).allowed, false);
    await assert.rejects(restarted.reserve(userId, randomUUID()), (e: any) => e.code === "DAILY_VOICE_LIMIT");
    now = new Date("2026-11-14T00:00:01Z");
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
