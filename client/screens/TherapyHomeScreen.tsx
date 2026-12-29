import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";

// Holding screen until the therapy dashboard is built.
export default function TherapyHomeScreen() {
  const { theme } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={[styles.container, { backgroundColor: theme.backgroundRoot }]} testID="screen-therapy-home">
      <Text style={[styles.title, { color: theme.text }]}>{t("auth.appName")}</Text>
      <Text style={[styles.body, { color: theme.textMuted }]}>{t("therapyHome.body")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: Spacing["2xl"] },
  title: { fontSize: 28, letterSpacing: 4, fontFamily: FontFamily.regular, marginBottom: Spacing.lg },
  body: { fontSize: 16, lineHeight: 24, textAlign: "center", fontFamily: FontFamily.regular },
});
