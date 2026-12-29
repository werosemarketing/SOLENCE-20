import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { CrisisBanner } from "@/components/CrisisBanner";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { TalkMic } from "@/components/TalkMic";
import { Button, Field } from "@/components/TherapyUI";
import { containsCrisisLanguage } from "@/lib/rating";
import { queryClient } from "@/lib/query-client";
import {
  analyzeSessionRequest, refreshSessions, SESSION_KEY, therapyRequest,
  transcribeSessionRequest, useSession,
} from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { isDate, type SessionDetail, type SessionReport } from "@shared/therapy";

type Props = NativeStackScreenProps<RootStackParamList, "TherapySession">;

const LISTS = ["takeaways", "topics", "realizations", "observations", "nextTopics"] as const;
type ListKey = (typeof LISTS)[number];
type Draft = Record<ListKey | "title" | "date" | "overview" | "recommendations" | "source", string>;

const SPEAKER = /^(Speaker [^:\n]{1,30}):/gm;

const toLines = (value: string) =>
  value.split("\n").map((v) => v.trim()).filter(Boolean);

function toDraft(session: SessionDetail): Draft {
  const report = session.report;
  const lists = Object.fromEntries(LISTS.map((k) => [k, report?.[k].join("\n") ?? ""])) as Record<ListKey, string>;
  return {
    ...lists,
    title: session.title,
    date: session.sessionDate,
    overview: report?.overview ?? "",
    recommendations: report?.recommendations.map((r) => r.text).join("\n") ?? "",
    source: session.sourceText,
  };
}

export default function TherapySessionScreen({ route, navigation }: Props) {
  const { id } = route.params;
  const { theme } = useTheme();
  const { t } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const { data: session, isLoading, refetch } = useSession(id);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [newAction, setNewAction] = useState("");
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [showCrisis, setShowCrisis] = useState(true);
  const [names, setNames] = useState<Record<string, string>>({});

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      return true;
    } catch {
      setError(t("therapy.saveError"));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const reload = async () => {
    await queryClient.invalidateQueries({ queryKey: [SESSION_KEY, id] });
    await refreshSessions();
  };
  const changeAction = (work: () => Promise<unknown>) => run(async () => { await work(); await reload(); });

  const save = async () => {
    if (!draft || !session) return;
    if (!isDate(draft.date)) return setError(t("therapy.badDate"));
    let report: SessionReport | undefined;
    if (session.report) {
      const lists = Object.fromEntries(LISTS.map((k) => [k, toLines(draft[k])])) as Record<ListKey, string[]>;
      report = {
        ...lists,
        overview: draft.overview.trim(),
        // Keep the supporting quote only while the line is unchanged.
        recommendations: toLines(draft.recommendations).map((text) => ({
          text,
          quote: session.report!.recommendations.find((r) => r.text === text)?.quote ?? "",
        })),
      };
    }
    const saved = await run(async () => {
      await therapyRequest("PATCH", `/sessions/${id}`, {
        title: draft.title, sessionDate: draft.date, sourceText: draft.source.trim() || undefined, report,
      });
      await reload();
    });
    if (saved) setDraft(null);
  };

  const remove = async () => {
    const removed = await run(async () => {
      await therapyRequest("DELETE", `/sessions/${id}`);
      queryClient.removeQueries({ queryKey: [SESSION_KEY, id] });
      await refreshSessions();
    });
    setConfirming(false);
    if (removed) navigation.goBack();
  };

  const saveNames = () => changeAction(async () => {
    const text = session!.sourceText.replace(SPEAKER, (line, label) =>
      names[label]?.trim() ? `${names[label].trim().replace(/[:\n]/g, "")}:` : line);
    await therapyRequest("PATCH", `/sessions/${id}`, { sourceText: text });
    setNames({});
  });

  const body = [styles.body, { color: theme.text }];
  const muted = [styles.muted, { color: theme.textMuted }];
  const section = (label: string, children: React.ReactNode) => (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.orbPrimary }]}>{label}</Text>
      {children}
    </View>
  );
  const bullets = (label: string, items: string[]) =>
    items.length ? section(label, items.map((item, i) => <Text key={i} selectable style={body}>• {item}</Text>)) : null;

  const report = session?.report;
  const noText = !!session && !session.sourceText;
  const failed = !noText && (session?.status === "failed" || (session?.status === "processing" && session.stalled));
  const audioStopped = noText && (session.status === "uploading" || session.status === "failed" || session.stalled);
  const working = !!session && !session.stalled &&
    (session.status === "processing" || session.status === "transcribing");
  const speakers = session
    ? [...new Set(Array.from(session.sourceText.matchAll(SPEAKER), (m) => m[1]))]
    : [];
  const needle = find.trim().toLowerCase();
  const sourceLines = session
    ? session.sourceText.split("\n").filter((l) => !needle || l.toLowerCase().includes(needle))
    : [];

  const canTalk = !!session?.sourceText && !working && !draft;

  return (
    <View style={[styles.flex, { backgroundColor: theme.backgroundRoot }]}>
    <KeyboardAwareScrollViewCompat
      style={{ flex: 1, backgroundColor: theme.backgroundRoot }}
      contentContainerStyle={{
        paddingTop: headerHeight + Spacing.lg,
        // Room to scroll the last control clear of the floating microphone.
        paddingBottom: insets.bottom + Spacing["3xl"] + (canTalk ? 80 : 0),
        paddingHorizontal: Spacing.lg,
      }}
      testID="screen-therapy-session"
    >
      {!session ? (
        isLoading ? <ActivityIndicator color={theme.orbPrimary} /> : (
          <>
            <Text style={body}>{t("therapy.loadError")}</Text>
            <Button secondary label={t("common.tryAgain")} onPress={() => { void refetch(); }} />
          </>
        )
      ) : draft ? (
        <>
          <Field label={t("therapy.titleOptional")} value={draft.title} onChangeText={(v) => setDraft({ ...draft, title: v })} />
          <Field label={t("therapy.date")} value={draft.date} onChangeText={(v) => setDraft({ ...draft, date: v })} />
          {report ? (
            <>
              <Field multiline label={t("therapy.overview")} value={draft.overview} onChangeText={(v) => setDraft({ ...draft, overview: v })} />
              <Text style={muted}>{t("therapy.onePerLine")}</Text>
              <Field multiline label={t("therapy.recommendations")} value={draft.recommendations} onChangeText={(v) => setDraft({ ...draft, recommendations: v })} />
              {LISTS.map((key) => (
                <Field key={key} multiline label={t(`therapy.${key}`)} value={draft[key]} onChangeText={(v) => setDraft({ ...draft, [key]: v })} />
              ))}
            </>
          ) : null}
          <Field multiline label={t("therapy.text")} value={draft.source} onChangeText={(v) => setDraft({ ...draft, source: v })} style={styles.source} />
          {error ? <Text accessibilityRole="alert" style={[body, { color: theme.orbPrimary }]}>{error}</Text> : null}
          <Button label={t("common.save")} onPress={save} busy={busy} />
          <Button secondary label={t("common.cancel")} onPress={() => { setDraft(null); setError(""); }} />
        </>
      ) : (
        <>
          <Text selectable style={[styles.title, { color: theme.text }]}>{session.title || t("therapy.untitled")}</Text>
          <Text style={muted}>
            {[session.sessionDate, session.durationMinutes ? t("therapy.minutes", { count: session.durationMinutes }) : null]
              .filter(Boolean).join(" · ")}
          </Text>
          {showCrisis && containsCrisisLanguage(session.sourceText) ? <CrisisBanner onDismiss={() => setShowCrisis(false)} /> : null}
          {working ? (
            <View style={styles.section}>
              <ActivityIndicator color={theme.orbPrimary} />
              <Text style={[muted, styles.center]}>
                {t(session.status === "transcribing" ? "therapy.transcribing" : "therapy.processing")}
              </Text>
            </View>
          ) : null}
          {audioStopped ? (
            <View style={styles.section}>
              <Text style={body}>{t("therapy.transcribeFailed")}</Text>
              {session.status === "uploading"
                ? <Button label={t("therapy.openSaved")} onPress={() => navigation.navigate("TherapyCapture", { mode: "record" })} />
                : <Button label={t("therapy.retryTranscribe")} busy={busy} onPress={() => { void run(() => transcribeSessionRequest(id)); }} />}
            </View>
          ) : null}
          {session.status === "transcribed" ? (
            <View style={styles.section}>
              <Text style={body}>{t("therapy.review")}</Text>
              <Button label={t("therapy.createReport")} busy={busy} onPress={() => { void run(() => analyzeSessionRequest(id)); }} />
            </View>
          ) : null}
          {speakers.length && !working ? section(t("therapy.speakers"), (
            <>
              {speakers.map((label) => (
                <Field key={label} label={label} placeholder={t("therapy.speakerName")} value={names[label] ?? ""}
                  onChangeText={(v) => setNames({ ...names, [label]: v })} maxLength={30} />
              ))}
              <Button secondary label={t("therapy.saveNames")} busy={busy}
                disabled={!Object.values(names).some((v) => v.trim())} onPress={() => { void saveNames(); }} />
            </>
          )) : null}
          {failed ? (
            <View style={styles.section}>
              <Text style={body}>{t("therapy.failed")}</Text>
              <Button label={t("therapy.createReport")} busy={busy} onPress={() => { void run(() => analyzeSessionRequest(id)); }} />
            </View>
          ) : null}
          {report ? (
            <>
              {section(t("therapy.overview"), <Text selectable style={body}>{report.overview}</Text>)}
              {bullets(t("therapy.takeaways"), report.takeaways)}
              {bullets(t("therapy.topics"), report.topics)}
              {bullets(t("therapy.realizations"), report.realizations)}
              {section(t("therapy.recommendations"), report.recommendations.length
                ? report.recommendations.map((r, i) => (
                  <View key={i}>
                    <Text selectable style={body}>• {r.text}</Text>
                    {r.quote ? <Text selectable style={muted}>“{r.quote}”</Text> : null}
                  </View>
                ))
                : <Text style={muted}>{t("therapy.noRecommendations")}</Text>)}
              {bullets(t("therapy.nextTopics"), report.nextTopics)}
              {report.observations.length ? (
                <>
                  {bullets(t("therapy.observations"), report.observations)}
                  <Text style={muted}>{t("therapy.aiNote")}</Text>
                </>
              ) : null}
            </>
          ) : null}
          {section(t("therapy.actions"), (
            <>
              {session.actions.map((action) => (
                <View key={action.id} style={styles.actionRow}>
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: action.completed }}
                    accessibilityLabel={action.text}
                    disabled={busy}
                    style={styles.actionToggle}
                    onPress={() => { void changeAction(() => therapyRequest("PATCH", `/actions/${action.id}`, { completed: !action.completed })); }}
                  >
                    <Feather name={action.completed ? "check-circle" : "circle"} size={22} color={theme.orbPrimary} />
                    <Text style={[body, styles.flex, action.completed ? styles.done : null]}>{action.text}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${t("common.delete")}: ${action.text}`}
                    hitSlop={10}
                    disabled={busy}
                    onPress={() => { void changeAction(() => therapyRequest("DELETE", `/actions/${action.id}`)); }}
                  >
                    <Feather name="x" size={18} color={theme.textMuted} />
                  </Pressable>
                </View>
              ))}
              <Field label={t("therapy.newAction")} value={newAction} onChangeText={setNewAction} maxLength={500} />
              <Button
                secondary label={t("therapy.addAction")} disabled={!newAction.trim()} busy={busy}
                onPress={() => { void changeAction(async () => {
                  await therapyRequest("POST", `/sessions/${id}/actions`, { text: newAction });
                  setNewAction("");
                }); }}
              />
            </>
          ))}
          {section(t("therapy.text"), (
            <>
              <Field label={t("therapy.findInText")} value={find} onChangeText={setFind} />
              {sourceLines.length
                ? <Text selectable style={body}>{sourceLines.join("\n")}</Text>
                : <Text style={muted}>{t("therapy.noMatches")}</Text>}
            </>
          ))}
          {error ? <Text accessibilityRole="alert" style={[body, { color: theme.orbPrimary }]}>{error}</Text> : null}
          <Button label={t("therapy.edit")} onPress={() => setDraft(toDraft(session))} disabled={working} />
          <Button secondary label={t("therapy.delete")} onPress={() => setConfirming(true)} />
        </>
      )}
      <ConfirmDialog
        visible={confirming}
        title={t("therapy.deleteTitle")}
        message={t("therapy.deleteMessage")}
        confirmLabel={t("common.delete")}
        destructive
        loading={busy}
        onConfirm={remove}
        onCancel={() => setConfirming(false)}
      />
    </KeyboardAwareScrollViewCompat>
    {canTalk ? <TalkMic key={id} sessionId={id} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 24, fontFamily: FontFamily.medium, marginBottom: Spacing.xs },
  section: { marginTop: Spacing["2xl"], gap: Spacing.sm },
  heading: { fontSize: 15, fontFamily: FontFamily.medium },
  body: { fontSize: 16, lineHeight: 24, fontFamily: FontFamily.regular },
  muted: { fontSize: 13, lineHeight: 19, fontFamily: FontFamily.regular, marginBottom: Spacing.sm },
  center: { textAlign: "center" },
  actionRow: { flexDirection: "row", alignItems: "center", gap: Spacing.md },
  actionToggle: { flex: 1, flexDirection: "row", alignItems: "center", gap: Spacing.md, paddingVertical: Spacing.sm },
  flex: { flex: 1 },
  done: { textDecorationLine: "line-through", opacity: 0.6 },
  source: { minHeight: 200, maxHeight: 360 },
});
