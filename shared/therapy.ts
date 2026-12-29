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
  recommendations: z.array(z.object({
    text: line,
    quote: z.string().max(2000),
    // A "suggestion" was offered as optional rather than advised.
    kind: z.enum(["recommendation", "suggestion"]).default("recommendation"),
    timestamp: z.string().max(12).default(""),
  })).max(40),
  // AI-generated, always shown apart from the therapist's recommendations.
  observations: lines,
  // Confirmed plans to revisit, kept apart from ideas that are only possible.
  nextTopics: lines,
  optionalTopics: lines.default([]),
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
export const actionDetailsSchema = z.string().trim().max(2000);
export const topicsSchema = z.object({ nextTopics: lines });

export type ActionItem = {
  id: number; text: string; completed: boolean; source: string;
  details: string; quote: string; timestamp: string; sessionId: number | null;
};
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
  scheduledAt: z.string().datetime().nullable(),
  notes: z.string().max(5000).default(""),
});
export const journalSchema = z.object({ body: z.string().trim().min(1).max(20_000) });
export type Appointment = { scheduledAt: string | null; notes: string };
export type Preparation = {
  appointment: Appointment;
  actions: ActionItem[];
  topics: { sessionId: number; sessionDate: string; nextTopics: string[] }[];
};
export type JournalEntry = { id: number; body: string; createdAt: string };
export type HomeData = {
  name: string | null;
  appointment: Appointment | null;
  latest: {
    id: number; title: string; sessionDate: string; status: SessionStatus;
    takeaways: number; actions: number;
  } | null;
  // Open items, plus ones completed in the past week so progress is visible.
  actions: ActionItem[];
};

// Compares wording only, so punctuation and capitals do not matter.
export const normalizeText = (value: string) =>
  value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const TIMESTAMP = /^\[(\d{1,3}:\d{2})\]\s*/;

// The transcript or notes line that a quoted excerpt comes from, or -1.
export function findEvidenceLine(lines: string[], quote: string): number {
  const needle = normalizeText(quote);
  if (!needle) return -1;
  const clean = lines.map((l) => ` ${normalizeText(l.replace(TIMESTAMP, ""))} `);
  const exact = clean.findIndex((l) => l.includes(` ${needle} `));
  if (exact >= 0) return exact;
  // A quote that runs over several lines starts on the line holding its opening words.
  const start = needle.split(" ").slice(0, 4).join(" ");
  return clean.findIndex((l) => l.includes(` ${start} `));
}

export function timestampFor(source: string, quote: string): string {
  const lines = source.split("\n");
  return lines[findEvidenceLine(lines, quote)]?.match(TIMESTAMP)?.[1] ?? "";
}

export const askSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(6000) })).max(12).default([]),
});
export type AskTurn = { role: "user" | "assistant"; content: string };
export type AskAnswer = { answer: string; sources: { quote: string; sessionId: number; sessionDate: string }[] };
