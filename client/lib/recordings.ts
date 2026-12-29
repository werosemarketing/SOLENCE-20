import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { fetch as expoFetch } from "expo/fetch";
import { Directory, File, Paths } from "expo-file-system";

import { getApiUrl } from "@/lib/query-client";
import { therapyRequest } from "@/lib/therapy-api";
import { CHUNK_BYTES, MAX_AUDIO_BYTES, type SessionDetail } from "@shared/therapy";

// A recording waiting to be uploaded. It is tied to the account that made it.
export type Draft = {
  title: string;
  sessionDate: string;
  inputType: "recording" | "import";
  parts: string[];
  durationMs: number;
  sessionId?: number;
};

async function accountId(): Promise<string> {
  const token = (await AsyncStorage.getItem("solence_auth_token")) ?? "";
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return String(JSON.parse(atob(payload)).userId).replace(/[^\w-]/g, "");
  } catch {
    throw new Error("Not signed in");
  }
}

const draftKey = async () => `therapy_recording_draft:${await accountId()}`;

async function folder() {
  const dir = new Directory(Paths.document, `recordings-${await accountId()}`);
  dir.create({ idempotent: true, intermediates: true });
  return dir;
}

export async function loadDraft(): Promise<Draft | null> {
  const raw = await AsyncStorage.getItem(await draftKey());
  return raw ? (JSON.parse(raw) as Draft) : null;
}

export async function saveDraft(draft: Draft) {
  await AsyncStorage.setItem(await draftKey(), JSON.stringify(draft));
}

// Moves a finished segment out of the cache so the system does not clear it.
export async function keepSegment(uri: string): Promise<string> {
  if (Platform.OS === "web") return uri;
  const file = new File(uri);
  const name = `${Date.now()}.m4a`;
  file.move(new File(await folder(), name));
  return name;
}

// The picker's copy sits in the cache, so keep our own until it is uploaded.
export async function keepImport(uri: string): Promise<string> {
  if (Platform.OS === "web") return uri;
  const name = `${Date.now()}-import`;
  new File(uri).move(new File(await folder(), name));
  return name;
}

// Only file names are stored: the app's folder path changes between updates.
async function open(part: string): Promise<File> {
  return part.includes("/") ? new File(part) : new File(await folder(), part);
}

export async function discardDraft() {
  const draft = await loadDraft();
  if (Platform.OS !== "web") {
    for (const part of draft?.parts ?? []) {
      try {
        (await open(part)).delete();
      } catch {
        // Already gone.
      }
    }
  }
  await AsyncStorage.removeItem(await draftKey());
}

export async function deleteLocalRecordings() {
  await discardDraft();
  if (Platform.OS !== "web") {
    const dir = await folder();
    dir.delete();
  }
}

async function reader(part: string) {
  if (Platform.OS === "web") {
    const blob = await (await fetch(part)).blob();
    return {
      size: blob.size,
      read: async (offset: number) =>
        new Uint8Array(await blob.slice(offset, offset + CHUNK_BYTES).arrayBuffer()),
      close: () => {},
    };
  }
  const file = await open(part);
  const size = file.size ?? 0;
  const handle = file.open();
  return {
    size,
    read: async (offset: number) => {
      handle.offset = offset;
      return handle.readBytes(Math.min(CHUNK_BYTES, size - offset));
    },
    close: () => handle.close(),
  };
}

export class TooLargeError extends Error {}

// Safe to call again after a failure: the session is reused and chunks overwrite.
export async function uploadDraft(draft: Draft, onProgress: (fraction: number) => void): Promise<number> {
  let { sessionId } = draft;
  if (sessionId) {
    const existing = await therapyRequest<SessionDetail>("GET", `/sessions/${sessionId}`).catch(() => null);
    if (existing?.sourceText) return sessionId;
    if (!existing) sessionId = undefined;
  }
  const readers = [];
  try {
    for (const part of draft.parts) readers.push(await reader(part));
    const total = readers.reduce((sum, r) => sum + r.size, 0);
    if (!total) throw new Error("Empty recording");
    if (total > MAX_AUDIO_BYTES) throw new TooLargeError();
    if (!sessionId) {
      const created = await therapyRequest<SessionDetail>("POST", "/recordings", {
        title: draft.title,
        sessionDate: draft.sessionDate,
        durationMinutes: draft.durationMs
          ? Math.min(600, Math.max(1, Math.round(draft.durationMs / 60_000)))
          : null,
        inputType: draft.inputType,
        consent: true,
      });
      sessionId = created.id;
      await saveDraft({ ...draft, sessionId });
    }
    const token = await AsyncStorage.getItem("solence_auth_token");
    let sent = 0;
    for (let part = 0; part < readers.length; part++) {
      const { size, read } = readers[part];
      for (let seq = 0; seq * CHUNK_BYTES < size; seq++) {
        const bytes = await read(seq * CHUNK_BYTES);
        const response = await expoFetch(
          `${getApiUrl()}/api/therapy/sessions/${sessionId}/audio/${part}/${seq}`,
          {
            method: "PUT",
            headers: { Authorization: `Bearer ${token ?? ""}`, "Content-Type": "application/octet-stream" },
            body: bytes,
          },
        );
        if (response.status === 413) throw new TooLargeError();
        if (!response.ok) throw new Error(`Upload failed (${response.status})`);
        sent += bytes.length;
        onProgress(sent / total);
      }
    }
    return sessionId;
  } finally {
    readers.forEach((r) => r.close());
  }
}
