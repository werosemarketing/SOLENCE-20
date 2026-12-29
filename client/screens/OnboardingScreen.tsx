import React, { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";
import * as Haptics from "expo-haptics";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { AI_CHAT_ENABLED } from "@/constants/features";
import { Spacing, BorderRadius, FontFamily } from "@/constants/theme";
import { getApiUrl } from "@/lib/query-client";
import { INTENTS, TONES } from "@/lib/preferences";
import type { Intent, Tone } from "@shared/schema";

const STORAGE_KEY_ONBOARDING = "solence_onboarding_complete";

type Props = {
  authToken: string | null;
  onComplete: () => void;
};

type Step = "welcome" | "name" | "intents" | "tone";

// Intents and tone only personalize the AI conversation.
const STEP_ORDER: Step[] = AI_CHAT_ENABLED
  ? ["welcome", "name", "intents", "tone"]
  : ["welcome", "name"];

export default function OnboardingScreen({ authToken, onComplete }: Props) {
  const insets = useSafeAreaInsets();
  const { theme, isDark } = useTheme();
  const { t } = useTranslation();

  const [step, setStep] = useState<Step>("welcome");
  const [name, setName] = useState("");
  // Preselect a couple of broadly-useful intents so first-time users see the
  // multi-select pattern immediately and can tap to deselect what doesn't fit.
  // They can still skip and end up with no intents saved.
  const [intents, setIntents] = useState<Intent[]>([
    "process_emotions",
    "daily_reflection",
  ].filter(() => AI_CHAT_ENABLED) as Intent[]);
  const [tone, setTone] = useState<Tone | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const stepIndex = STEP_ORDER.indexOf(step);
  const isLastStep = stepIndex === STEP_ORDER.length - 1;

  const goToStep = (next: Step) => {
    Haptics.selectionAsync().catch(() => {});
    setSubmitError(null);
    setStep(next);
  };

  const advance = () => {
    const idx = STEP_ORDER.indexOf(step);
    if (idx < STEP_ORDER.length - 1) {
      goToStep(STEP_ORDER[idx + 1]);
    }
  };

  const completeOnboarding = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setSubmitting(true);
    setSubmitError(null);
    try {
      const trimmedName = name.trim();
      const payload: Record<string, unknown> = {
        markOnboardingComplete: true,
      };
      if (trimmedName.length > 0) payload.displayName = trimmedName;
      if (intents.length > 0) payload.intents = intents;
      if (tone) payload.tone = tone;

      // Fail closed: without an auth token we cannot persist the
      // onboardingCompletedAt timestamp on the server, and silently flipping
      // only the local AsyncStorage flag would let the client desync from the
      // backend (next /api/auth/me round-trip would route the user back into
      // onboarding anyway).
      if (!authToken) {
        throw new Error(t("onboarding.errors.notSignedIn"));
      }
      const apiUrl = getApiUrl();
      const response = await fetch(`${apiUrl}/api/preferences`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        let message = t("onboarding.errors.savePreferencesStatus", {
          status: response.status,
        });
        try {
          const data = await response.json();
          if (data && typeof data.error === "string") message = data.error;
        } catch {
          // ignore JSON parse errors
        }
        throw new Error(message);
      }
      await AsyncStorage.setItem(STORAGE_KEY_ONBOARDING, "true");
      onComplete();
    } catch (e) {
      const message =
        e instanceof Error
          ? e.message
          : t("onboarding.errors.savePreferencesGeneric");
      setSubmitError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrimaryPress = () => {
    if (submitting) return;
    if (isLastStep) {
      completeOnboarding();
    } else {
      advance();
    }
  };

  const handleSkip = () => {
    if (submitting) return;
    if (isLastStep) {
      completeOnboarding();
    } else {
      advance();
    }
  };

  const toggleIntent = (intent: Intent) => {
    Haptics.selectionAsync().catch(() => {});
    setIntents((prev) =>
      prev.includes(intent)
        ? prev.filter((i) => i !== intent)
        : [...prev, intent],
    );
  };

  const selectTone = (next: Tone) => {
    Haptics.selectionAsync().catch(() => {});
    setTone((prev) => (prev === next ? null : next));
  };

  const gradientColors = isDark
    ? (["#0f0c14", "#1a1625", "#1f1a2e", "#1a1625", "#0f0c14"] as const)
    : (["#F5EBDD", "#FAF1E7", "#FDF6F0", "#FAF1E7", "#F5EBDD"] as const);

  const chipBackground = isDark
    ? "rgba(255,255,255,0.06)"
    : "rgba(0,0,0,0.04)";
  const chipBorder = isDark
    ? "rgba(255,255,255,0.08)"
    : "rgba(0,0,0,0.06)";
  const chipSelectedBackground = isDark
    ? "rgba(255,255,255,0.12)"
    : "rgba(0,0,0,0.08)";

  const renderProgressDots = () => (
    <View style={styles.progressRow} testID="onboarding-progress">
      {STEP_ORDER.slice(1).map((s, idx) => {
        const reached = stepIndex >= idx + 1;
        return (
          <View
            key={s}
            style={[
              styles.progressDot,
              {
                backgroundColor: reached
                  ? theme.orbPrimary
                  : isDark
                    ? "rgba(255,255,255,0.15)"
                    : "rgba(0,0,0,0.1)",
              },
            ]}
          />
        );
      })}
    </View>
  );

  const primaryButtonLabel = isLastStep
    ? t("onboarding.finish")
    : t("onboarding.next");

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={gradientColors}
        style={StyleSheet.absoluteFill}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
      />

      <KeyboardAvoidingView
        style={styles.keyboardAvoid}
        behavior="padding"
        keyboardVerticalOffset={0}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingTop: insets.top + Spacing["3xl"],
              paddingBottom: insets.bottom + Spacing["2xl"],
            },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {step === "welcome" ? (
            <Animated.View entering={FadeInDown.duration(800).delay(150)}>
              <Text style={[styles.title, { color: theme.text }]}>
                {t("onboarding.welcome.title")}
              </Text>
              <Animated.View
                entering={FadeIn.duration(600).delay(400)}
                style={styles.bodyContainer}
              >
                {AI_CHAT_ENABLED ? <>
                  <Text style={[styles.bodyText, { color: theme.textMuted }]}>
                    {t("onboarding.welcome.body1")}
                  </Text>
                  <Text style={[styles.bodyText, { color: theme.textMuted }]}>
                    {t("onboarding.welcome.body2")}
                  </Text>
                  <Text style={[styles.bodyText, { color: theme.textMuted }]}>
                    {t("onboarding.welcome.body3")}
                  </Text>
                  <Text style={[styles.closingText, { color: theme.text }]}>
                    {t("onboarding.welcome.closing")}
                  </Text>
                  <Text style={[styles.tagline, { color: theme.orbPrimary }]}>
                    {t("onboarding.welcome.tagline")}
                  </Text>
                </> : (
                  <Text style={[styles.bodyText, { color: theme.textMuted }]}>
                    {t("therapyHome.welcome")}
                  </Text>
                )}
              </Animated.View>
            </Animated.View>
          ) : null}

          {step === "name" ? (
            <Animated.View
              entering={FadeIn.duration(500)}
              style={styles.stepContent}
            >
              <Text style={[styles.stepTitle, { color: theme.text }]}>
                {t("onboarding.name.title")}
              </Text>
              <Text style={[styles.stepSubtitle, { color: theme.textMuted }]}>
                {t(AI_CHAT_ENABLED ? "onboarding.name.subtitle" : "therapyHome.nameSubtitle")}
              </Text>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder={t("onboarding.name.placeholder")}
                placeholderTextColor={
                  isDark ? "rgba(255,255,255,0.3)" : "rgba(0,0,0,0.3)"
                }
                maxLength={40}
                autoCapitalize="words"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={handlePrimaryPress}
                style={[
                  styles.nameInput,
                  {
                    color: theme.text,
                    backgroundColor: chipBackground,
                    borderColor: chipBorder,
                  },
                ]}
                testID="onboarding-name-input"
              />
            </Animated.View>
          ) : null}

          {step === "intents" ? (
            <Animated.View
              entering={FadeIn.duration(500)}
              style={styles.stepContent}
            >
              <Text style={[styles.stepTitle, { color: theme.text }]}>
                {t("onboarding.intents.title")}
              </Text>
              <Text style={[styles.stepSubtitle, { color: theme.textMuted }]}>
                {t("onboarding.intents.subtitle")}
              </Text>
              <View style={styles.chipsWrap}>
                {INTENTS.map((intent) => {
                  const selected = intents.includes(intent);
                  const label = t(`intents.${intent}`);
                  return (
                    <Pressable
                      key={intent}
                      onPress={() => toggleIntent(intent)}
                      style={({ pressed }) => [
                        styles.chip,
                        {
                          backgroundColor: selected
                            ? chipSelectedBackground
                            : chipBackground,
                          borderColor: selected
                            ? theme.orbPrimary
                            : chipBorder,
                          opacity: pressed ? 0.8 : 1,
                        },
                      ]}
                      testID={`onboarding-intent-${intent}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={
                        selected
                          ? t("onboarding.intents.selectedA11y", { label })
                          : label
                      }
                    >
                      <Text
                        style={[
                          styles.chipText,
                          {
                            color: selected ? theme.text : theme.textMuted,
                            fontFamily: selected
                              ? FontFamily.medium
                              : FontFamily.regular,
                          },
                        ]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </Animated.View>
          ) : null}

          {step === "tone" ? (
            <Animated.View
              entering={FadeIn.duration(500)}
              style={styles.stepContent}
            >
              <Text style={[styles.stepTitle, { color: theme.text }]}>
                {t("onboarding.tone.title")}
              </Text>
              <Text style={[styles.stepSubtitle, { color: theme.textMuted }]}>
                {t("onboarding.tone.subtitle")}
              </Text>
              <View style={styles.toneStack}>
                {TONES.map((toneOption) => {
                  const selected = tone === toneOption;
                  return (
                    <Pressable
                      key={toneOption}
                      onPress={() => selectTone(toneOption)}
                      style={({ pressed }) => [
                        styles.toneCard,
                        {
                          backgroundColor: selected
                            ? chipSelectedBackground
                            : chipBackground,
                          borderColor: selected
                            ? theme.orbPrimary
                            : chipBorder,
                          opacity: pressed ? 0.85 : 1,
                        },
                      ]}
                      testID={`onboarding-tone-${toneOption}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <Text
                        style={[
                          styles.toneTitle,
                          { color: selected ? theme.text : theme.text },
                        ]}
                      >
                        {t(`tones.${toneOption}.label`)}
                      </Text>
                      <Text
                        style={[
                          styles.toneDescription,
                          { color: theme.textMuted },
                        ]}
                      >
                        {t(`tones.${toneOption}.description`)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </Animated.View>
          ) : null}

          {step !== "welcome" ? renderProgressDots() : null}

          {submitError ? (
            <Text
              style={[styles.errorText, { color: theme.orbPrimary }]}
              testID="onboarding-error"
            >
              {submitError}
            </Text>
          ) : null}
        </ScrollView>

        <View
          style={[
            styles.footer,
            { paddingBottom: insets.bottom + Spacing.xl },
          ]}
        >
          <Pressable
            onPress={handlePrimaryPress}
            disabled={submitting}
            style={({ pressed }) => [
              styles.primaryButton,
              {
                backgroundColor: theme.orbPrimary,
                opacity: submitting ? 0.7 : pressed ? 0.9 : 1,
              },
            ]}
            testID="onboarding-primary-button"
          >
            {submitting ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryButtonText}>{primaryButtonLabel}</Text>
            )}
          </Pressable>

          {step !== "welcome" ? (
            <Pressable
              onPress={handleSkip}
              disabled={submitting}
              style={({ pressed }) => [
                styles.skipButton,
                { opacity: submitting ? 0.4 : pressed ? 0.5 : 1 },
              ]}
              testID="onboarding-skip-button"
            >
              <Text style={[styles.skipText, { color: theme.textMuted }]}>
                {t("onboarding.skipForNow")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  keyboardAvoid: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing["2xl"],
    flexGrow: 1,
  },
  title: {
    fontSize: 28,
    fontWeight: "200",
    fontFamily: FontFamily.light,
    letterSpacing: 4,
    textTransform: "uppercase",
    textAlign: "center",
    marginBottom: Spacing["3xl"],
  },
  bodyContainer: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.xl,
  },
  bodyText: {
    fontSize: 16,
    lineHeight: 26,
    fontWeight: "300",
    fontFamily: FontFamily.light,
    letterSpacing: 0.3,
    textAlign: "center",
  },
  closingText: {
    fontSize: 16,
    lineHeight: 26,
    fontWeight: "400",
    fontFamily: FontFamily.regular,
    letterSpacing: 0.3,
    textAlign: "center",
  },
  tagline: {
    fontSize: 18,
    fontWeight: "500",
    fontFamily: FontFamily.medium,
    letterSpacing: 1,
    textAlign: "center",
  },
  stepContent: {
    gap: Spacing.lg,
    paddingTop: Spacing.lg,
  },
  stepTitle: {
    fontSize: 26,
    fontWeight: "300",
    fontFamily: FontFamily.light,
    letterSpacing: 0.5,
    textAlign: "center",
    marginBottom: Spacing.sm,
  },
  stepSubtitle: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: "300",
    fontFamily: FontFamily.light,
    textAlign: "center",
    paddingHorizontal: Spacing.md,
    marginBottom: Spacing.lg,
  },
  nameInput: {
    fontSize: 18,
    fontFamily: FontFamily.regular,
    paddingVertical: Spacing.lg,
    paddingHorizontal: Spacing.xl,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    textAlign: "center",
  },
  chipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: Spacing.sm,
  },
  chip: {
    paddingVertical: Spacing.sm + 2,
    paddingHorizontal: Spacing.lg,
    borderRadius: BorderRadius.full,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 14,
    letterSpacing: 0.2,
  },
  toneStack: {
    gap: Spacing.md,
  },
  toneCard: {
    paddingVertical: Spacing.lg,
    paddingHorizontal: Spacing.xl,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    gap: Spacing.xs,
  },
  toneTitle: {
    fontSize: 17,
    fontFamily: FontFamily.medium,
    letterSpacing: 0.3,
  },
  toneDescription: {
    fontSize: 14,
    lineHeight: 20,
    fontFamily: FontFamily.light,
  },
  progressRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: Spacing.sm,
    marginTop: Spacing.xl,
  },
  progressDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  errorText: {
    textAlign: "center",
    marginTop: Spacing.lg,
    fontSize: 14,
    fontFamily: FontFamily.regular,
  },
  footer: {
    paddingHorizontal: Spacing["2xl"],
    paddingTop: Spacing.md,
    alignItems: "center",
    gap: Spacing.md,
  },
  primaryButton: {
    paddingVertical: Spacing.lg,
    paddingHorizontal: Spacing["4xl"],
    borderRadius: BorderRadius.full,
    width: "100%",
    maxWidth: 360,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 56,
  },
  primaryButtonText: {
    color: "#fff",
    fontSize: 17,
    fontWeight: "600",
    fontFamily: FontFamily.bold,
    letterSpacing: 0.5,
  },
  skipButton: {
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.lg,
  },
  skipText: {
    fontSize: 14,
    fontFamily: FontFamily.regular,
    letterSpacing: 0.3,
  },
});
