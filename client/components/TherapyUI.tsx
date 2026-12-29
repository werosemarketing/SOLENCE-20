import React from "react";
import {
  ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps,
} from "react-native";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { BorderRadius, FontFamily, Spacing } from "@/constants/theme";
import type { SessionSummary } from "@shared/therapy";

export function Button({ label, onPress, secondary, disabled, busy, testID }: {
  label: string; onPress: () => void; secondary?: boolean; disabled?: boolean; busy?: boolean; testID?: string;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || busy}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        { borderColor: theme.orbPrimary, backgroundColor: secondary ? "transparent" : theme.orbPrimary },
        { opacity: disabled || busy ? 0.5 : pressed ? 0.8 : 1 },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={secondary ? theme.orbPrimary : theme.buttonText} />
      ) : (
        <Text style={[styles.buttonText, { color: secondary ? theme.orbPrimary : theme.buttonText }]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function Field({ label, style, ...props }: TextInputProps & { label: string }) {
  const { theme } = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: theme.text }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.tabIconDefault}
        {...props}
        style={[
          styles.input,
          { color: theme.text, backgroundColor: theme.backgroundSecondary },
          props.multiline ? styles.multiline : null,
          style,
        ]}
      />
    </View>
  );
}

export function SessionCard({ session, onPress }: { session: SessionSummary; onPress: () => void }) {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const status =
    session.status === "ready" ? null
      : session.status === "failed" || session.stalled ? t("therapy.notCreated")
        : session.status === "uploading" ? t("therapy.notUploaded")
        : session.status === "transcribing" ? t("therapy.transcribingShort")
        : session.status === "transcribed" ? t("therapy.readyToReview")
        : t("therapy.processingShort");
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={`therapy-session-${session.id}`}
      style={[styles.card, { backgroundColor: theme.backgroundDefault }]}
    >
      <Text style={[styles.cardTitle, { color: theme.text }]}>{session.title || t("therapy.untitled")}</Text>
      <Text style={[styles.meta, { color: theme.textMuted }]}>
        {[session.sessionDate, status,
          session.openActions ? t("therapy.openActions", { count: session.openActions }) : null,
        ].filter(Boolean).join(" · ")}
      </Text>
      {session.overview ? (
        <Text numberOfLines={3} style={[styles.meta, { color: theme.textMuted }]}>{session.overview}</Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: Spacing.buttonHeight, borderRadius: BorderRadius.full, borderWidth: 1,
    alignItems: "center", justifyContent: "center", paddingHorizontal: Spacing.xl, marginBottom: Spacing.md,
  },
  buttonText: { fontSize: 16, fontFamily: FontFamily.medium },
  field: { marginBottom: Spacing.lg },
  label: { fontSize: 14, fontFamily: FontFamily.medium, marginBottom: Spacing.xs },
  input: {
    borderRadius: BorderRadius.sm, padding: Spacing.md, fontSize: 16,
    minHeight: Spacing.inputHeight, fontFamily: FontFamily.regular,
  },
  multiline: { minHeight: 100, textAlignVertical: "top" },
  card: { borderRadius: BorderRadius.md, padding: Spacing.lg, marginBottom: Spacing.md, gap: Spacing.xs },
  cardTitle: { fontSize: 17, fontFamily: FontFamily.medium },
  meta: { fontSize: 14, lineHeight: 20, fontFamily: FontFamily.regular },
});
