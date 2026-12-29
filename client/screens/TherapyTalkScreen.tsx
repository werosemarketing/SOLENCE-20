import React, { useRef, useState } from "react";
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useKeepAwake } from "expo-keep-awake";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { CrisisBanner } from "@/components/CrisisBanner";
import { Button } from "@/components/TherapyUI";
import { useLiveVoice } from "@/hooks/useLiveVoice";
import { useLiveVoiceAccess } from "@/hooks/useLiveVoiceAccess";
import { containsCrisisLanguage } from "@/lib/rating";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

type Props = NativeStackScreenProps<RootStackParamList, "TherapyTalk">;

export default function TherapyTalkScreen({ route }: Props) {
  const { theme } = useTheme();
  const { t, i18n } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  useKeepAwake();
  const voice = useLiveVoice(undefined, route.params.id);
  const access = useLiveVoiceAccess();
  const scroll = useRef<ScrollView>(null);
  const [showCrisis, setShowCrisis] = useState(true);
  const active = voice.state !== "idle" && voice.state !== "stopping";
  const connected = active && voice.state !== "connecting";
  const seconds = active ? voice.secondsLeft : access.data?.remainingSeconds ?? 0;
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const muted = [styles.muted, { color: theme.textMuted }];
  const labels = {
    idle: t("therapy.talkReady"), connecting: t("therapy.talkConnecting"),
    listening: t(voice.muted ? "therapy.talkMuted" : "therapy.talkListening"),
    thinking: t("therapy.talkThinking"), speaking: t("therapy.talkSpeaking"),
    stopping: t("therapy.talkEnding"),
  };

  return (
    <View
      style={[styles.container, {
        backgroundColor: theme.backgroundRoot,
        paddingTop: headerHeight + Spacing.lg,
        paddingBottom: insets.bottom + Spacing.lg,
      }]}
      testID="screen-therapy-talk"
    >
      <View style={[styles.orb, { backgroundColor: theme.orbPrimary }]}>
        <Feather name={voice.muted ? "mic-off" : voice.state === "speaking" ? "volume-2" : "mic"} size={40} color={theme.buttonText} />
      </View>
      <Text accessibilityLiveRegion="polite" style={[styles.status, { color: theme.text }]}>{labels[voice.state]}</Text>
      {connected ? <Text style={muted}>{t("therapy.talkTimeLeft", { time })}</Text> : null}
      {!active && access.data && !access.data.isPremium ? (
        <Text style={muted}>
          {access.data.allowed
            ? t("therapy.talkFree", { time })
            : t("therapy.talkUsed", {
                time: access.data.resetsAt ? new Date(access.data.resetsAt).toLocaleString(i18n.language) : "",
              })}
        </Text>
      ) : null}
      {connected ? <Button secondary label={t(voice.muted ? "therapy.unmute" : "therapy.mute")} onPress={voice.toggleMute} /> : null}
      {active ? (
        <Button label={t("therapy.endTalk")} onPress={() => { void voice.stop(); }} testID="talk-end" />
      ) : (
        <Button
          label={t("therapy.startTalk")}
          busy={voice.state === "stopping" || access.isLoading}
          disabled={access.data?.allowed !== true}
          onPress={() => { setShowCrisis(true); void voice.start(); }}
          testID="talk-start"
        />
      )}
      {access.error ? <Button secondary label={t("common.tryAgain")} onPress={() => { void access.refetch(); }} /> : null}
      {voice.error ? (
        <View accessibilityRole="alert">
          <Text selectable style={[styles.muted, { color: theme.link }]}>{voice.error}</Text>
          {voice.error.includes("permission") && Platform.OS !== "web" ? (
            <Button secondary label={t("therapy.openSettings")} onPress={() => { void Linking.openSettings(); }} />
          ) : null}
        </View>
      ) : null}
      {showCrisis && voice.turns.some((turn) => turn.role === "user" && containsCrisisLanguage(turn.text))
        ? <CrisisBanner onDismiss={() => setShowCrisis(false)} /> : null}
      <ScrollView ref={scroll} style={styles.transcript} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}>
        {voice.turns.map((turn) => (
          <View key={turn.id} style={styles.turn}>
            <Text style={[styles.who, { color: theme.textMuted }]}>{turn.role === "user" ? t("therapy.you") : t("auth.appName")}</Text>
            <Text selectable style={[styles.body, { color: theme.text }]}>{turn.text}</Text>
          </View>
        ))}
      </ScrollView>
      <Text style={[styles.notice, { color: theme.textMuted }]}>{t("therapy.talkNotice")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: Spacing.xl },
  orb: { width: 100, height: 100, borderRadius: 50, alignItems: "center", justifyContent: "center", alignSelf: "center", marginBottom: Spacing.lg },
  status: { fontSize: 17, textAlign: "center", fontFamily: FontFamily.medium, marginBottom: Spacing.sm },
  muted: { fontSize: 13, lineHeight: 19, textAlign: "center", fontFamily: FontFamily.regular, marginBottom: Spacing.md },
  transcript: { flex: 1 },
  turn: { marginBottom: Spacing.lg, gap: Spacing.xs },
  who: { fontSize: 12, fontFamily: FontFamily.medium },
  body: { fontSize: 16, lineHeight: 24, fontFamily: FontFamily.regular },
  notice: { fontSize: 11, lineHeight: 16, textAlign: "center", paddingTop: Spacing.md, fontFamily: FontFamily.regular },
});
