import React, { useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { BorderRadius, FontFamily, Spacing } from "@/constants/theme";
import { Button, Field } from "@/components/TherapyUI";
import { therapyRequest, useActions, useChange, useSession } from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { findEvidenceLine, TIMESTAMP } from "@shared/therapy";

type Props = NativeStackScreenProps<RootStackParamList, "TherapyTranscript">;

const SPEAKER = /^(?:\[\d{1,3}:\d{2}\] )?(Speaker [^:\n]{1,30}):/gm;
const LABEL = /^([^:\n]{1,40}):\s*/;

export default function TherapyTranscriptScreen({ route }: Props) {
  const { id, quote } = route.params;
  const { theme, isDark } = useTheme();
  const { t } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const { data: session, isLoading, refetch } = useSession(id);
  const actions = useActions().data ?? [];
  const { busy, error, run } = useChange();
  const [find, setFind] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  const scroll = useRef<ScrollView>(null);
  const listTop = useRef(0);
  const scrolled = useRef(false);
  const muted = [styles.muted, { color: theme.textMuted }];

  const lines = session ? session.sourceText.split("\n").filter((l) => l.trim()) : [];
  const target = quote ? findEvidenceLine(lines, quote) : -1;
  const speakers = session
    ? [...new Set(Array.from(session.sourceText.matchAll(SPEAKER), (m) => m[1]))]
    : [];
  // Which insights each line supports, so the reader can go from text to report.
  const support = new Map<number, string[]>();
  const evidence = [
    ...actions.filter((a) => a.sessionId === id).map((a) => ({ quote: a.quote, label: `${t("therapy.actionLabel")}: ${a.text}` })),
    ...(session?.report?.recommendations ?? []).map((r) => ({ quote: r.quote, label: `${t("therapy.recommendationLabel")}: ${r.text}` })),
  ];
  for (const item of evidence) {
    const line = findEvidenceLine(lines, item.quote);
    if (line >= 0) support.set(line, [...(support.get(line) ?? []), item.label]);
  }
  const needle = find.trim().toLowerCase();

  const saveNames = () => run(async () => {
    const text = session!.sourceText.replace(SPEAKER, (line, label) => {
      const name = names[label]?.trim().replace(/[:\[\]\n]/g, "");
      return name ? line.replace(`${label}:`, `${name}:`) : line;
    });
    await therapyRequest("PATCH", `/sessions/${id}`, { sourceText: text });
    setNames({});
  });

  return (
    <ScrollView
      ref={scroll}
      style={{ flex: 1, backgroundColor: theme.backgroundRoot }}
      contentContainerStyle={{ paddingTop: headerHeight + Spacing.lg, paddingBottom: insets.bottom + Spacing["3xl"], paddingHorizontal: Spacing.xl }}
      keyboardShouldPersistTaps="handled"
      testID="screen-therapy-transcript"
    >
      {!session ? (
        isLoading ? <ActivityIndicator color={theme.orbPrimary} /> : (
          <View>
            <Text style={muted}>{t("therapy.loadError")}</Text>
            <Button secondary label={t("common.tryAgain")} onPress={() => { void refetch(); }} />
          </View>
        )
      ) : (
        <>
          <Field label={t("therapy.findInText")} value={find} onChangeText={setFind} testID="transcript-search" />
          {quote && target < 0 ? <Text style={muted}>{t("therapy.quoteMissing")}</Text> : null}
          {speakers.length ? (
            <View>
              {speakers.map((label) => (
                <Field
                  key={label} label={label} placeholder={t("therapy.speakerName")} value={names[label] ?? ""}
                  onChangeText={(v) => setNames({ ...names, [label]: v })} maxLength={30}
                />
              ))}
              <Button secondary label={t("therapy.saveNames")} busy={busy} disabled={!Object.values(names).some((v) => v.trim())} onPress={() => { void saveNames(); }} />
            </View>
          ) : null}
          {error ? <Text accessibilityRole="alert" style={[styles.muted, { color: theme.link }]}>{error}</Text> : null}
          <View onLayout={(e) => { listTop.current = e.nativeEvent.layout.y; }}>
            {lines.map((line, i) => {
              if (needle && !line.toLowerCase().includes(needle)) return null;
              const time = line.match(TIMESTAMP)?.[1];
              let body = line.replace(TIMESTAMP, "");
              // A label is shown only where the line clearly starts with a speaker.
              const label = session.inputType !== "notes" ? body.match(LABEL)?.[1] : undefined;
              if (label) body = body.replace(LABEL, "");
              return (
                <View
                  key={i}
                  style={[styles.line, i === target ? { backgroundColor: isDark ? "#3a2b2c" : "#F8E2D0" } : null]}
                  onLayout={i === target ? (e) => {
                    if (scrolled.current) return;
                    scrolled.current = true;
                    const y = listTop.current + e.nativeEvent.layout.y - headerHeight - Spacing.lg;
                    // Wait for the list itself to be measured.
                    setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, listTop.current > 0 ? y : 0), animated: true }), 100);
                  } : undefined}
                >
                  {label || time ? (
                    <Text style={[styles.who, { color: theme.link }]}>{[time, label].filter(Boolean).join("  ")}</Text>
                  ) : null}
                  <Text selectable style={[styles.body, { color: theme.text }]}>{body}</Text>
                  {support.get(i)?.map((item) => <Text key={item} style={muted}>↳ {item}</Text>)}
                </View>
              );
            })}
          </View>
          {needle && !lines.some((l) => l.toLowerCase().includes(needle)) ? <Text style={muted}>{t("therapy.noMatches")}</Text> : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  muted: { fontSize: 13, lineHeight: 19, fontFamily: FontFamily.regular },
  line: { padding: Spacing.sm, borderRadius: BorderRadius.xs, marginBottom: Spacing.sm },
  who: { fontSize: 12, fontFamily: FontFamily.medium, marginBottom: 2 },
  body: { fontSize: 16, lineHeight: 24, fontFamily: FontFamily.regular },
});
