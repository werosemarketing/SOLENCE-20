import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { BorderRadius, FontFamily, Spacing } from "@/constants/theme";
import { ActionRow } from "@/components/ActionRow";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { CrisisBanner } from "@/components/CrisisBanner";
import { DateField, dateText } from "@/components/DateField";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { TalkMic } from "@/components/TalkMic";
import { Button, Field } from "@/components/TherapyUI";
import { containsCrisisLanguage } from "@/lib/rating";
import { queryClient } from "@/lib/query-client";
import {
  analyzeSessionRequest, refreshSessions, SESSION_KEY, therapyRequest,
  transcribeSessionRequest, useChange, useSession,
} from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import type { SessionDetail, SessionReport } from "@shared/therapy";

type Props = NativeStackScreenProps<RootStackParamList, "TherapySession">;

const LISTS = ["takeaways", "nextTopics", "optionalTopics", "topics", "realizations", "observations"] as const;
type ListKey = (typeof LISTS)[number];
type Draft = Record<ListKey | "title" | "overview" | "recommendations" | "source", string> & { date: Date };

const toLines = (value: string) => value.split("\n").map((v) => v.trim()).filter(Boolean);

function toDraft(session: SessionDetail): Draft {
  const report = session.report;
  const lists = Object.fromEntries(LISTS.map((k) => [k, report?.[k]?.join("\n") ?? ""])) as Record<ListKey, string>;
  return {
    ...lists,
    title: session.title,
    date: new Date(`${session.sessionDate}T12:00:00`),
    overview: report?.overview ?? "",
    recommendations: report?.recommendations.map((r) => r.text).join("\n") ?? "",
    source: session.sourceText,
  };
}

export default function TherapySessionScreen({ route, navigation }: Props) {
  const { id } = route.params;
  const { theme } = useTheme();
  const { t, i18n } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const { data: session, isLoading, refetch } = useSession(id);
  const { busy, error, run } = useChange();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState<{ text: string; details: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [showCrisis, setShowCrisis] = useState(true);

  const save = async () => {
    if (!draft || !session) return;
    let report: SessionReport | undefined;
    if (session.report) {
      const lists = Object.fromEntries(LISTS.map((k) => [k, toLines(draft[k])])) as Record<ListKey, string[]>;
      report = {
        ...lists,
        overview: draft.overview.trim(),
        // Keep the supporting quote only while the line is unchanged.
        recommendations: toLines(draft.recommendations).map((text) =>
          session.report!.recommendations.find((r) => r.text === text) ??
            { text, quote: "", kind: "recommendation" as const, timestamp: "" }),
      };
    }
    const ok = await run(() => therapyRequest("PATCH", `/sessions/${id}`, {
      title: draft.title, sessionDate: dateText(draft.date), sourceText: draft.source.trim() || undefined, report,
    }));
    if (ok) setDraft(null);
  };

  const remove = async () => {
    const ok = await run(async () => {
      await therapyRequest("DELETE", `/sessions/${id}`);
      queryClient.removeQueries({ queryKey: [SESSION_KEY, id] });
      await refreshSessions();
    });
    setConfirming(false);
    if (ok) navigation.goBack();
  };

  const body = [styles.body, { color: theme.text }];
  const muted = [styles.muted, { color: theme.textMuted }];
  const card = [styles.card, { backgroundColor: theme.backgroundDefault }];
  const openText = (quote?: string) => navigation.navigate("TherapyTranscript", { id, quote });

  const section = (label: string, children: React.ReactNode) => (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{label}</Text>
      {children}
    </View>
  );
  const fold = (key: string, label: string, children: React.ReactNode) => (
    <View style={card}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: !!expanded[key] }}
        onPress={() => setExpanded({ ...expanded, [key]: !expanded[key] })}
        style={styles.foldHeader}
        testID={`fold-${key}`}
      >
        <Text style={[styles.foldTitle, { color: theme.text }]}>{label}</Text>
        <Feather name={expanded[key] ? "chevron-up" : "chevron-down"} size={20} color={theme.textMuted} />
      </Pressable>
      {expanded[key] ? <View style={styles.foldBody}>{children}</View> : null}
    </View>
  );
  const bullets = (items: string[]) =>
    items.length
      ? items.map((item, i) => <Text key={i} selectable style={body}>• {item}</Text>)
      : <Text style={muted}>{t("therapy.nothingHere")}</Text>;

  const report = session?.report;
  const noText = !!session && !session.sourceText;
  const failed = !noText && (session?.status === "failed" || (session?.status === "processing" && session.stalled));
  const audioStopped = noText && (session.status === "uploading" || session.status === "failed" || session.stalled);
  const working = !!session && !session.stalled &&
    (session.status === "processing" || session.status === "transcribing");
  const done = session?.actions.filter((a) => a.completed).length ?? 0;
  const total = session?.actions.length ?? 0;
  const canTalk = !!session?.sourceText && !working && !draft;

  return (
    <View style={[styles.flex, { backgroundColor: theme.backgroundRoot }]}>
      <KeyboardAwareScrollViewCompat
        style={styles.flex}
        contentContainerStyle={{
          paddingTop: headerHeight + Spacing.lg,
          paddingBottom: insets.bottom + Spacing["3xl"] + (canTalk ? 140 : 0),
          paddingHorizontal: Spacing.xl,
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
            <DateField label={t("therapy.sessionDate")} value={draft.date} onChange={(date) => setDraft({ ...draft, date })} />
            {report ? (
              <>
                <Field multiline label={t("therapy.summary")} value={draft.overview} onChangeText={(v) => setDraft({ ...draft, overview: v })} />
                <Text style={muted}>{t("therapy.onePerLine")}</Text>
                <Field multiline label={t("therapy.recommendations")} value={draft.recommendations} onChangeText={(v) => setDraft({ ...draft, recommendations: v })} />
                {LISTS.map((key) => (
                  <Field key={key} multiline label={t(`therapy.${key}`)} value={draft[key]} onChangeText={(v) => setDraft({ ...draft, [key]: v })} />
                ))}
              </>
            ) : null}
            <Field multiline label={t("therapy.text")} value={draft.source} onChangeText={(v) => setDraft({ ...draft, source: v })} style={styles.source} />
            {error ? <Text accessibilityRole="alert" style={[body, { color: theme.link }]}>{error}</Text> : null}
            <Button label={t("common.save")} onPress={save} busy={busy} />
            <Button secondary label={t("common.cancel")} onPress={() => setDraft(null)} />
          </>
        ) : (
          <>
            <View style={styles.header}>
              <View style={styles.flex}>
                <Text selectable accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
                  {session.title || t("therapy.untitled")}
                </Text>
                <Text style={muted}>
                  {[
                    new Date(`${session.sessionDate}T12:00:00`).toLocaleDateString(i18n.language, { dateStyle: "medium" }),
                    session.durationMinutes ? t("therapy.minutes", { count: session.durationMinutes }) : null,
                  ].filter(Boolean).join(" · ")}
                </Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={t("therapy.edit")} hitSlop={10} disabled={working}
                onPress={() => setDraft(toDraft(session))} style={{ opacity: working ? 0.4 : 1 }} testID="session-edit">
                <Feather name="edit-2" size={22} color={theme.link} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t("therapy.delete")} hitSlop={10}
                onPress={() => setConfirming(true)} testID="session-delete">
                <Feather name="trash-2" size={22} color={theme.textMuted} />
              </Pressable>
            </View>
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
            {failed ? (
              <View style={styles.section}>
                <Text style={body}>{t("therapy.failed")}</Text>
                <Button label={t("therapy.createReport")} busy={busy} onPress={() => { void run(() => analyzeSessionRequest(id)); }} />
              </View>
            ) : null}

            {report ? (
              <>
                {section(t("therapy.summary"), <View style={card}><Text selectable style={body}>{report.overview}</Text></View>)}
                {report.takeaways.length ? section(t("therapy.takeaways"), report.takeaways.map((item, i) => (
                  <View key={i} style={card}><Text selectable style={body}>{item}</Text></View>
                ))) : null}
              </>
            ) : null}

            {report || total ? section(t("therapy.actions"), (
              <>
                {total ? (
                  <>
                    <Text style={muted}>{t("therapy.doneCount", { done, total })}</Text>
                    <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: total, now: done }} style={[styles.track, { backgroundColor: theme.backgroundTertiary }]}>
                      <View style={[styles.fill, { backgroundColor: theme.orbPrimary, width: `${(done / total) * 100}%` }]} />
                    </View>
                  </>
                ) : <Text style={muted}>{t("therapy.noAgreed")}</Text>}
                {session.actions.map((action) => (
                  <ActionRow key={action.id} action={action} busy={busy} run={run} onEvidence={() => openText(action.quote)} />
                ))}
                {adding ? (
                  <View>
                    <Field label={t("therapy.taskTitle")} value={adding.text} onChangeText={(text) => setAdding({ ...adding, text })} maxLength={500} />
                    <Field label={t("therapy.taskDetails")} value={adding.details} onChangeText={(details) => setAdding({ ...adding, details })} multiline maxLength={2000} />
                    <Button label={t("therapy.addAction")} busy={busy} disabled={!adding.text.trim()}
                      onPress={() => { void run(() => therapyRequest("POST", `/sessions/${id}/actions`, adding)).then((ok) => { if (ok) setAdding(null); }); }} />
                    <Button secondary label={t("common.cancel")} onPress={() => setAdding(null)} />
                  </View>
                ) : (
                  <Pressable accessibilityRole="button" onPress={() => setAdding({ text: "", details: "" })} style={styles.add} testID="session-add-task">
                    <Feather name="plus" size={18} color={theme.link} />
                    <Text style={[styles.link, { color: theme.link }]}>{t("therapy.addAction")}</Text>
                  </Pressable>
                )}
              </>
            )) : null}

            {report ? (
              <>
                {section(t("therapy.nextSession"), (
                  <View style={card}>
                    <Text style={[styles.foldTitle, { color: theme.text }]}>{t("therapy.nextTopics")}</Text>
                    {bullets(report.nextTopics)}
                    {report.optionalTopics?.length ? (
                      <>
                        <Text style={[styles.foldTitle, styles.gap, { color: theme.textMuted }]}>{t("therapy.optionalTopics")}</Text>
                        {bullets(report.optionalTopics)}
                      </>
                    ) : null}
                  </View>
                ))}
                {section(t("therapy.insights"), (
                  <>
                    {fold("topics", t("therapy.topics"), bullets(report.topics))}
                    {fold("realizations", t("therapy.realizations"), bullets(report.realizations))}
                    {fold("recommendations", t("therapy.recommendations"), report.recommendations.length
                      ? report.recommendations.map((r, i) => (
                        <View key={i} style={styles.item}>
                          {r.kind === "suggestion" ? <Text style={[styles.tag, { color: theme.link }]}>{t("therapy.optionalTag")}</Text> : null}
                          <Text selectable style={body}>{r.text}</Text>
                          {r.quote ? (
                            <Pressable accessibilityRole="button" onPress={() => openText(r.quote)}>
                              <Text style={muted}>{r.timestamp ? `${r.timestamp}  ` : ""}“{r.quote}”</Text>
                              <Text style={[styles.link, { color: theme.link }]}>{t("therapy.showInText")}</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      ))
                      : <Text style={muted}>{t("therapy.noRecommendations")}</Text>)}
                    {fold("observations", t("therapy.observations"), (
                      <>
                        <Text style={muted}>{t("therapy.aiNote")}</Text>
                        {bullets(report.observations)}
                      </>
                    ))}
                  </>
                ))}
              </>
            ) : null}

            {session.sourceText ? (
              <View style={styles.section}>
                <Pressable accessibilityRole="button" onPress={() => openText()} style={[card, styles.foldHeader]} testID="session-transcript">
                  <Text style={[styles.foldTitle, { color: theme.text }]}>
                    {t(session.inputType === "notes" ? "therapy.yourNotes" : "therapy.transcript")}
                  </Text>
                  <Feather name="chevron-right" size={20} color={theme.textMuted} />
                </Pressable>
              </View>
            ) : null}
            {error ? <Text accessibilityRole="alert" style={[body, { color: theme.link }]}>{error}</Text> : null}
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
  flex: { flex: 1 },
  header: { flexDirection: "row", alignItems: "flex-start", gap: Spacing.xl },
  title: { fontSize: 24, lineHeight: 31, fontFamily: FontFamily.medium, marginBottom: Spacing.xs },
  section: { marginTop: Spacing["2xl"], gap: Spacing.md },
  heading: { fontSize: 18, fontFamily: FontFamily.medium },
  card: { borderRadius: BorderRadius.md, padding: Spacing.lg, gap: Spacing.sm },
  body: { fontSize: 16, lineHeight: 24, fontFamily: FontFamily.regular },
  muted: { fontSize: 13, lineHeight: 19, fontFamily: FontFamily.regular },
  center: { textAlign: "center" },
  foldHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 28 },
  foldTitle: { fontSize: 15, fontFamily: FontFamily.medium },
  foldBody: { gap: Spacing.sm, marginTop: Spacing.sm },
  gap: { marginTop: Spacing.md },
  item: { gap: Spacing.xs, marginBottom: Spacing.sm },
  tag: { fontSize: 12, fontFamily: FontFamily.medium },
  link: { fontSize: 14, fontFamily: FontFamily.medium },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  fill: { height: 6 },
  add: { flexDirection: "row", alignItems: "center", gap: Spacing.sm, paddingVertical: Spacing.sm },
  source: { minHeight: 200, maxHeight: 360 },
});
