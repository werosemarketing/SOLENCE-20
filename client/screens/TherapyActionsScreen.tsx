import React, { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { ActionRow } from "@/components/ActionRow";
import { Button } from "@/components/TherapyUI";
import { useActions, useChange } from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

type Props = NativeStackScreenProps<RootStackParamList, "TherapyActions">;

export default function TherapyActionsScreen({ route, navigation }: Props) {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const { data, isLoading, refetch } = useActions();
  const { busy, error, run } = useChange();
  const focus = route.params?.focus;
  const [showDone, setShowDone] = useState(() => !!data?.find((a) => a.id === focus)?.completed);
  const open = data?.filter((a) => !a.completed) ?? [];
  const done = data?.filter((a) => a.completed) ?? [];
  const muted = [styles.muted, { color: theme.textMuted }];
  const row = (action: (typeof open)[number]) => (
    <ActionRow
      key={action.id} action={action} busy={busy} run={run} startOpen={action.id === focus}
      onEvidence={action.sessionId
        ? () => navigation.navigate("TherapyTranscript", { id: action.sessionId!, quote: action.quote })
        : undefined}
    />
  );

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.backgroundRoot }}
      contentContainerStyle={{ paddingTop: headerHeight + Spacing.lg, paddingBottom: insets.bottom + Spacing["3xl"], paddingHorizontal: Spacing.xl }}
      keyboardShouldPersistTaps="handled"
      testID="screen-therapy-actions"
    >
      {!data ? (
        isLoading ? <ActivityIndicator color={theme.orbPrimary} /> : (
          <View>
            <Text style={muted}>{t("therapy.loadError")}</Text>
            <Button secondary label={t("common.tryAgain")} onPress={() => { void refetch(); }} />
          </View>
        )
      ) : (
        <>
          {open.length ? open.map(row) : <Text style={muted}>{t("therapy.noOpenActions")}</Text>}
          {done.length ? (
            <>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: showDone }} onPress={() => setShowDone(!showDone)} style={styles.toggle}>
                <Text style={[styles.link, { color: theme.link }]}>
                  {t(showDone ? "therapy.hideCompleted" : "therapy.showCompleted", { count: done.length })}
                </Text>
              </Pressable>
              {showDone ? done.map(row) : null}
            </>
          ) : null}
          {error ? <Text accessibilityRole="alert" style={[styles.muted, { color: theme.link }]}>{error}</Text> : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  muted: { fontSize: 14, lineHeight: 20, fontFamily: FontFamily.regular, marginVertical: Spacing.md },
  toggle: { paddingVertical: Spacing.lg },
  link: { fontSize: 14, fontFamily: FontFamily.medium },
});
