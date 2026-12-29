import React, { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import { useFocusEffect } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { BorderRadius, FontFamily, Spacing } from "@/constants/theme";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { Button, Field } from "@/components/TherapyUI";
import { queryClient } from "@/lib/query-client";
import { JOURNAL_KEY, therapyRequest, useJournal } from "@/lib/therapy-api";

export default function JournalScreen() {
  const { theme } = useTheme();
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const { data, isLoading, isError, refetch } = useJournal();
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      await queryClient.invalidateQueries({ queryKey: [JOURNAL_KEY] });
    } catch {
      setError(t("therapy.saveError"));
    } finally {
      setBusy(false);
    }
  };
  const reset = () => { setText(""); setEditing(null); };
  const save = () => run(async () => {
    await therapyRequest(editing ? "PATCH" : "POST", editing ? `/journal/${editing}` : "/journal", { body: text });
    reset();
  });
  const muted = [styles.muted, { color: theme.textMuted }];

  return (
    <View style={{ flex: 1, backgroundColor: theme.backgroundRoot, paddingTop: insets.top }}>
    <KeyboardAwareScrollViewCompat
      style={{ flex: 1 }}
      contentContainerStyle={{
        paddingTop: Spacing.xl,
        paddingBottom: tabBarHeight + Spacing.xl,
        paddingHorizontal: Spacing.xl,
      }}
      testID="screen-journal"
    >
      <Field
        label={t(editing ? "therapy.editEntry" : "therapy.newEntry")} value={text} onChangeText={setText}
        multiline maxLength={20000} testID="journal-text"
      />
      {error ? <Text accessibilityRole="alert" style={[styles.muted, { color: theme.link }]}>{error}</Text> : null}
      <Button label={t("common.save")} onPress={save} disabled={!text.trim()} busy={busy} testID="journal-save" />
      {editing ? <Button secondary label={t("common.cancel")} onPress={reset} /> : null}
      {isLoading ? <ActivityIndicator color={theme.orbPrimary} /> : null}
      {isError ? <Button secondary label={t("common.tryAgain")} onPress={() => { void refetch(); }} /> : null}
      {isError ? <Text style={muted}>{t("therapy.loadError")}</Text> : null}
      {data && !data.length ? <Text style={muted}>{t("therapy.journalEmpty")}</Text> : null}
      {data?.map((entry) => (
        <View key={entry.id} style={[styles.card, { backgroundColor: theme.backgroundDefault }]}>
          <Text style={muted}>{new Date(entry.createdAt).toLocaleDateString(i18n.language, { dateStyle: "medium" })}</Text>
          <Text selectable style={[styles.body, { color: theme.text }]}>{entry.body}</Text>
          <View style={styles.links}>
            <Pressable accessibilityRole="button" hitSlop={10} onPress={() => { setEditing(entry.id); setText(entry.body); }}>
              <Text style={[styles.link, { color: theme.link }]}>{t("therapy.edit")}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setRemoving(entry.id)}>
              <Text style={[styles.link, { color: theme.textMuted }]}>{t("common.delete")}</Text>
            </Pressable>
          </View>
        </View>
      ))}
      <ConfirmDialog
        visible={removing !== null}
        title={t("therapy.deleteEntry")}
        confirmLabel={t("common.delete")}
        destructive
        loading={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const id = removing;
          void run(async () => {
            await therapyRequest("DELETE", `/journal/${id}`);
            if (editing === id) reset();
          }).then(() => setRemoving(null));
        }}
      />
    </KeyboardAwareScrollViewCompat>
    </View>
  );
}

const styles = StyleSheet.create({
  muted: { fontSize: 13, lineHeight: 19, fontFamily: FontFamily.regular, marginBottom: Spacing.sm },
  body: { fontSize: 16, lineHeight: 24, fontFamily: FontFamily.regular },
  card: { borderRadius: BorderRadius.md, padding: Spacing.lg, marginBottom: Spacing.md },
  links: { flexDirection: "row", gap: Spacing.xl, marginTop: Spacing.md },
  link: { fontSize: 14, fontFamily: FontFamily.medium },
});
