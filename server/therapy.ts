import type { Express, Request, RequestHandler, Response } from "express";
import { and, asc, desc, eq, isNull, lt, ne, or } from "drizzle-orm";
import { db } from "./db";
import { actionItems, therapySessions } from "../shared/schema";
import {
  actionTextSchema,
  newSessionSchema,
  updateSessionSchema,
  type SessionDetail,
  type SessionStatus,
} from "../shared/therapy";
import { analyzeSession, type Analyze } from "./therapy-ai";

// A report still "processing" after this long lost its request and can retry.
const STALE_MS = 3 * 60_000;
const ANALYSES_PER_HOUR = 10;

type Row = typeof therapySessions.$inferSelect;

const isStalled = (row: Row) =>
  row.status === "processing" &&
  (!row.processingStartedAt || Date.now() - row.processingStartedAt.getTime() > STALE_MS);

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
    .select({ id: actionItems.id, text: actionItems.text, completed: actionItems.completed, source: actionItems.source })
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
  { requireAuth, analyze = analyzeSession }: { requireAuth: RequestHandler; analyze?: Analyze },
) {
  const recent = new Map<string, number[]>();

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
    const times = (recent.get(userId) ?? []).filter((t) => Date.now() - t < 3_600_000);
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
            result.actions.map((text) => ({ userId, sessionId: row.id, text, source: "extracted" })),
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

  app.patch("/api/therapy/sessions/:id", requireAuth, handle(async (req, res, userId) => {
    const parsed = updateSessionSchema.safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return invalid(res);
    const row = await findOwned(userId, String(req.params.id));
    if (!row) return notFound(res);
    if (parsed.data.report && row.status !== "ready") return invalid(res);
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
    await db.insert(actionItems).values({ userId, sessionId: row.id, text: text.data });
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
    if (completed === undefined && parsedText.data === undefined) return invalid(res);
    const [saved] = await db.update(actionItems)
      .set({ completed, text: parsedText.data })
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
}
