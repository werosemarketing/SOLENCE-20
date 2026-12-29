import React, { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { Button, Field } from "@/components/TherapyUI";
import { analyzeSessionRequest, refreshSessions, therapyRequest } from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { isDate, MAX_SOURCE_CHARS, type SessionDetail } from "@shared/therapy";

type Props = NativeStackScreenProps<RootStackParamList, "TherapyNew">;

const today = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

export default function TherapyNewSessionScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(today);
  const [minutes, setMinutes] = useState("");
  const [inputType, setInputType] = useState<"notes" | "transcript">("notes");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    const duration = minutes.trim() ? Number(minutes) : null;
    if (!isDate(date)) return setError(t("therapy.badDate"));
    if (duration !== null && !(Number.isInteger(duration) && duration >= 1 && duration <= 600)) {
      return setError(t("therapy.badDuration"));
    }
    if (text.trim().length < 20) return setError(t("therapy.tooShort"));
    setSaving(true);
    setError("");
    try {
      const session = await therapyRequest<SessionDetail>("POST", "/sessions", {
        title, sessionDate: date, durationMinutes: duration, inputType, sourceText: text,
      });
      void refreshSessions();
      // The report screen shows progress and offers a retry if this fails.
      void analyzeSessionRequest(session.id).catch(() => {});
      navigation.replace("TherapySession", { id: session.id });
    } catch {
      setError(t("therapy.saveError"));
      setSaving(false);
    }
  };

  return (
    <KeyboardAwareScrollViewCompat
      style={{ flex: 1, backgroundColor: theme.backgroundRoot }}
      contentContainerStyle={{
        paddingTop: headerHeight + Spacing.lg,
        paddingBottom: insets.bottom + Spacing["3xl"],
        paddingHorizontal: Spacing.lg,
      }}
      testID="screen-therapy-new"
    >
      <Button secondary label={t("therapy.recordSession")} onPress={() => navigation.replace("TherapyCapture", { mode: "record" })} testID="new-record" />
      <Button secondary label={t("therapy.importSession")} onPress={() => navigation.replace("TherapyCapture", { mode: "import" })} testID="new-import" />
      <Text style={[styles.disclosure, { color: theme.textMuted }]}>{t("therapy.orType")}</Text>
      <Field label={t("therapy.titleOptional")} value={title} onChangeText={setTitle} maxLength={120} />
      <Field label={t("therapy.date")} value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" maxLength={10} />
      <Field label={t("therapy.duration")} value={minutes} onChangeText={setMinutes} keyboardType="number-pad" maxLength={3} />
      <Button secondary={inputType !== "notes"} label={t("therapy.notes")} onPress={() => setInputType("notes")} />
      <Button secondary={inputType !== "transcript"} label={t("therapy.transcript")} onPress={() => setInputType("transcript")} />
      <Field
        label={t("therapy.text")} value={text} onChangeText={setText} multiline
        maxLength={MAX_SOURCE_CHARS} style={styles.source} testID="therapy-new-text"
      />
      <Text style={[styles.disclosure, { color: theme.textMuted }]}>{t("therapy.disclosure")}</Text>
      {error ? <Text accessibilityRole="alert" style={[styles.disclosure, { color: theme.orbPrimary }]}>{error}</Text> : null}
      <Button label={t("therapy.createReport")} onPress={save} busy={saving} testID="therapy-new-save" />
    </KeyboardAwareScrollViewCompat>
  );
}

const styles = StyleSheet.create({
  source: { minHeight: 220, maxHeight: 360 },
  disclosure: { fontSize: 13, lineHeight: 19, fontFamily: FontFamily.regular, marginBottom: Spacing.lg },
});
