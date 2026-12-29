import React, { useCallback, useState } from "react";
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { Button, Field, SessionCard } from "@/components/TherapyUI";
import { useSessions } from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

export default function TherapySessionsScreen() {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [search, setSearch] = useState("");
  const { data, isLoading, isError, refetch } = useSessions(search.trim());
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));
  return (
    <View style={{ flex: 1, backgroundColor: theme.backgroundRoot, paddingTop: insets.top }}>
    <FlatList
      contentContainerStyle={[styles.content, { paddingTop: Spacing.xl }]}
      keyboardShouldPersistTaps="handled"
      data={data ?? []}
      keyExtractor={(item) => String(item.id)}
      renderItem={({ item }) => (
        <SessionCard session={item} onPress={() => navigation.navigate("TherapySession", { id: item.id })} />
      )}
      ListHeaderComponent={
        <View>
          <Button label={t("therapy.addSession")} onPress={() => navigation.navigate("TherapyNew")} testID="sessions-add" />
          <Field label={t("therapy.search")} value={search} onChangeText={setSearch} testID="sessions-search" />
        </View>
      }
      ListEmptyComponent={
        isLoading ? <ActivityIndicator color={theme.orbPrimary} /> : (
          <View>
            <Text style={[styles.empty, { color: theme.textMuted }]}>
              {t(isError ? "therapy.loadError" : search.trim() ? "therapy.noMatches" : "therapy.empty")}
            </Text>
            {isError ? <Button secondary label={t("common.tryAgain")} onPress={() => { void refetch(); }} /> : null}
          </View>
        )
      }
      testID="screen-therapy-sessions"
    />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: Spacing.lg, paddingBottom: 120 },
  empty: { textAlign: "center", fontSize: 15, fontFamily: FontFamily.regular, marginVertical: Spacing.xl },
});
