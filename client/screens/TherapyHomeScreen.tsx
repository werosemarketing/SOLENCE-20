import React from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { Button, SessionCard } from "@/components/TherapyUI";
import { useSessions } from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

// The full dashboard comes later; for now, add a session or reopen the latest.
export default function TherapyHomeScreen() {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const latest = useSessions().data?.[0];
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.backgroundRoot }}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + Spacing["3xl"] }]}
      testID="screen-therapy-home"
    >
      <Text style={[styles.title, { color: theme.text }]}>{t("auth.appName")}</Text>
      <Button label={t("therapy.addSession")} onPress={() => navigation.navigate("TherapyNew")} testID="home-add-session" />
      {latest ? (
        <>
          <Text style={[styles.heading, { color: theme.textMuted }]}>{t("therapy.latest")}</Text>
          <SessionCard session={latest} onPress={() => navigation.navigate("TherapySession", { id: latest.id })} />
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: Spacing.lg, paddingBottom: 120 },
  title: { fontSize: 28, letterSpacing: 4, fontFamily: FontFamily.regular, textAlign: "center", marginBottom: Spacing["3xl"] },
  heading: { fontSize: 14, fontFamily: FontFamily.medium, marginVertical: Spacing.md },
});
