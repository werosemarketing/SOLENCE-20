import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, StyleSheet, Text, View } from "react-native";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { Button, Field } from "@/components/TherapyUI";
import { refreshHome, therapyRequest, useHome } from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

type Props = NativeStackScreenProps<RootStackParamList, "TherapyPrepare">;

const pad = (n: number) => String(n).padStart(2, "0");
const dateText = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeText = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const tomorrow = () => {
  const d = new Date(Date.now() + 86_400_000);
  d.setHours(10, 0, 0, 0);
  return d;
};

export default function TherapyPrepareScreen({ navigation }: Props) {
  const { theme, isDark } = useTheme();
  const { t, i18n } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const { data, isLoading, refetch } = useHome();
  const [when, setWhen] = useState(tomorrow);
  // The browser has no native picker here, so web types the date and time.
  const [webDate, setWebDate] = useState(() => dateText(tomorrow()));
  const [webTime, setWebTime] = useState("10:00");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const loaded = useRef(false);

  useEffect(() => {
    if (!data || loaded.current) return;
    loaded.current = true;
    if (!data.appointment) return;
    const saved = new Date(data.appointment.scheduledAt);
    setWhen(saved);
    setWebDate(dateText(saved));
    setWebTime(timeText(saved));
    setNotes(data.appointment.notes);
  }, [data]);

  const pickAndroid = (mode: "date" | "time") =>
    DateTimePickerAndroid.open({
      value: when,
      mode,
      onChange: (event, value) => { if (event.type === "set" && value) setWhen(value); },
    });

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      await refreshHome();
      navigation.goBack();
    } catch {
      setError(t("therapy.saveError"));
      setBusy(false);
    }
  };

  const save = () => {
    const chosen = Platform.OS === "web" ? new Date(`${webDate}T${webTime}:00`) : when;
    if (Number.isNaN(chosen.getTime()) || chosen.getTime() < Date.now()) return setError(t("therapy.futureDate"));
    void run(() => therapyRequest("PUT", "/appointment", { scheduledAt: chosen.toISOString(), notes }));
  };

  const open = data?.actions.filter((a) => !a.completed) ?? [];
  const topics = data?.latest?.nextTopics ?? [];
  const body = [styles.body, { color: theme.text }];
  const list = (label: string, items: string[]) =>
    items.length ? (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.link }]}>{label}</Text>
        {items.map((item, i) => <Text key={i} style={body}>• {item}</Text>)}
      </View>
    ) : null;

  return (
    <KeyboardAwareScrollViewCompat
      style={{ flex: 1, backgroundColor: theme.backgroundRoot }}
      contentContainerStyle={{
        paddingTop: headerHeight + Spacing.lg,
        paddingBottom: insets.bottom + Spacing["3xl"],
        paddingHorizontal: Spacing.xl,
      }}
      testID="screen-therapy-prepare"
    >
      {!data ? (
        isLoading ? <ActivityIndicator color={theme.orbPrimary} /> : (
          <>
            <Text style={body}>{t("therapy.loadError")}</Text>
            <Button secondary label={t("common.tryAgain")} onPress={() => { void refetch(); }} />
          </>
        )
      ) : (
        <>
          <Text style={[styles.heading, styles.gap, { color: theme.text }]}>{t("therapy.when")}</Text>
          {Platform.OS === "web" ? (
            <>
              <Field label={t("therapy.date")} value={webDate} onChangeText={setWebDate} maxLength={10} testID="prepare-date" />
              <Field label={t("therapy.time")} value={webTime} onChangeText={setWebTime} maxLength={5} testID="prepare-time" />
            </>
          ) : Platform.OS === "ios" ? (
            <View style={styles.picker}>
              <DateTimePicker
                value={when}
                mode="datetime"
                display="compact"
                themeVariant={isDark ? "dark" : "light"}
                accentColor={theme.orbPrimary}
                locale={i18n.language}
                onChange={(_event, value) => { if (value) setWhen(value); }}
              />
            </View>
          ) : (
            <>
              <Button secondary label={when.toLocaleDateString(i18n.language)} onPress={() => pickAndroid("date")} />
              <Button secondary label={timeText(when)} onPress={() => pickAndroid("time")} />
            </>
          )}
          <Field
            label={t("therapy.discuss")} value={notes} onChangeText={setNotes}
            multiline maxLength={5000} testID="prepare-notes"
          />
          {error ? <Text accessibilityRole="alert" style={[body, { color: theme.link }]}>{error}</Text> : null}
          <Button label={t("common.save")} onPress={save} busy={busy} testID="prepare-save" />
          {data.appointment ? (
            <Button secondary label={t("therapy.removeAppointment")} disabled={busy}
              onPress={() => { void run(() => therapyRequest("DELETE", "/appointment")); }} />
          ) : null}
          {list(t("therapy.nextTopics"), topics)}
          {list(t("therapy.openTasks"), open.map((a) => a.text))}
        </>
      )}
    </KeyboardAwareScrollViewCompat>
  );
}

const styles = StyleSheet.create({
  heading: { fontSize: 15, fontFamily: FontFamily.medium },
  gap: { marginBottom: Spacing.sm },
  picker: { alignItems: "flex-start", marginBottom: Spacing.xl },
  body: { fontSize: 16, lineHeight: 24, fontFamily: FontFamily.regular },
  section: { marginTop: Spacing.xl, gap: Spacing.sm },
});
