import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { and, asc, desc, eq, gt, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { db } from "./db";
import {
  actionItems, audioChunks, journalEntries, therapyAppointments, therapySessions, users,
} from "../shared/schema";
import {
  actionDetailsSchema,
  actionTextSchema,
  askSchema,
  topicsSchema,
  type Preparation,
  appointmentSchema,
  journalSchema,
  type HomeData,
  CHUNK_BYTES,
  MAX_AUDIO_BYTES,
  MAX_PARTS,
  MAX_SOURCE_CHARS,
  newRecordingSchema,
  newSessionSchema,
  updateSessionSchema,
  type SessionDetail,
  type SessionStatus,
} from "../shared/therapy";
import { analyzeSession, type Analyze } from "./therapy-ai";
import { transcribeAudio, type Transcribe } from "./therapy-audio";
import { answerQuestion, type Answer } from "./therapy-talk";

// A report still "processing" after this long lost its request and can retry.
const STALE_MS = 3 * 60_000;
const ANALYSES_PER_HOUR = 10;
const TRANSCRIPTIONS_PER_HOUR = 6;
// Long recordings take longer to transcribe than a report takes to write.
const TRANSCRIBE_STALE_MS = 15 * 60_000;

type Row = typeof therapySessions.$inferSelect;

const actionColumns = {
  id: actionItems.id, text: actionItems.text, completed: actionItems.completed,
  source: actionItems.source, details: actionItems.details, quote: actionItems.quote,
  timestamp: actionItems.timestamp, sessionId: actionItems.sessionId,
};

const isStalled = (row: Row) =>
  (row.status === "processing" || row.status === "transcribing") &&
  (!row.processingStartedAt ||
    Date.now() - row.processingStartedAt.getTime() >
      (row.status === "processing" ? STALE_MS : TRANSCRIBE_STALE_MS));

// Audio left behind by abandoned or failed attempts is removed after a day.
const purgeOldAudio = () =>
  db.delete(audioChunks)
    .where(lt(audioChunks.createdAt, sql`now() - interval '24 hours'`))
    .catch(() => console.error("Audio cleanup failed"));

const base = (row: Row) => ({
  id: row.id,
  title: row.title,
  sessionDate: row.sessionDate,
  durationMinutes: row.durationMinutes,
  status: row.status as SessionStatus,
  stalled: isStalled(row),
});

async function findOwned(userId: string, rawId: string): Promise<Row | undefined> {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return undefined;
  const [row] = await db
    .select()
    .from(therapySessions)
    .where(and(eq(therapySessions.id, id), eq(therapySessions.userId, userId)));
  return row;
}

async function detail(row: Row): Promise<SessionDetail> {
  const actions = await db
    .select(actionColumns)
    .from(actionItems)
    .where(eq(actionItems.sessionId, row.id))
    .orderBy(asc(actionItems.id));
  return {
    ...base(row),
    inputType: row.inputType as SessionDetail["inputType"],
    sourceText: row.sourceText,
    report: row.report,
    actions,
  };
}

export function registerTherapyRoutes(
  app: Express,
  { requireAuth, analyze = analyzeSession, transcribe = transcribeAudio, answer = answerQuestion }:
    { requireAuth: RequestHandler; analyze?: Analyze; transcribe?: Transcribe; answer?: Answer },
) {
  const recent = new Map<string, number[]>();
  const recentAudio = new Map<string, number[]>();
  const recentQuestions = new Map<string, number[]>();
  const lastHour = (map: Map<string, number[]>, userId: string) =>
    (map.get(userId) ?? []).filter((t) => Date.now() - t < 3_600_000);
  void purgeOldAudio();

  // Errors are logged by name only: messages could quote session content.
  const handle =
    (run: (req: Request, res: Response, userId: string) => Promise<unknown>): RequestHandler =>
    async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      try {
        await run(req, res, req.user!.userId);
      } catch (error) {
        console.error("Therapy request failed:", error instanceof Error ? error.name : "unknown");
        res.status(500).json({ error: "Something went wrong. Please try again." });
      }
    };
  const notFound = (res: Response) => res.status(404).json({ error: "Not found" });
  const invalid = (res: Response) => res.status(400).json({ error: "Invalid request" });

  app.get("/api/therapy/sessions", requireAuth, handle(async (req, res, userId) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const [rows, open] = await Promise.all([
      db.select().from(therapySessions).where(eq(therapySessions.userId, userId))
        .orderBy(desc(therapySessions.sessionDate), desc(therapySessions.id)),
      db.select({ sessionId: actionItems.sessionId }).from(actionItems)
        .where(and(eq(actionItems.userId, userId), eq(actionItems.completed, false))),
    ]);
    const matches = (row: Row) =>
      !q ||
      [
        row.title,
        row.sourceText,
        row.report?.overview ?? "",
        ...(row.report?.topics ?? []),
        ...(row.report?.takeaways ?? []),
      ].some((text) => text.toLowerCase().includes(q));
    res.json({
      sessions: rows.filter(matches).map((row) => ({
        ...base(row),
        overview: row.report?.overview ?? "",
        topics: row.report?.topics ?? [],
        openActions: open.filter((a) => a.sessionId === row.id).length,
      })),
    });
  }));

  app.post("/api/therapy/sessions", requireAuth, handle(async (req, res, userId) => {
    const parsed = newSessionSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const [row] = await db.insert(therapySessions).values({ ...parsed.data, userId }).returning();
    res.status(201).json(await detail(row));
  }));

  app.get("/api/therapy/sessions/:id", requireAuth, handle(async (req, res, userId) => {
    const row = await findOwned(userId, String(req.params.id));
    if (!row) return notFound(res);
    res.json(await detail(row));
  }));

  // Runs inside the request so autoscale keeps the instance alive until the
  // report is saved. The client does not need to stay on the screen.
  app.post("/api/therapy/sessions/:id/analyze", requireAuth, handle(async (req, res, userId) => {
    const row = await findOwned(userId, String(req.params.id));
    if (!row) return notFound(res);
    // Never regenerate over a report the user may have corrected.
    if (row.status === "ready") return res.json(await detail(row));
    if (!row.sourceText.trim() || (row.status === "transcribing" && !isStalled(row))) return invalid(res);
    const times = lastHour(recent, userId);
    if (times.length >= ANALYSES_PER_HOUR) {
      return res.status(429).json({ error: "Report limit reached. Please try again later." });
    }
    const startedAt = new Date();
    const [claimed] = await db.update(therapySessions)
      .set({ status: "processing", processingStartedAt: startedAt })
      .where(and(
        eq(therapySessions.id, row.id),
        ne(therapySessions.status, "ready"),
        or(
          ne(therapySessions.status, "processing"),
          isNull(therapySessions.processingStartedAt),
          lt(therapySessions.processingStartedAt, new Date(Date.now() - STALE_MS)),
        ),
      ))
      .returning();
    if (!claimed) return res.status(409).json({ error: "This report is already being created." });
    recent.set(userId, [...times, Date.now()]);
    const mine = and(eq(therapySessions.id, row.id), eq(therapySessions.processingStartedAt, startedAt));
    try {
      const result = await analyze(claimed.sourceText, claimed.inputType);
      await db.transaction(async (tx) => {
        const [saved] = await tx.update(therapySessions)
          .set({ status: "ready", report: result.report, title: claimed.title || result.title })
          .where(mine)
          .returning();
        if (saved && result.actions.length) {
          await tx.insert(actionItems).values(
            result.actions.map(({ title, ...rest }) => ({
              ...rest, userId, sessionId: row.id, text: title, source: "extracted",
            })),
          );
        }
      });
    } catch (error) {
      console.error("Session analysis failed:", error instanceof Error ? error.name : "unknown");
      await db.update(therapySessions).set({ status: "failed" }).where(mine);
    }
    const latest = await findOwned(userId, String(row.id));
    if (!latest) return notFound(res);
    res.json(await detail(latest));
  }));

  app.post("/api/therapy/recordings", requireAuth, handle(async (req, res, userId) => {
    const parsed = newRecordingSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    void purgeOldAudio();
    const { consent: _consent, ...values } = parsed.data;
    const [row] = await db.insert(therapySessions)
      .values({ ...values, userId, sourceText: "", status: "uploading", consentAt: new Date() })
      .returning();
    res.status(201).json(await detail(row));
  }));

  const awaitingAudio = (row: Row) => !row.sourceText && row.consentAt !== null;

  app.put(
    "/api/therapy/sessions/:id/audio/:part/:seq",
    requireAuth,
    express.raw({ type: "application/octet-stream", limit: CHUNK_BYTES }),
    handle(async (req, res, userId) => {
      const part = Number(req.params.part);
      const seq = Number(req.params.seq);
      const valid = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n < max;
      if (!valid(part, MAX_PARTS) || !valid(seq, MAX_AUDIO_BYTES / CHUNK_BYTES) ||
        !Buffer.isBuffer(req.body) || !req.body.length) return invalid(res);
      const row = await findOwned(userId, String(req.params.id));
      if (!row) return notFound(res);
      if (!awaitingAudio(row)) return invalid(res);
      // The limit covers all unsent audio for this account, not just one session.
      const [{ total }] = await db
        .select({ total: sql<number>`coalesce(sum(octet_length(${audioChunks.data})), 0)::float8` })
        .from(audioChunks)
        .innerJoin(therapySessions, eq(audioChunks.sessionId, therapySessions.id))
        .where(eq(therapySessions.userId, userId));
      if (total + req.body.length > MAX_AUDIO_BYTES) {
        return res.status(413).json({ error: "Recording is too large." });
      }
      await db.insert(audioChunks).values({ sessionId: row.id, part, seq, data: req.body })
        .onConflictDoUpdate({
          target: [audioChunks.sessionId, audioChunks.part, audioChunks.seq],
          set: { data: req.body },
        });
      res.status(204).end();
    }),
  );

  app.post("/api/therapy/sessions/:id/transcribe", requireAuth, handle(async (req, res, userId) => {
    const row = await findOwned(userId, String(req.params.id));
    if (!row) return notFound(res);
    if (!awaitingAudio(row)) return res.json(await detail(row));
    const times = lastHour(recentAudio, userId);
    if (times.length >= TRANSCRIPTIONS_PER_HOUR) {
      return res.status(429).json({ error: "Transcription limit reached. Please try again later." });
    }
    const stored = await db
      .select({ part: audioChunks.part, seq: audioChunks.seq })
      .from(audioChunks).where(eq(audioChunks.sessionId, row.id))
      .orderBy(asc(audioChunks.part), asc(audioChunks.seq));
    const counts: number[] = [];
    for (const chunk of stored) {
      if (chunk.part > counts.length || chunk.seq !== (counts[chunk.part] ?? 0)) return invalid(res);
      counts[chunk.part] = chunk.seq + 1;
    }
    const expected = req.body?.parts;
    if (!counts.length || (expected && JSON.stringify(expected) !== JSON.stringify(counts))) return invalid(res);
    const startedAt = new Date();
    const [claimed] = await db.update(therapySessions)
      .set({ status: "transcribing", processingStartedAt: startedAt })
      .where(and(
        eq(therapySessions.id, row.id),
        or(
          notInArray(therapySessions.status, ["transcribing"]),
          lt(therapySessions.processingStartedAt, new Date(Date.now() - TRANSCRIBE_STALE_MS)),
        ),
      ))
      .returning();
    if (!claimed) return res.status(409).json({ error: "Already being transcribed." });
    recentAudio.set(userId, [...times, Date.now()]);
    const mine = and(eq(therapySessions.id, row.id), eq(therapySessions.processingStartedAt, startedAt));
    try {
      const parts: Buffer[] = [];
      for (let part = 0; part < counts.length; part++) {
        const chunks = await db.select({ data: audioChunks.data }).from(audioChunks)
          .where(and(eq(audioChunks.sessionId, row.id), eq(audioChunks.part, part)))
          .orderBy(asc(audioChunks.seq));
        parts.push(Buffer.concat(chunks.map((c) => c.data)));
      }
      const text = (await transcribe(parts)).trim().slice(0, MAX_SOURCE_CHARS);
      if (!text) throw new Error("NoSpeech");
      await db.transaction(async (tx) => {
        const [saved] = await tx.update(therapySessions)
          .set({ status: "transcribed", sourceText: text }).where(mine).returning();
        if (saved) await tx.delete(audioChunks).where(eq(audioChunks.sessionId, row.id));
      });
    } catch (error) {
      console.error("Transcription failed:", error instanceof Error ? error.name : "unknown");
      await db.update(therapySessions).set({ status: "failed" }).where(mine);
    }
    const latest = await findOwned(userId, String(row.id));
    if (!latest) return notFound(res);
    res.json(await detail(latest));
  }));

  // Questions and answers are not stored.
  app.post("/api/therapy/sessions/:id/ask", requireAuth, handle(async (req, res, userId) => {
    const parsed = askSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const row = await findOwned(userId, String(req.params.id));
    if (!row) return notFound(res);
    if (!row.sourceText.trim()) return invalid(res);
    const times = lastHour(recentQuestions, userId);
    if (times.length >= 30) return res.status(429).json({ error: "Question limit reached. Please try again later." });
    recentQuestions.set(userId, [...times, Date.now()]);
    res.json(await answer(userId, row.id, parsed.data.question, parsed.data.history));
  }));

  app.patch("/api/therapy/sessions/:id", requireAuth, handle(async (req, res, userId) => {
    const parsed = updateSessionSchema.safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return invalid(res);
    const row = await findOwned(userId, String(req.params.id));
    if (!row) return notFound(res);
    if (parsed.data.report && row.status !== "ready") return invalid(res);
    if (row.status === "transcribing" && !isStalled(row)) return invalid(res);
    const [saved] = await db.update(therapySessions).set(parsed.data)
      .where(eq(therapySessions.id, row.id)).returning();
    res.json(await detail(saved));
  }));

  app.delete("/api/therapy/sessions/:id", requireAuth, handle(async (req, res, userId) => {
    const row = await findOwned(userId, String(req.params.id));
    if (!row) return notFound(res);
    await db.delete(therapySessions).where(eq(therapySessions.id, row.id));
    res.status(204).end();
  }));

  app.post("/api/therapy/sessions/:id/actions", requireAuth, handle(async (req, res, userId) => {
    const text = actionTextSchema.safeParse(req.body?.text);
    if (!text.success) return invalid(res);
    const row = await findOwned(userId, String(req.params.id));
    if (!row) return notFound(res);
    const details = actionDetailsSchema.default("").safeParse(req.body?.details);
    if (!details.success) return invalid(res);
    await db.insert(actionItems).values({ userId, sessionId: row.id, text: text.data, details: details.data });
    res.status(201).json(await detail(row));
  }));

  const ownAction = (userId: string, rawId: string) => {
    const id = Number(rawId);
    return and(
      eq(actionItems.id, Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : 0),
      eq(actionItems.userId, userId),
    );
  };

  app.patch("/api/therapy/actions/:id", requireAuth, handle(async (req, res, userId) => {
    const { completed, text } = req.body ?? {};
    const parsedText = actionTextSchema.optional().safeParse(text);
    if (!parsedText.success || (completed !== undefined && typeof completed !== "boolean")) return invalid(res);
    const details = actionDetailsSchema.optional().safeParse(req.body?.details);
    if (!details.success) return invalid(res);
    if (completed === undefined && parsedText.data === undefined && details.data === undefined) return invalid(res);
    const [saved] = await db.update(actionItems)
      .set({
        completed,
        text: parsedText.data,
        details: details.data,
        completedAt: completed === undefined ? undefined : completed ? new Date() : null,
      })
      .where(ownAction(userId, String(req.params.id)))
      .returning({ id: actionItems.id });
    if (!saved) return notFound(res);
    res.status(204).end();
  }));

  app.delete("/api/therapy/actions/:id", requireAuth, handle(async (req, res, userId) => {
    const [gone] = await db.delete(actionItems)
      .where(ownAction(userId, String(req.params.id)))
      .returning({ id: actionItems.id });
    if (!gone) return notFound(res);
    res.status(204).end();
  }));

  // An appointment stays "upcoming" for a few hours after it starts.
  const upcoming = async (userId: string) => {
    const [row] = await db.select().from(therapyAppointments).where(and(
      eq(therapyAppointments.userId, userId),
      gt(therapyAppointments.scheduledAt, new Date(Date.now() - 3 * 3_600_000)),
    ));
    return row ? { scheduledAt: row.scheduledAt!.toISOString(), notes: row.notes } : null;
  };

  app.get("/api/therapy/home", requireAuth, handle(async (_req, res, userId) => {
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const [[user], appointment, [latest], actions] = await Promise.all([
      db.select({ name: users.displayName }).from(users).where(eq(users.id, userId)),
      upcoming(userId),
      db.select().from(therapySessions).where(eq(therapySessions.userId, userId))
        .orderBy(desc(therapySessions.sessionDate), desc(therapySessions.id)).limit(1),
      db.select(actionColumns)
        .from(actionItems)
        .where(and(
          eq(actionItems.userId, userId),
          or(eq(actionItems.completed, false), gt(actionItems.completedAt, weekAgo)),
        ))
        .orderBy(asc(actionItems.id)),
    ]);
    const latestActions = latest
      ? await db.select({ id: actionItems.id }).from(actionItems).where(eq(actionItems.sessionId, latest.id))
      : [];
    const data: HomeData = {
      name: user?.name ?? null,
      appointment,
      latest: latest ? {
        id: latest.id,
        title: latest.title,
        sessionDate: latest.sessionDate,
        status: latest.status as SessionStatus,
        takeaways: latest.report?.takeaways.length ?? 0,
        actions: latestActions.length,
      } : null,
      actions,
    };
    res.json(data);
  }));

  app.put("/api/therapy/appointment", requireAuth, handle(async (req, res, userId) => {
    const parsed = appointmentSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const { scheduledAt, notes } = parsed.data;
    const values = { scheduledAt: scheduledAt ? new Date(scheduledAt) : null, notes };
    await db.insert(therapyAppointments).values({ userId, ...values })
      .onConflictDoUpdate({ target: therapyAppointments.userId, set: values });
    res.status(204).end();
  }));

  app.get("/api/therapy/actions", requireAuth, handle(async (_req, res, userId) => {
    const actions = await db.select(actionColumns).from(actionItems)
      .where(eq(actionItems.userId, userId)).orderBy(desc(actionItems.id));
    res.json({ actions });
  }));

  app.get("/api/therapy/preparation", requireAuth, handle(async (_req, res, userId) => {
    const [[saved], actions, sessions] = await Promise.all([
      db.select().from(therapyAppointments).where(eq(therapyAppointments.userId, userId)),
      db.select(actionColumns).from(actionItems)
        .where(and(eq(actionItems.userId, userId), eq(actionItems.completed, false)))
        .orderBy(asc(actionItems.id)),
      db.select().from(therapySessions)
        .where(and(eq(therapySessions.userId, userId), eq(therapySessions.status, "ready")))
        .orderBy(desc(therapySessions.sessionDate), desc(therapySessions.id)).limit(5),
    ]);
    const current = saved?.scheduledAt && saved.scheduledAt.getTime() > Date.now() - 3 * 3_600_000;
    const data: Preparation = {
      // Notes stay even after the appointment has passed or been removed.
      appointment: {
        scheduledAt: current ? saved.scheduledAt!.toISOString() : null,
        notes: saved?.notes ?? "",
      },
      actions,
      topics: sessions.flatMap((row) => row.report?.nextTopics.length
        ? [{ sessionId: row.id, sessionDate: row.sessionDate, nextTopics: row.report.nextTopics }]
        : []),
    };
    res.json(data);
  }));

  app.put("/api/therapy/sessions/:id/topics", requireAuth, handle(async (req, res, userId) => {
    const parsed = topicsSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const row = await findOwned(userId, String(req.params.id));
    if (!row) return notFound(res);
    if (!row.report) return invalid(res);
    await db.update(therapySessions)
      .set({ report: { ...row.report, nextTopics: parsed.data.nextTopics } })
      .where(eq(therapySessions.id, row.id));
    res.status(204).end();
  }));

  const ownEntry = (userId: string, rawId: string) => {
    const id = Number(rawId);
    return and(
      eq(journalEntries.id, Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : 0),
      eq(journalEntries.userId, userId),
    );
  };

  app.get("/api/therapy/journal", requireAuth, handle(async (_req, res, userId) => {
    const entries = await db
      .select({ id: journalEntries.id, body: journalEntries.body, createdAt: journalEntries.createdAt })
      .from(journalEntries).where(eq(journalEntries.userId, userId))
      .orderBy(desc(journalEntries.createdAt), desc(journalEntries.id));
    res.json({ entries });
  }));

  app.post("/api/therapy/journal", requireAuth, handle(async (req, res, userId) => {
    const parsed = journalSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    await db.insert(journalEntries).values({ userId, body: parsed.data.body });
    res.status(204).end();
  }));

  app.patch("/api/therapy/journal/:id", requireAuth, handle(async (req, res, userId) => {
    const parsed = journalSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const [saved] = await db.update(journalEntries).set({ body: parsed.data.body })
      .where(ownEntry(userId, String(req.params.id))).returning({ id: journalEntries.id });
    if (!saved) return notFound(res);
    res.status(204).end();
  }));

  app.delete("/api/therapy/journal/:id", requireAuth, handle(async (req, res, userId) => {
    const [gone] = await db.delete(journalEntries)
      .where(ownEntry(userId, String(req.params.id))).returning({ id: journalEntries.id });
    if (!gone) return notFound(res);
    res.status(204).end();
  }));
}
