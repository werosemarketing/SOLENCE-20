import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { DateField, dateText } from "@/components/DateField";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { Button, Field } from "@/components/TherapyUI";
import { analyzeSessionRequest, refreshSessions, therapyRequest } from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { MAX_SOURCE_CHARS, type SessionDetail } from "@shared/therapy";

type Props = NativeStackScreenProps<RootStackParamList, "TherapyNotes">;

export default function TherapyNotesScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(() => new Date());
  const [minutes, setMinutes] = useState("");
  const [inputType, setInputType] = useState<"notes" | "transcript">("notes");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    const duration = minutes.trim() ? Number(minutes) : null;
    if (duration !== null && !(Number.isInteger(duration) && duration >= 1 && duration <= 600)) {
      return setError(t("therapy.badDuration"));
    }
    if (text.trim().length < 20) return setError(t("therapy.tooShort"));
    setSaving(true);
    setError("");
    try {
      const session = await therapyRequest<SessionDetail>("POST", "/sessions", {
        title, sessionDate: dateText(date), durationMinutes: duration, inputType, sourceText: text,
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
      contentContainerStyle={{ paddingTop: headerHeight + Spacing.lg, paddingBottom: insets.bottom + Spacing["3xl"], paddingHorizontal: Spacing.xl }}
      testID="screen-therapy-notes"
    >
      <View style={styles.types}>
        {(["notes", "transcript"] as const).map((type) => (
          <View key={type} style={styles.flex}>
            <Button secondary={inputType !== type} label={t(`therapy.${type}`)} onPress={() => setInputType(type)} />
          </View>
        ))}
      </View>
      <Field
        label={t("therapy.text")} value={text} onChangeText={setText} multiline
        maxLength={MAX_SOURCE_CHARS} style={styles.source} testID="therapy-new-text"
      />
      <DateField label={t("therapy.sessionDate")} value={date} onChange={setDate} testID="notes-date" />
      <Field label={t("therapy.titleOptional")} value={title} onChangeText={setTitle} maxLength={120} />
      <Field label={t("therapy.duration")} value={minutes} onChangeText={setMinutes} keyboardType="number-pad" maxLength={3} />
      <Text style={[styles.disclosure, { color: theme.textMuted }]}>{t("therapy.disclosure")}</Text>
      {error ? <Text accessibilityRole="alert" style={[styles.disclosure, { color: theme.link }]}>{error}</Text> : null}
      <Button label={t("therapy.createReport")} onPress={save} busy={saving} testID="therapy-new-save" />
    </KeyboardAwareScrollViewCompat>
  );
}

const styles = StyleSheet.create({
  types: { flexDirection: "row", gap: Spacing.md },
  flex: { flex: 1 },
  source: { minHeight: 200, maxHeight: 360 },
  disclosure: { fontSize: 13, lineHeight: 19, fontFamily: FontFamily.regular, marginBottom: Spacing.lg },
});
