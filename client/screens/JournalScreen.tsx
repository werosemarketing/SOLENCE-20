import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";

// Journal entries are the next phase; the table already exists.
export default function JournalScreen() {
  const { theme } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={[styles.container, { backgroundColor: theme.backgroundRoot }]} testID="screen-journal">
      <Text style={[styles.body, { color: theme.textMuted }]}>{t("therapy.journalSoon")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: Spacing["2xl"] },
  body: { fontSize: 16, textAlign: "center", fontFamily: FontFamily.regular },
});
