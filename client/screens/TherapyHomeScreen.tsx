import React, { useCallback, useState } from "react";
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { BorderRadius, FontFamily, Spacing } from "@/constants/theme";
import { Button } from "@/components/TherapyUI";
import { refreshSessions, therapyRequest, useHome } from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

const VISIBLE_ACTIONS = 3;

export default function TherapyHomeScreen() {
  const { theme, isDark } = useTheme();
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { data, isLoading, isError, refetch } = useHome();
  const [menu, setMenu] = useState(false);
  const [saving, setSaving] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  const peach = isDark ? "#3a2b2c" : "#F8E2D0";
  const border = isDark ? "#3a3546" : "#EADBCB";
  const card = [styles.card, { borderColor: border, backgroundColor: theme.backgroundRoot }];
  const heading = [styles.heading, { color: theme.text }];
  const muted = [styles.muted, { color: theme.textMuted }];

  const hour = new Date().getHours();
  const greeting = t(hour >= 5 && hour < 12 ? "therapy.morning" : hour >= 12 && hour < 18 ? "therapy.afternoon" : "therapy.evening");

  // Session dates have no time zone, so format them as local calendar days.
  const day = (value: string) =>
    new Date(`${value}T12:00:00`).toLocaleDateString(i18n.language, { month: "short", day: "numeric", year: "numeric" });

  const toggle = async (id: number, completed: boolean) => {
    setSaving(id);
    setFailed(false);
    try {
      await therapyRequest("PATCH", `/actions/${id}`, { completed });
      await refreshSessions();
    } catch {
      setFailed(true);
    } finally {
      setSaving(null);
    }
  };

  const add = (go: () => void) => { setMenu(false); go(); };
  const options = [
    { icon: "mic", label: t("therapy.menuRecord"), go: () => navigation.navigate("TherapyCapture", { mode: "record" }) },
    { icon: "upload", label: t("therapy.menuImport"), go: () => navigation.navigate("TherapyCapture", { mode: "import" }) },
    { icon: "edit-3", label: t("therapy.menuNotes"), go: () => navigation.navigate("TherapyNotes") },
  ] as const;

  const actions = data?.actions ?? [];
  const done = actions.filter((a) => a.completed).length;
  // Finished items are counted but kept out of the way.
  const open = actions.filter((a) => !a.completed);
  const shown = open.slice(0, VISIBLE_ACTIONS);
  const name = data?.name ? data.name.charAt(0).toLocaleUpperCase(i18n.language) + data.name.slice(1) : "";
  const latest = data?.latest;
  const appointment = data?.appointment;

  return (
    <View style={[styles.flex, { backgroundColor: theme.backgroundRoot, paddingTop: insets.top }]}>
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[styles.content, { paddingTop: Spacing.lg, paddingBottom: tabBarHeight + Spacing.xl }]}
      testID="screen-therapy-home"
    >
      <View style={styles.header}>
        <Image source={require("../../assets/images/splash-icon.png")} style={styles.logo} accessibilityLabel={t("auth.appName")} />
        <View style={styles.flex}>
          <Text accessibilityRole="header" style={[styles.greeting, { color: theme.text }]}>
            {name ? `${greeting}, ${name}` : greeting}
          </Text>
          <Text style={muted}>{t("therapy.tagline")}</Text>
        </View>
      </View>

      <Pressable
        accessibilityRole="button"
        onPress={() => setMenu(true)}
        testID="home-add-session"
        style={({ pressed }) => [styles.primary, { backgroundColor: theme.orbPrimary, opacity: pressed ? 0.85 : 1 }]}
      >
        <Feather name="mic" size={26} color={theme.buttonText} />
        <View style={styles.flex}>
          <Text style={[styles.primaryTitle, { color: theme.buttonText }]}>{t("therapy.addTitle")}</Text>
          <Text style={[styles.muted, { color: theme.buttonText }]}>{t("therapy.addSubtitle")}</Text>
        </View>
        <Feather name="arrow-right" size={22} color={theme.buttonText} />
      </Pressable>

      {isLoading ? <ActivityIndicator color={theme.orbPrimary} /> : null}
      {isError ? (
        <View>
          <Text style={[muted, styles.center]}>{t("therapy.loadError")}</Text>
          <Button secondary label={t("common.tryAgain")} onPress={() => { void refetch(); }} />
        </View>
      ) : null}

      {data ? (
        <>
          <View style={[card, styles.row]}>
            <Feather name="calendar" size={22} color={theme.orbPrimary} />
            <View style={styles.flex}>
              <Text style={muted}>{t("therapy.upcoming")}</Text>
              <Text style={heading}>
                {appointment?.scheduledAt
                  ? new Date(appointment.scheduledAt).toLocaleString(i18n.language, {
                      weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
                    })
                  : t("therapy.noAppointment")}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => navigation.navigate("TherapyPrepare")}
              hitSlop={8}
              style={[styles.pill, { borderColor: theme.orbPrimary }]}
              testID="home-prepare"
            >
              <Text style={[styles.pillText, { color: theme.link }]}>
                {t(appointment ? "therapy.prepare" : "therapy.schedule")}
              </Text>
            </Pressable>
          </View>

          {latest ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => navigation.navigate("TherapySession", { id: latest.id })}
              style={[card, styles.row]}
              testID="home-latest"
            >
              <View style={styles.flex}>
                <Text style={muted}>{`${t("therapy.latest")} · ${day(latest.sessionDate)}`}</Text>
                <Text style={heading}>{latest.title || t("therapy.untitled")}</Text>
                <Text style={muted}>
                  {latest.status === "ready"
                    ? `${t("therapy.takeawayCount", { count: latest.takeaways })} · ${t("therapy.actionCount", { count: latest.actions })}`
                    : t("therapy.notCreated")}
                </Text>
              </View>
              <Feather name="chevron-right" size={22} color={theme.textMuted} />
            </Pressable>
          ) : (
            <View style={card}>
              <Text style={muted}>{t("therapy.latest")}</Text>
              <Text style={muted}>{t("therapy.empty")}</Text>
            </View>
          )}

          <View style={card}>
            <View style={styles.between}>
              <Text style={heading}>{t("therapy.actions")}</Text>
              {actions.length ? <Text style={muted}>{t("therapy.doneCount", { done, total: actions.length })}</Text> : null}
            </View>
            {actions.length ? (
              <View
                accessibilityRole="progressbar"
                accessibilityValue={{ min: 0, max: actions.length, now: done }}
                style={[styles.track, { backgroundColor: peach }]}
              >
                <View style={[styles.fill, { backgroundColor: theme.orbPrimary, width: `${(done / actions.length) * 100}%` }]} />
              </View>
            ) : <Text style={muted}>{t("therapy.noActions")}</Text>}
            {shown.map((action) => (
              <View key={action.id} style={styles.action}>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: false, busy: saving === action.id }}
                  accessibilityLabel={action.text}
                  disabled={saving !== null}
                  hitSlop={10}
                  onPress={() => { void toggle(action.id, true); }}
                  testID={`home-action-${action.id}`}
                >
                  <Feather name="square" size={22} color={theme.orbPrimary} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  style={styles.flex}
                  onPress={() => navigation.navigate("TherapyActions", { focus: action.id })}
                >
                  <Text numberOfLines={2} style={[styles.actionText, { color: theme.text }]}>{action.text}</Text>
                </Pressable>
              </View>
            ))}
            {actions.length && !open.length ? <Text style={muted}>{t("therapy.noOpenActions")}</Text> : null}
            {actions.length > shown.length ? (
              <Pressable accessibilityRole="button" onPress={() => navigation.navigate("TherapyActions")} style={styles.viewAll} testID="home-view-all">
                <Text style={[styles.pillText, { color: theme.link }]}>{t("therapy.viewAll")}</Text>
              </Pressable>
            ) : null}
            {failed ? <Text accessibilityRole="alert" style={[styles.muted, { color: theme.link }]}>{t("therapy.saveError")}</Text> : null}
          </View>
        </>
      ) : null}

      <Pressable
        accessibilityRole="button"
        onPress={() => navigation.navigate("Main", { screen: "JournalTab" })}
        style={[styles.card, styles.row, { backgroundColor: peach, borderColor: peach }]}
        testID="home-journal"
      >
        <Feather name="book-open" size={22} color={theme.orbPrimary} />
        <View style={styles.flex}>
          <Text style={heading}>{t("therapy.journalTab")}</Text>
          <Text style={muted}>{t("therapy.journalSubtitle")}</Text>
        </View>
        <Feather name="chevron-right" size={22} color={theme.textMuted} />
      </Pressable>

      <Modal visible={menu} transparent animationType="fade" onRequestClose={() => setMenu(false)}>
        <Pressable style={styles.backdrop} onPress={() => setMenu(false)} accessibilityLabel={t("common.cancel")}>
          <Pressable
            accessible={false}
            style={[styles.sheet, { backgroundColor: theme.backgroundRoot, paddingBottom: insets.bottom + Spacing.lg }]}
          >
            {options.map((option) => (
              <Pressable
                key={option.icon}
                accessibilityRole="button"
                onPress={() => add(option.go)}
                style={[styles.option, { borderColor: border }]}
                testID={`home-menu-${option.icon}`}
              >
                <Feather name={option.icon} size={22} color={theme.orbPrimary} />
                <Text style={heading}>{option.label}</Text>
              </Pressable>
            ))}
            <Button secondary label={t("common.cancel")} onPress={() => setMenu(false)} />
          </Pressable>
        </Pressable>
      </Modal>
    </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: Spacing.xl, gap: Spacing.lg, width: "100%", maxWidth: 560, alignSelf: "center" },
  flex: { flex: 1 },
  center: { textAlign: "center", marginBottom: Spacing.md },
  header: { flexDirection: "row", alignItems: "center", gap: Spacing.md, marginBottom: Spacing.sm },
  logo: { width: 52, height: 52 },
  greeting: { fontSize: 21, lineHeight: 28, fontFamily: FontFamily.medium },
  primary: { flexDirection: "row", alignItems: "center", gap: Spacing.lg, padding: Spacing.xl, borderRadius: BorderRadius.lg },
  primaryTitle: { fontSize: 19, fontFamily: FontFamily.bold },
  card: { borderWidth: 1, borderRadius: BorderRadius.lg, padding: Spacing.lg, gap: Spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: Spacing.md },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  heading: { fontSize: 16, lineHeight: 22, fontFamily: FontFamily.medium },
  muted: { fontSize: 13, lineHeight: 19, fontFamily: FontFamily.regular },
  pill: { borderWidth: 1, borderRadius: BorderRadius.full, paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm },
  pillText: { fontSize: 14, fontFamily: FontFamily.medium },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3 },
  action: { flexDirection: "row", alignItems: "center", gap: Spacing.md, minHeight: 44 },
  viewAll: { paddingVertical: Spacing.sm },
  actionText: { fontSize: 15, lineHeight: 21, fontFamily: FontFamily.regular },
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: { padding: Spacing.xl, borderTopLeftRadius: BorderRadius.xl, borderTopRightRadius: BorderRadius.xl, gap: Spacing.sm },
  option: { flexDirection: "row", alignItems: "center", gap: Spacing.lg, borderWidth: 1, borderRadius: BorderRadius.md, padding: Spacing.lg },
});
