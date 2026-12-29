import express, { type Express, type RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { LIVE_VOICE_MAX_SECONDS, liveVoiceConfig, realtimeTranscript, type LiveVoiceTurn } from "../shared/realtime";
import { startLiveProviderCall, hangupLiveProviderCall, type LiveProviderStart, type LiveProviderCall } from "./realtime-provider";
import { createLiveUsageTracker, type LiveUsageStore, type LiveUsageRecord } from "./realtime-usage";
import type { LiveAllowanceStore } from "./live-allowance";

// A null conversation means nothing said on the call is stored.
type Context = { conversationId: number | null; instructions: string; language: string; voice: string };
type Options = {
  requireAuth: RequestHandler;
  hasUnlimited: (userId: string) => Promise<boolean>;
  allowanceStore?: LiveAllowanceStore;
  loadContext: (userId: string, conversationId?: number, therapySessionId?: number) => Promise<Context>;
  persistTurn: (conversationId: number, turn: LiveVoiceTurn, createdAt: Date, messageId?: number) => Promise<number>;
  startCall?: LiveProviderStart;
  hangupCall?: (providerCallId: string) => Promise<void>;
  enabled?: boolean;
  usageStore?: LiveUsageStore;
  finalizeConversation?: (conversationId: number, language: string) => Promise<void>;
};
const input = z.object({
  sdp: z.string().min(20).max(64000).refine((s) => s.startsWith("v=0"), "Invalid SDP offer"),
  conversationId: z.number().int().positive().optional(),
  therapySessionId: z.number().int().positive().max(2147483647).optional(),
});

export function registerRealtimeRoutes(app: Express, options: Options) {
  const active = new Map<string, {
    userId: string; conversationId: number | null; call?: LiveProviderCall;
    callPromise?: Promise<LiveProviderCall>; ending?: Promise<void>;
    queue: Promise<void>; seen: Set<string>; saved: number; saveError: boolean;
    ended: boolean; timer?: ReturnType<typeof setTimeout>;
    record: LiveUsageRecord; usageTracker: ReturnType<typeof createLiveUsageTracker>; usageError: boolean;
    language: string;
    maxSeconds: number;
  }>();
  const pending = new Set<string>();
  const starts = new Map<string, number[]>();
  const startCall = options.startCall ?? startLiveProviderCall;
  const gate: RequestHandler = (_req, res, next) => {
    if (!(options.enabled ?? true)) {
      res.status(404).json({ error: "Not found" }); return;
    }
    res.setHeader("Cache-Control", "no-store");
    next();
  };
  app.get("/api/chat/realtime/access", gate, options.requireAuth, async (req, res) => {
    try {
      res.json(options.allowanceStore
        ? await options.allowanceStore.access(req.user!.userId)
        : { allowed: await options.hasUnlimited(req.user!.userId), maxSeconds: LIVE_VOICE_MAX_SECONDS });
    } catch {
      res.status(503).json({ error: "Could not check your voice allowance. Please retry." });
    }
  });
  async function saveUsage(session: NonNullable<ReturnType<typeof active.get>>) {
    if (!options.usageStore) return;
    await options.usageStore.save({ ...session.record, usage: session.usageTracker.snapshot() });
  }
  app.get("/api/chat/realtime/usage", gate, options.requireAuth, async (req, res) => {
    if (!options.usageStore) { res.status(503).json({ error: "Usage tracking is unavailable." }); return; }
    try { res.json(await options.usageStore.summary(req.user!.userId)); }
    catch { res.status(503).json({ error: "Could not load live voice usage. Please retry." }); }
  });
  async function end(id: string) {
    const session = active.get(id);
    if (!session) return;
    session.ended = true;
    if (!session.ending) session.ending = (async () => {
      session.record.endedAt = new Date();
      session.record.status = session.record.connectedAt ? "ended" : "failed";
      clearTimeout(session.timer);
      const call = session.call ?? await session.callPromise?.catch(() => undefined);
      await call?.close().catch(() => { session.saveError = true; });
      await session.queue;
      if (session.usageError) session.record.status = "tracking_error";
      await saveUsage(session).catch(() => { session.usageError = true; });
      await options.allowanceStore?.finish(id, session.record.endedAt!, {
        saved: session.saved, saveError: session.saveError, usageError: session.usageError, conversationId: session.conversationId ?? 0,
      }).catch(() => { session.usageError = true; });
      if (session.conversationId !== null && session.saved >= 2 && !session.saveError && options.finalizeConversation) {
        void options.finalizeConversation(session.conversationId, session.language).catch(() => {
          console.error("Live voice reflection generation failed; history backfill can retry.");
        });
      }
      // Retain the result briefly so retries can confirm saving completed.
      session.timer = setTimeout(() => active.delete(id), 60000);
      session.timer.unref();
    })();
    await session.ending;
  }
  app.post("/api/chat/realtime", gate, express.json({ limit: "70kb" }), options.requireAuth, async (req, res) => {
    const userId = req.user!.userId;
    const parsed = input.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "A valid audio connection offer is required." }); return; }
    try {
      // Production uses the transactional allowance ledger below. This legacy
      // subscription-only branch is retained for isolated route test fixtures.
      if (!options.allowanceStore) {
      if (!await options.hasUnlimited(userId)) {
        res.status(403).json({ code: "UNLIMITED_REQUIRED", error: "Live voice is included with Solence Unlimited. Upgrade or restore your purchase to continue." });
        return;
      }
      }
    } catch {
      res.status(503).json({ error: "Could not verify your Unlimited subscription. Please retry." }); return;
    }
    if (pending.has(userId) || [...active.values()].some((s) => s.userId === userId && !s.ended)) {
      res.status(409).json({ error: "End your current live call before starting another." }); return;
    }
    const now = Date.now();
    for (const [key, times] of starts) {
      const recent = times.filter((time) => now - time < 3600000);
      if (recent.length) starts.set(key, recent); else starts.delete(key);
    }
    const keys = [`user:${userId}`, `ip:${req.ip}`];
    if (active.size >= 30 || keys.some((key) => (starts.get(key)?.length ?? 0) >= 10)) {
      res.status(429).json({ error: "Live voice call limit reached. Try again later." }); return;
    }
    for (const key of keys) starts.set(key, [...(starts.get(key) ?? []), now]);
    pending.add(userId);
    let id: string | undefined;
    let reserved = false;
    let disconnected = false;
    res.on("close", () => {
      if (!res.writableEnded) { disconnected = true; if (id) void end(id); }
    });
    try {
      id = randomUUID();
      const allowance = options.allowanceStore ? await options.allowanceStore.reserve(userId, id) : undefined;
      reserved = !!allowance;
      const ctx = await options.loadContext(userId, parsed.data.conversationId, parsed.data.therapySessionId);
      if (disconnected) {
        if (reserved) await options.allowanceStore!.finish(id, new Date());
        return;
      }
      const session = {
        userId, conversationId: ctx.conversationId,
        queue: Promise.resolve(), seen: new Set<string>(), saved: 0,
        saveError: false, ended: false,
        usageTracker: createLiveUsageTracker(), usageError: false, language: ctx.language,
        maxSeconds: allowance?.maxSeconds ?? LIVE_VOICE_MAX_SECONDS,
        record: {
          id, userId, conversationId: ctx.conversationId, startedAt: new Date(),
          connectedAt: null, endedAt: null, status: "starting", usage: createLiveUsageTracker().snapshot(),
        },
      } as NonNullable<ReturnType<typeof active.get>>;
      active.set(id, session);
      try { await saveUsage(session); }
      catch { throw new Error("Could not start live voice usage tracking. Please retry."); }
      const createdTimes = new Map<string, Date>();
      const messageIds = new Map<string, number>();
      const truncated = new Set<string>();
      session.callPromise = startCall(parsed.data.sdp, liveVoiceConfig(ctx.instructions, ctx.language, ctx.voice), userId, (event) => {
        if (session.usageTracker.observe(event)) {
          session.queue = session.queue.then(() => saveUsage(session)).catch(() => {
            session.usageError = true;
            console.error("Live voice usage could not be saved.");
          });
        }
        const itemId = event.item?.id ?? event.item_id;
        if (typeof itemId === "string" && !createdTimes.has(itemId)) createdTimes.set(itemId, new Date());
        const wasTruncated = event.type === "conversation.item.truncated" && typeof event.item_id === "string";
        if (wasTruncated) truncated.add(event.item_id);
        const turn = wasTruncated
          ? { id: event.item_id as string, role: "assistant" as const, text: "[Response interrupted by the user.]" }
          : realtimeTranscript(event);
        if (!turn || (session.seen.has(turn.id) && !wasTruncated)) return;
        session.seen.add(turn.id);
        const { conversationId } = ctx;
        if (conversationId === null) return;
        session.queue = session.queue.then(async () => {
          try {
            const messageId = messageIds.get(turn.id);
            const savedId = await options.persistTurn(conversationId, {
              ...turn, text: truncated.has(turn.id) ? "[Response interrupted by the user.]" : turn.text,
            }, createdTimes.get(turn.id) ?? new Date(), messageId);
            messageIds.set(turn.id, savedId);
            if (!messageId) session.saved += 1;
          } catch {
            session.saveError = true;
            console.error("Live voice transcript could not be saved.");
          }
        });
      }, () => { if (id) void end(id); });
      session.call = await session.callPromise;
      if (session.ended || disconnected) { await end(id); return; }
      session.record.connectedAt = new Date();
      session.record.status = "active";
      session.timer = setTimeout(() => { if (id) void end(id); }, session.maxSeconds * 1000);
      session.timer.unref();
      if (options.allowanceStore) await options.allowanceStore.connect(id, session.record.connectedAt, session.call.providerCallId);
      try { await saveUsage(session); }
      catch { throw new Error("Could not save live voice usage tracking. Please retry."); }
      if (session.ended || disconnected) { await end(id); return; }
      res.json({
        sessionId: id, sdp: session.call.sdp, conversationId: ctx.conversationId,
        maxSeconds: session.maxSeconds,
        ...(allowance ? { expiresAt: new Date(session.record.connectedAt.getTime() + session.maxSeconds * 1000).toISOString() } : {}),
      });
    } catch (error) {
      if (id && active.has(id)) await end(id);
      else if (id && reserved) await options.allowanceStore!.finish(id, new Date()).catch(() => {});
      const denied = error as { status?: number; code?: string; access?: unknown };
      const status = [401, 409, 429].includes(denied?.status ?? 0) ? denied.status! : 502;
      if (!disconnected) res.status(status).json({
        error: error instanceof Error ? error.message : "Could not start live voice.",
        ...(denied?.code ? { code: denied.code, access: denied.access } : {}),
      });
    } finally { pending.delete(userId); }
  });
  app.delete("/api/chat/realtime/:id", gate, options.requireAuth, async (req, res) => {
    const id = String(req.params.id);
    const session = active.get(id);
    if (!session || session.userId !== req.user!.userId) {
      // Production autoscaling does not guarantee the stop request returns to
      // the process that created the call. Authorize via the durable ledger.
      if (options.allowanceStore?.lookup) {
        try {
          const record = await options.allowanceStore.lookup(id, req.user!.userId);
          if (record?.endResult) { res.json(record.endResult); return; }
          if (record?.providerCallId) {
            await (options.hangupCall ?? hangupLiveProviderCall)(record.providerCallId);
            for (let attempt = 0; attempt < 8; attempt++) {
              const finished = await options.allowanceStore.lookup(id, req.user!.userId);
              if (finished?.endResult) { res.json(finished.endResult); return; }
              await new Promise(resolve => setTimeout(resolve, 250));
            }
            // The owner may have restarted. The provider has confirmed hangup,
            // so settle the budget, but do not pretend all transcripts saved.
            const result = { saved: 0, saveError: true, usageError: true, conversationId: record.conversationId ?? 0 };
            await options.allowanceStore.finish(id, new Date(), result);
            res.json(result); return;
          }
        } catch {
          res.status(503).json({ error: "Could not confirm the call ended. Please retry." }); return;
        }
      }
      res.status(404).json({ error: "Live call not found." }); return;
    }
    await end(id);
    res.json({ saved: session.saved, saveError: session.saveError, conversationId: session.conversationId ?? 0,
      usageError: session.usageError });
  });
}
