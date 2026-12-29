import { z } from "zod";

export const MAX_SOURCE_CHARS = 300_000;
export const CHUNK_BYTES = 2 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 200 * 1024 * 1024;
export const MAX_PARTS = 200;
const line = z.string().trim().min(1).max(2000);
const lines = z.array(line).max(40);

export const reportSchema = z.object({
  overview: z.string().trim().max(6000),
  takeaways: lines,
  topics: lines,
  realizations: lines,
  // Only what the therapist explicitly recommended. `quote` is the supporting
  // passage from the user's text; it is empty for lines the user wrote.
  recommendations: z.array(z.object({ text: line, quote: z.string().max(2000) })).max(40),
  // AI-generated, always shown apart from the therapist's recommendations.
  observations: lines,
  nextTopics: lines,
});
export type SessionReport = z.infer<typeof reportSchema>;

export const isDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);

const sessionDate = z.string().refine(isDate);
const title = z.string().trim().max(120);
const durationMinutes = z.number().int().min(1).max(600).nullable();
const sourceText = z.string().trim().min(20).max(MAX_SOURCE_CHARS);

export const newSessionSchema = z.object({
  title: title.default(""),
  sessionDate,
  durationMinutes: durationMinutes.default(null),
  inputType: z.enum(["notes", "transcript"]),
  sourceText,
});
export const newRecordingSchema = z.object({
  title: title.default(""),
  sessionDate,
  durationMinutes: durationMinutes.default(null),
  inputType: z.enum(["recording", "import"]),
  consent: z.literal(true),
});
export const updateSessionSchema = z
  .object({
    title, sessionDate, durationMinutes, report: reportSchema,
    sourceText: z.string().trim().min(1).max(MAX_SOURCE_CHARS),
  })
  .partial()
  .strict();
export const actionTextSchema = z.string().trim().min(1).max(500);

export type ActionItem = { id: number; text: string; completed: boolean; source: string };
export type SessionStatus =
  | "uploading" | "transcribing" | "transcribed" | "processing" | "ready" | "failed";
export type SessionSummary = {
  id: number;
  title: string;
  sessionDate: string;
  durationMinutes: number | null;
  status: SessionStatus;
  stalled: boolean;
  overview: string;
  topics: string[];
  openActions: number;
};
export type SessionDetail = Omit<SessionSummary, "overview" | "topics" | "openActions"> & {
  inputType: "notes" | "transcript" | "recording" | "import";
  sourceText: string;
  report: SessionReport | null;
  actions: ActionItem[];
};

export const appointmentSchema = z.object({
  scheduledAt: z.string().datetime(),
  notes: z.string().max(5000).default(""),
});
export const journalSchema = z.object({ body: z.string().trim().min(1).max(20_000) });
export type Appointment = { scheduledAt: string; notes: string };
export type JournalEntry = { id: number; body: string; createdAt: string };
export type HomeData = {
  name: string | null;
  appointment: Appointment | null;
  latest: {
    id: number; title: string; sessionDate: string; status: SessionStatus;
    takeaways: number; actions: number; nextTopics: string[];
  } | null;
  // Open items, plus ones completed in the past week so progress is visible.
  actions: ActionItem[];
};
