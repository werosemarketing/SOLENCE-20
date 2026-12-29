import AsyncStorage from "@react-native-async-storage/async-storage";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { getApiUrl, queryClient } from "@/lib/query-client";
import type { ActionItem, HomeData, JournalEntry, Preparation, SessionDetail, SessionSummary } from "@shared/therapy";

export async function therapyRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await AsyncStorage.getItem("solence_auth_token");
  const response = await fetch(`${getApiUrl()}/api/therapy${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token ?? ""}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export const SESSIONS_KEY = "therapy-sessions";
export const SESSION_KEY = "therapy-session";

export const HOME_KEY = "therapy-home";
export const JOURNAL_KEY = "therapy-journal";

export const refreshHome = () => queryClient.invalidateQueries({ queryKey: [HOME_KEY] });
export const refreshSessions = () =>
  Promise.all([queryClient.invalidateQueries({ queryKey: [SESSIONS_KEY] }), refreshHome()]);

export function useHome() {
  return useQuery({ queryKey: [HOME_KEY], queryFn: () => therapyRequest<HomeData>("GET", "/home") });
}

export function useJournal() {
  return useQuery({
    queryKey: [JOURNAL_KEY],
    queryFn: () => therapyRequest<{ entries: JournalEntry[] }>("GET", "/journal"),
    select: (data) => data.entries,
  });
}

export function useSessions(search = "") {
  return useQuery({
    queryKey: [SESSIONS_KEY, search],
    queryFn: () =>
      therapyRequest<{ sessions: SessionSummary[] }>("GET", `/sessions?q=${encodeURIComponent(search)}`),
    select: (data) => data.sessions,
  });
}

export function useSession(id: number) {
  return useQuery({
    queryKey: [SESSION_KEY, id],
    queryFn: () => therapyRequest<SessionDetail>("GET", `/sessions/${id}`),
    refetchInterval: (query) =>
      ["processing", "transcribing", "uploading"].includes(query.state.data?.status ?? "") &&
      !query.state.data?.stalled ? 3000 : false,
  });
}

export async function transcribeSessionRequest(id: number) {
  try {
    const detail = await therapyRequest<SessionDetail>("POST", `/sessions/${id}/transcribe`);
    queryClient.setQueryData([SESSION_KEY, id], detail);
  } finally {
    await queryClient.invalidateQueries({ queryKey: [SESSION_KEY, id] });
    await refreshSessions();
  }
}

// The server saves the outcome even if this screen is closed meanwhile.
export async function analyzeSessionRequest(id: number) {
  try {
    const detail = await therapyRequest<SessionDetail>("POST", `/sessions/${id}/analyze`);
    queryClient.setQueryData([SESSION_KEY, id], detail);
  } finally {
    await queryClient.invalidateQueries({ queryKey: [SESSION_KEY, id] });
    await refreshSessions();
  }
}

export const ACTIONS_KEY = "therapy-actions";
export const PREPARATION_KEY = "therapy-preparation";

export function useActions() {
  return useQuery({
    queryKey: [ACTIONS_KEY],
    queryFn: () => therapyRequest<{ actions: ActionItem[] }>("GET", "/actions"),
    select: (data) => data.actions,
    staleTime: 0,
  });
}

export function usePreparation() {
  return useQuery({
    queryKey: [PREPARATION_KEY],
    queryFn: () => therapyRequest<Preparation>("GET", "/preparation"),
    staleTime: 0,
  });
}

// Runs a change, then refreshes every screen that could show it.
export function useChange() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      await Promise.all([
        ...[SESSION_KEY, ACTIONS_KEY, PREPARATION_KEY].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
        refreshSessions(),
      ]);
      return true;
    } catch {
      setError(t("therapy.saveError"));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}
