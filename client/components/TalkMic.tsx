import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useFocusEffect } from "@react-navigation/native";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { BorderRadius, FontFamily, Spacing } from "@/constants/theme";
import { CrisisBanner } from "@/components/CrisisBanner";
import { useLiveVoice } from "@/hooks/useLiveVoice";
import { useLiveVoiceAccess } from "@/hooks/useLiveVoiceAccess";
import { containsCrisisLanguage } from "@/lib/rating";

// The microphone that floats over a session: tap to talk about it, tap to end.
export function TalkMic({ sessionId }: { sessionId: number }) {
  const { theme } = useTheme();
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const voice = useLiveVoice(undefined, sessionId);
  const access = useLiveVoiceAccess();
  const [showLimit, setShowLimit] = useState(false);
  const [showCrisis, setShowCrisis] = useState(true);
  const active = voice.state !== "idle" && voice.state !== "stopping";
  const activeRef = useRef(active);
  activeRef.current = active;
  const { stop } = voice;

  useEffect(() => {
    if (!active) return;
    void activateKeepAwakeAsync("talk").catch(() => {});
    return () => { void deactivateKeepAwake("talk").catch(() => {}); };
  }, [active]);
  // Never keep listening once the person has left this page.
  useFocusEffect(useCallback(() => () => { if (activeRef.current) void stop(); }, [stop]));

  const press = () => {
    if (active) return void stop();
    if (access.error) return void access.refetch();
    if (!access.data?.allowed) return setShowLimit(true);
    setShowLimit(false);
    setShowCrisis(true);
    void voice.start();
  };

  const labels = {
    idle: "", connecting: t("therapy.talkConnecting"),
    listening: t("therapy.talkListening"), thinking: t("therapy.talkThinking"),
    speaking: t("therapy.talkSpeaking"), stopping: t("therapy.talkEnding"),
  };
  const time = `${Math.floor(voice.secondsLeft / 60)}:${String(voice.secondsLeft % 60).padStart(2, "0")}`;
  const limit = showLimit && access.data && !access.data.allowed
    ? t("therapy.talkUsed", {
        time: access.data.resetsAt ? new Date(access.data.resetsAt).toLocaleString(i18n.language) : "",
      })
    : "";
  const error = voice.error || (access.error ? t("therapy.loadError") : "") || limit;
  const lastTurn = voice.turns[voice.turns.length - 1];
  const muted = [styles.muted, { color: theme.textMuted }];
  const crisis = showCrisis && voice.turns.some((turn) => turn.role === "user" && containsCrisisLanguage(turn.text));

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: insets.bottom + Spacing.lg }]}>
      {crisis ? <CrisisBanner onDismiss={() => setShowCrisis(false)} /> : null}
      {voice.state !== "idle" || error ? (
        <View style={[styles.panel, { backgroundColor: theme.backgroundDefault, borderColor: theme.backgroundTertiary }]}>
          {voice.state !== "idle" ? (
            <Text accessibilityLiveRegion="polite" style={[styles.status, { color: theme.text }]}>
              {labels[voice.state]}
              {active && voice.state !== "connecting" ? ` · ${time}` : ""}
            </Text>
          ) : null}
          {active && lastTurn ? <Text numberOfLines={4} style={[styles.body, { color: theme.text }]}>{lastTurn.text}</Text> : null}
          {active ? <Text style={muted}>{t("therapy.talkNotice")}</Text> : null}
          {error ? <Text accessibilityRole="alert" style={[styles.body, { color: theme.link }]}>{error}</Text> : null}
          {voice.error.includes("permission") && Platform.OS !== "web" ? (
            <Pressable accessibilityRole="button" onPress={() => { void Linking.openSettings(); }}>
              <Text style={[styles.status, { color: theme.link }]}>{t("therapy.openSettings")}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t(active ? "therapy.endTalk" : "therapy.talk")}
        onPress={press}
        disabled={voice.state === "stopping" || access.isLoading}
        testID="session-talk"
        style={({ pressed }) => [styles.mic, { backgroundColor: theme.orbPrimary, opacity: pressed ? 0.85 : 1 }]}
      >
        {voice.state === "connecting" || voice.state === "stopping"
          ? <ActivityIndicator color={theme.buttonText} />
          : <Feather name={active ? "square" : "mic"} size={28} color={theme.buttonText} />}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: Spacing.lg, right: Spacing.lg, alignItems: "flex-end", gap: Spacing.md },
  panel: { alignSelf: "stretch", borderWidth: 1, borderRadius: BorderRadius.md, padding: Spacing.lg, gap: Spacing.sm },
  status: { fontSize: 14, fontFamily: FontFamily.medium },
  body: { fontSize: 15, lineHeight: 22, fontFamily: FontFamily.regular },
  muted: { fontSize: 11, lineHeight: 16, fontFamily: FontFamily.regular },
  mic: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center" },
});
