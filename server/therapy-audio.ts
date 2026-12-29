import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openai } from "./replit_integrations/audio";

const DIARIZE_MODEL = "gpt-4o-transcribe-diarize";
const PLAIN_MODEL = "gpt-4o-mini-transcribe";
const SEGMENT_SECONDS = 600;
const MAX_SECONDS = 4 * 3600;

// Only real media containers. Playlist formats could make ffmpeg read other files.
export function isSupportedMedia(head: Buffer): boolean {
  if (head.length < 12) return false;
  const tag = (start: number, end: number) => head.toString("latin1", start, end);
  return (
    ["RIFF", "OggS", "fLaC", "caff"].includes(tag(0, 4)) ||
    tag(4, 8) === "ftyp" ||
    tag(0, 3) === "ID3" ||
    head.readUInt32BE(0) === 0x1a45dfa3 ||
    (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)
  );
}

function ffmpeg(args: string[]) {
  return new Promise<void>((resolve, reject) => {
    // stderr is dropped: it can repeat metadata from the user's file.
    const child = spawn("ffmpeg", ["-nostdin", "-loglevel", "quiet", ...args], {
      stdio: "ignore",
      timeout: 5 * 60_000,
    });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error("ffmpeg failed"))));
  });
}

async function transcribeFile(path: string, part: number): Promise<string> {
  const options = { timeout: 5 * 60_000, maxRetries: 1 };
  try {
    const result = (await openai.audio.transcriptions.create(
      {
        file: createReadStream(path),
        model: DIARIZE_MODEL,
        response_format: "diarized_json" as "json",
        chunking_strategy: "auto",
      },
      options,
    )) as unknown as { segments?: { speaker: string; text: string; start: number }[] };
    // Speaker letters restart in every segment file, so later ones say which.
    const suffix = part ? ` (part ${part + 1})` : "";
    const lines: { speaker: string; text: string; start: number }[] = [];
    for (const { speaker, text, start } of result.segments ?? []) {
      const last = lines[lines.length - 1];
      if (last?.speaker === speaker) last.text += ` ${text.trim()}`;
      else lines.push({ speaker, text: text.trim(), start: part * SEGMENT_SECONDS + start });
    }
    const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
    return lines.map((l) => `[${clock(l.start)}] Speaker ${l.speaker}${suffix}: ${l.text}`).join("\n");
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status !== 403 && status !== 404) throw error;
    // This OpenAI project cannot use speaker separation.
    const result = await openai.audio.transcriptions.create(
      { file: createReadStream(path), model: PLAIN_MODEL },
      options,
    );
    return result.text.trim();
  }
}

export type Transcribe = (parts: Buffer[]) => Promise<string>;

export const transcribeAudio: Transcribe = async (parts) => {
  const dir = await mkdtemp(join(tmpdir(), "therapy-"));
  try {
    const list: string[] = [];
    for (const [i, data] of parts.entries()) {
      if (!isSupportedMedia(data)) throw new Error("Unsupported media");
      const input = join(dir, `in-${i}`);
      await writeFile(input, data);
      await ffmpeg([
        "-protocol_whitelist", "file",
        "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,wav,mp3,matroska,webm,ogg,flac,aac,caf",
        "-i", input, "-vn", "-t", String(MAX_SECONDS),
        "-ar", "16000", "-ac", "1", "-b:a", "32k", join(dir, `part-${i}.mp3`),
      ]);
      await rm(input);
      list.push(`file 'part-${i}.mp3'`);
    }
    await writeFile(join(dir, "list.txt"), list.join("\n"));
    await ffmpeg([
      "-f", "concat", "-i", join(dir, "list.txt"), "-c", "copy", "-t", String(MAX_SECONDS),
      "-f", "segment", "-segment_time", String(SEGMENT_SECONDS), join(dir, "seg-%03d.mp3"),
    ]);
    const segments = (await readdir(dir)).filter((f) => f.startsWith("seg-")).sort();
    const texts: string[] = [];
    // Three at a time keeps a long session within one request.
    for (let i = 0; i < segments.length; i += 3) {
      texts.push(...await Promise.all(
        segments.slice(i, i + 3).map((f, j) => transcribeFile(join(dir, f), i + j)),
      ));
    }
    return texts.filter(Boolean).join("\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};
