import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { BorderRadius, FontFamily, Spacing } from "@/constants/theme";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

type Props = NativeStackScreenProps<RootStackParamList, "TherapyNew">;

export default function TherapyNewSessionScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const options = [
    { id: "record", icon: "mic", title: "menuRecord", hint: "recordHint", go: () => navigation.navigate("TherapyCapture", { mode: "record" }) },
    { id: "import", icon: "upload", title: "menuImport", hint: "importHint", go: () => navigation.navigate("TherapyCapture", { mode: "import" }) },
    { id: "notes", icon: "edit-3", title: "menuNotes", hint: "notesHint", go: () => navigation.navigate("TherapyNotes") },
  ] as const;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.backgroundRoot }}
      contentContainerStyle={{
        paddingTop: headerHeight + Spacing.lg, paddingBottom: insets.bottom + Spacing["3xl"],
        paddingHorizontal: Spacing.xl, gap: Spacing.lg,
      }}
      testID="screen-therapy-new"
    >
      {options.map((option) => (
        <Pressable
          key={option.id}
          accessibilityRole="button"
          onPress={option.go}
          testID={`new-${option.id}`}
          style={({ pressed }) => [styles.card, { backgroundColor: theme.backgroundDefault, opacity: pressed ? 0.8 : 1 }]}
        >
          <Feather name={option.icon} size={26} color={theme.orbPrimary} />
          <View style={styles.flex}>
            <Text style={[styles.title, { color: theme.text }]}>{t(`therapy.${option.title}`)}</Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{t(`therapy.${option.hint}`)}</Text>
          </View>
          <Feather name="chevron-right" size={22} color={theme.textMuted} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: Spacing.lg, padding: Spacing.xl, borderRadius: BorderRadius.lg },
  flex: { flex: 1, gap: Spacing.xs },
  title: { fontSize: 17, fontFamily: FontFamily.medium },
  hint: { fontSize: 14, lineHeight: 20, fontFamily: FontFamily.regular },
});
