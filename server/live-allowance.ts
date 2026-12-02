import { and, desc, eq, gt, gte, lte, isNull, sql } from "drizzle-orm";
import { db } from "./db";
import { liveVoiceAllowances, liveVoiceSessions, referralCredits, users } from "../shared/schema";
import type { LiveVoiceAccess } from "../shared/realtime";
import { LiveAllowanceError, rollingVoiceUsage, voiceAccess, chargedVoiceSeconds } from "./live-allowance-policy";
export type LiveAllowanceStore = {
  access(userId: string): Promise<LiveVoiceAccess>;
  reserve(userId: string, id: string): Promise<LiveVoiceAccess>;
  connect(id: string, connectedAt: Date, providerCallId?: string): Promise<void>;
  finish(id: string, endedAt: Date, result?: LiveEndResult): Promise<void>;
  lookup?(id: string, userId: string): Promise<{
    providerCallId: string | null; endResult: LiveEndResult | null; conversationId: number | null;
  } | null>;
};
type LiveEndResult = { saved: number; saveError: boolean; usageError: boolean; conversationId: number };

// Each unfinalized free reservation counts at its full size. A process crash
// cannot restore spent time or let another device overspend the daily budget.
export function createLiveAllowanceStore(database = db, clock = () => new Date()): LiveAllowanceStore {
  async function accessIn(tx: Pick<typeof db, "select">, userId: string, now: Date, premium: boolean) {
    // Referral rewards already grant temporary Unlimited access in standard
    // chat. Honor that same existing benefit in the new default voice path.
    if (!premium) {
      const [credit] = await tx.select({ id: referralCredits.id }).from(referralCredits).where(and(
        eq(referralCredits.userId, userId), lte(referralCredits.startsAt, now), gt(referralCredits.endsAt, now),
      )).limit(1);
      premium = !!credit;
    }
    const reservations = await tx.select({
      startedAt: liveVoiceAllowances.startedAt, endedAt: liveVoiceAllowances.endedAt,
      expiresAt: liveVoiceAllowances.expiresAt, chargedSeconds: liveVoiceAllowances.chargedSeconds,
      maxSeconds: liveVoiceAllowances.maxSeconds,
    }).from(liveVoiceAllowances).where(and(
      eq(liveVoiceAllowances.userId, userId), eq(liveVoiceAllowances.isFree, true),
      sql`(${liveVoiceAllowances.chargedSeconds} is null or ${liveVoiceAllowances.chargedSeconds} > 0)`,
    )).orderBy(desc(liveVoiceAllowances.startedAt)).limit(121);
    // Each charged call uses at least one second. At most 120 such calls
    // can belong to a budget; older history cannot change its remaining time.
    const { used, lastUsedAt } = rollingVoiceUsage(reservations, now);
    return voiceAccess(premium, used, now, lastUsedAt);
  }
  return {
    async access(userId) {
      const [user] = await database.select({ premium: users.isPremium }).from(users).where(eq(users.id, userId));
      if (!user) throw new LiveAllowanceError(401, "SIGN_IN_REQUIRED", "Please sign in again.");
      return accessIn(database, userId, clock(), user.premium);
    },
    async reserve(userId, id) {
      return database.transaction(async tx => {
        // The user row is shared across app instances and devices. All starts
        // serialize here before reading usage and reserving the remaining time.
        const [user] = await tx.select({ premium: users.isPremium }).from(users)
          .where(eq(users.id, userId)).for("update");
        if (!user) throw new LiveAllowanceError(401, "SIGN_IN_REQUIRED", "Please sign in again.");
        const now = clock();
        const [recent] = await tx.select({ count: sql<number>`count(*)::int` })
          .from(liveVoiceAllowances).where(and(
            eq(liveVoiceAllowances.userId, userId),
            gte(liveVoiceAllowances.startedAt, new Date(now.getTime() - 3600000)),
          ));
        if ((recent?.count ?? 0) >= 10) throw new LiveAllowanceError(429, "VOICE_START_LIMIT",
          "Voice call limit reached. You can start up to 10 calls per hour. Please try again later.");
        const [active] = await tx.select({ id: liveVoiceAllowances.id }).from(liveVoiceAllowances).where(and(
          eq(liveVoiceAllowances.userId, userId), isNull(liveVoiceAllowances.endedAt),
          gt(liveVoiceAllowances.expiresAt, now),
        )).limit(1);
        if (active) throw new LiveAllowanceError(409, "CALL_ACTIVE", "End your current call before starting another.");
        const access = await accessIn(tx, userId, now, user.premium);
        if (!access.allowed) throw new LiveAllowanceError(429, "DAILY_VOICE_LIMIT",
          "Your 2 free voice minutes are used. They reset 24 hours after your last voice use, or you can upgrade to Unlimited.", access);
        await tx.insert(liveVoiceAllowances).values({
          id, userId, isFree: !access.isPremium, startedAt: now, maxSeconds: access.maxSeconds,
          // Allow for the bounded provider handshake before the connected clock.
          expiresAt: new Date(now.getTime() + (access.maxSeconds + 60) * 1000),
        });
        return access;
      });
    },
    async connect(id, connectedAt, providerCallId) {
      const [reservation] = await database.select().from(liveVoiceAllowances).where(eq(liveVoiceAllowances.id, id));
      if (!reservation || reservation.endedAt) throw new Error("Voice allowance reservation is no longer active.");
      await database.update(liveVoiceAllowances).set({
        connectedAt, providerCallId, expiresAt: new Date(connectedAt.getTime() + reservation.maxSeconds * 1000),
      }).where(and(eq(liveVoiceAllowances.id, id), isNull(liveVoiceAllowances.endedAt)));
    },
    async finish(id, endedAt, result) {
      await database.transaction(async tx => {
        const [reservation] = await tx.select().from(liveVoiceAllowances)
          .where(eq(liveVoiceAllowances.id, id)).for("update");
        if (!reservation) return;
        if (reservation.endedAt) {
          if (result) await tx.update(liveVoiceAllowances).set({ endResult: result }).where(eq(liveVoiceAllowances.id, id));
          return;
        }
        await tx.update(liveVoiceAllowances).set({
          endedAt, chargedSeconds: chargedVoiceSeconds(reservation.maxSeconds, reservation.connectedAt, endedAt),
          ...(result ? { endResult: result } : {}),
        }).where(eq(liveVoiceAllowances.id, id));
      });
    },
    async lookup(id, userId) {
      const [record] = await database.select({
        providerCallId: liveVoiceAllowances.providerCallId, endResult: liveVoiceAllowances.endResult,
        conversationId: liveVoiceSessions.conversationId,
      }).from(liveVoiceAllowances).leftJoin(liveVoiceSessions, eq(liveVoiceSessions.id, liveVoiceAllowances.id))
        .where(and(eq(liveVoiceAllowances.id, id), eq(liveVoiceAllowances.userId, userId))).limit(1);
      return record ?? null;
    },
  };
}
export const liveAllowanceStore = createLiveAllowanceStore();
