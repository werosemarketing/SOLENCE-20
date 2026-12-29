import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { ActionRow } from "@/components/ActionRow";
import { DateField } from "@/components/DateField";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { Button, Field } from "@/components/TherapyUI";
import { therapyRequest, useChange, usePreparation } from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

type Props = NativeStackScreenProps<RootStackParamList, "TherapyPrepare">;

const tomorrow = () => {
  const d = new Date(Date.now() + 86_400_000);
  d.setHours(10, 0, 0, 0);
  return d;
};

export default function TherapyPrepareScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const { t, i18n } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const { data, isLoading, refetch } = usePreparation();
  const { busy, error, run } = useChange();
  const [scheduled, setScheduled] = useState(false);
  const [when, setWhen] = useState(tomorrow);
  const [notes, setNotes] = useState("");
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState<{ sessionId: number; index: number; text: string } | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    if (!data || loaded.current) return;
    loaded.current = true;
    setNotes(data.appointment.notes);
    if (data.appointment.scheduledAt) {
      setScheduled(true);
      setWhen(new Date(data.appointment.scheduledAt));
    }
  }, [data]);

  const save = async () => {
    setProblem("");
    setSaved(false);
    if (scheduled && when.getTime() < Date.now() - 3 * 3_600_000) return setProblem(t("therapy.futureDate"));
    const ok = await run(() => therapyRequest("PUT", "/appointment", {
      scheduledAt: scheduled ? when.toISOString() : null, notes,
    }));
    setSaved(ok);
  };

  // Changing a suggested topic changes it in the session it came from.
  const saveTopics = (sessionId: number, nextTopics: string[]) =>
    run(() => therapyRequest("PUT", `/sessions/${sessionId}/topics`, { nextTopics }))
      .then((ok) => { if (ok) setEditing(null); });

  const muted = [styles.muted, { color: theme.textMuted }];
  const heading = (label: string) => (
    <Text accessibilityRole="header" style={[styles.heading, { color: theme.link }]}>{label}</Text>
  );

  return (
    <KeyboardAwareScrollViewCompat
      style={{ flex: 1, backgroundColor: theme.backgroundRoot }}
      contentContainerStyle={{ paddingTop: headerHeight + Spacing.lg, paddingBottom: insets.bottom + Spacing["3xl"], paddingHorizontal: Spacing.xl }}
      testID="screen-therapy-prepare"
    >
      {!data ? (
        isLoading ? <ActivityIndicator color={theme.orbPrimary} /> : (
          <View>
            <Text style={muted}>{t("therapy.loadError")}</Text>
            <Button secondary label={t("common.tryAgain")} onPress={() => { void refetch(); }} />
          </View>
        )
      ) : (
        <>
          {scheduled ? (
            <>
              <View style={styles.pickers}>
                <DateField label={t("therapy.when")} value={when} onChange={setWhen} testID="prepare-date" />
                <DateField label={t("therapy.time")} value={when} onChange={setWhen} mode="time" testID="prepare-time" />
              </View>
              <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setScheduled(false)}>
                <Text style={[styles.link, { color: theme.textMuted }]}>{t("therapy.removeAppointment")}</Text>
              </Pressable>
            </>
          ) : (
            <Button secondary label={t("therapy.scheduleNext")} onPress={() => setScheduled(true)} testID="prepare-schedule" />
          )}

          <View style={styles.section}>
            {heading(t("therapy.discuss"))}
            <Field label={t("therapy.yourNotes")} value={notes} onChangeText={(v) => { setNotes(v); setSaved(false); }} multiline maxLength={5000} testID="prepare-notes" />
            {problem || error ? <Text accessibilityRole="alert" style={[styles.muted, { color: theme.link }]}>{problem || error}</Text> : null}
            <Button label={t(saved ? "therapy.saved" : "common.save")} onPress={save} busy={busy} testID="prepare-save" />
          </View>

          <View style={styles.section}>
            {heading(t("therapy.unfinished"))}
            {data.actions.length ? data.actions.map((action) => (
              <ActionRow
                key={action.id} action={action} busy={busy} run={run}
                onEvidence={action.sessionId ? () => navigation.navigate("TherapyTranscript", { id: action.sessionId!, quote: action.quote }) : undefined}
              />
            )) : <Text style={muted}>{t("therapy.noOpenActions")}</Text>}
          </View>

          <View style={styles.section}>
            {heading(t("therapy.revisit"))}
            {data.topics.length ? data.topics.map((group) => (
              <View key={group.sessionId}>
                <Text style={muted}>{new Date(`${group.sessionDate}T12:00:00`).toLocaleDateString(i18n.language, { dateStyle: "medium" })}</Text>
                {group.nextTopics.map((topic, index) => editing?.sessionId === group.sessionId && editing.index === index ? (
                  <View key={index}>
                    <Field label={t("therapy.topic")} value={editing.text} onChangeText={(text) => setEditing({ ...editing, text })} maxLength={2000} />
                    <Button
                      label={t("common.save")} busy={busy} disabled={!editing.text.trim()}
                      onPress={() => { void saveTopics(group.sessionId, group.nextTopics.map((v, i) => (i === index ? editing.text : v))); }}
                    />
                    <Button secondary label={t("common.cancel")} onPress={() => setEditing(null)} />
                  </View>
                ) : (
                  <View key={index} style={styles.topic}>
                    <Text style={[styles.body, styles.flex, { color: theme.text }]}>{topic}</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel={`${t("therapy.edit")}: ${topic}`} hitSlop={10}
                      onPress={() => setEditing({ sessionId: group.sessionId, index, text: topic })}>
                      <Feather name="edit-2" size={18} color={theme.textMuted} />
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={`${t("common.delete")}: ${topic}`} hitSlop={10} disabled={busy}
                      onPress={() => { void saveTopics(group.sessionId, group.nextTopics.filter((_, i) => i !== index)); }}>
                      <Feather name="x" size={20} color={theme.textMuted} />
                    </Pressable>
                  </View>
                ))}
              </View>
            )) : <Text style={muted}>{t("therapy.noTopics")}</Text>}
          </View>
        </>
      )}
    </KeyboardAwareScrollViewCompat>
  );
}

const styles = StyleSheet.create({
  pickers: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.xl },
  section: { marginTop: Spacing["3xl"], gap: Spacing.sm },
  heading: { fontSize: 16, fontFamily: FontFamily.medium },
  muted: { fontSize: 13, lineHeight: 19, fontFamily: FontFamily.regular, marginVertical: Spacing.xs },
  link: { fontSize: 14, fontFamily: FontFamily.medium },
  body: { fontSize: 16, lineHeight: 24, fontFamily: FontFamily.regular },
  topic: { flexDirection: "row", alignItems: "center", gap: Spacing.lg, minHeight: 40 },
  flex: { flex: 1 },
});
