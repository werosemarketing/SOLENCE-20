import React, { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { BorderRadius, FontFamily, Spacing } from "@/constants/theme";
import { CrisisBanner } from "@/components/CrisisBanner";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { Button, Field } from "@/components/TherapyUI";
import { containsCrisisLanguage } from "@/lib/rating";
import { therapyRequest } from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import type { AskAnswer } from "@shared/therapy";

type Props = NativeStackScreenProps<RootStackParamList, "TherapyAsk">;
type Exchange = { question: string } & AskAnswer;

// Typed questions about a session. Nothing here is saved.
export default function TherapyAskScreen({ route, navigation }: Props) {
  const { id } = route.params;
  const { theme } = useTheme();
  const { t, i18n } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showCrisis, setShowCrisis] = useState(true);
  const sending = useRef(false);

  const ask = async () => {
    const asked = question.trim();
    if (!asked || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    if (containsCrisisLanguage(asked)) setShowCrisis(true);
    try {
      const history = exchanges.slice(-6).flatMap((e) => [
        { role: "user", content: e.question },
        { role: "assistant", content: e.answer.slice(0, 6000) },
      ]);
      const reply = await therapyRequest<AskAnswer>("POST", `/sessions/${id}/ask`, { question: asked, history });
      setExchanges((old) => [...old, { question: asked, ...reply }]);
      setQuestion("");
    } catch {
      setError(t("therapy.askError"));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const muted = [styles.muted, { color: theme.textMuted }];
  const crisis = showCrisis &&
    (containsCrisisLanguage(question) || exchanges.some((e) => containsCrisisLanguage(e.question)));

  return (
    <KeyboardAwareScrollViewCompat
      style={{ flex: 1, backgroundColor: theme.backgroundRoot }}
      contentContainerStyle={{ paddingTop: headerHeight + Spacing.lg, paddingBottom: insets.bottom + Spacing["3xl"], paddingHorizontal: Spacing.xl }}
      testID="screen-therapy-ask"
    >
      <Text style={muted}>{t("therapy.askNotice")}</Text>
      {exchanges.map((e, i) => (
        <View key={i} style={styles.exchange}>
          <Text selectable style={[styles.question, { color: theme.link }]}>{e.question}</Text>
          <View style={[styles.answer, { backgroundColor: theme.backgroundDefault }]}>
            <Text selectable style={[styles.body, { color: theme.text }]}>{e.answer}</Text>
            {e.sources.map((source) => (
              <Pressable
                key={source.quote}
                accessibilityRole="button"
                onPress={() => navigation.navigate("TherapyTranscript", { id: source.sessionId, quote: source.quote })}
              >
                <Text style={muted}>
                  {new Date(`${source.sessionDate}T12:00:00`).toLocaleDateString(i18n.language, { dateStyle: "medium" })}: “{source.quote}”
                </Text>
                <Text style={[styles.link, { color: theme.link }]}>{t("therapy.showInText")}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ))}
      {crisis ? <CrisisBanner onDismiss={() => setShowCrisis(false)} /> : null}
      <Field label={t("therapy.askTitle")} placeholder={t("therapy.askExample")} value={question} onChangeText={setQuestion} multiline maxLength={2000} testID="ask-input" />
      {error ? <Text accessibilityRole="alert" style={[styles.muted, { color: theme.link }]}>{error}</Text> : null}
      <Button label={t("therapy.askSend")} onPress={ask} busy={busy} disabled={!question.trim()} testID="ask-send" />
    </KeyboardAwareScrollViewCompat>
  );
}

const styles = StyleSheet.create({
  muted: { fontSize: 13, lineHeight: 19, fontFamily: FontFamily.regular, marginBottom: Spacing.sm },
  exchange: { marginBottom: Spacing.lg, gap: Spacing.sm },
  question: { fontSize: 15, fontFamily: FontFamily.medium, textAlign: "right" },
  answer: { borderRadius: BorderRadius.md, padding: Spacing.lg, gap: Spacing.md },
  body: { fontSize: 16, lineHeight: 24, fontFamily: FontFamily.regular },
  link: { fontSize: 14, fontFamily: FontFamily.medium },
});
