import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform, StyleSheet, Switch, Text, View } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import { usePreventRemove } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  AudioModule, AudioQuality, IOSOutputFormat, setAudioModeAsync,
  useAudioRecorder, useAudioRecorderState, type RecordingOptions,
} from "expo-audio";
import { useKeepAwake } from "expo-keep-awake";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { Button, Field } from "@/components/TherapyUI";
import {
  discardDraft, keepImport, keepSegment, loadDraft, saveDraft, TooLargeError, uploadDraft, type Draft,
} from "@/lib/recordings";
import { recordingState } from "@/lib/recording-state";
import { refreshSessions, transcribeSessionRequest } from "@/lib/therapy-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { isDate } from "@shared/therapy";

type Props = NativeStackScreenProps<RootStackParamList, "TherapyCapture">;
type Phase = "idle" | "recording" | "paused";

// Short segments limit what is lost if the app is closed mid-recording.
const SEGMENT_MS = 2 * 60_000;
const OPTIONS: RecordingOptions = {
  extension: ".m4a",
  sampleRate: 22050,
  numberOfChannels: 1,
  bitRate: 48000,
  isMeteringEnabled: true,
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM },
  android: { outputFormat: "mpeg4", audioEncoder: "aac" },
  web: { mimeType: "audio/webm", bitsPerSecond: 48000 },
};

const today = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};
const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// Loaded on demand: dev builds made before this feature lack the native module.
function loadPicker(): typeof import("expo-document-picker") | null {
  try {
    return require("expo-document-picker");
  } catch {
    return null;
  }
}

export default function TherapyCaptureScreen({ route, navigation }: Props) {
  const importing = route.params.mode === "import";
  const { theme } = useTheme();
  const { t } = useTranslation();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  useKeepAwake();

  const recorder = useAudioRecorder(OPTIONS);
  const status = useAudioRecorderState(recorder, 250);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(today);
  const [consent, setConsent] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [savedMs, setSavedMs] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [file, setFile] = useState<{ uri: string; name: string } | null>(null);
  const [pending, setPending] = useState<Draft | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const draft = useRef<Draft | null>(null);
  const working = useRef(false);
  const resumedAt = useRef(0);

  useEffect(() => {
    void loadDraft().then((saved) => setPending(saved?.parts.length ? saved : null)).catch(() => {});
  }, []);

  // Stops the current segment and stores it. Callers hold `working`.
  const closeSegment = useCallback(async () => {
    const ms = recorder.getStatus().durationMillis;
    await recorder.stop();
    if (recorder.uri && draft.current) {
      draft.current.parts.push(await keepSegment(recorder.uri));
      draft.current.durationMs += ms;
      setSavedMs(draft.current.durationMs);
      await saveDraft(draft.current);
    }
  }, [recorder]);

  const startSegment = useCallback(async () => {
    await recorder.prepareToRecordAsync();
    recorder.record();
    resumedAt.current = Date.now();
  }, [recorder]);

  useEffect(() => {
    if (phase !== "recording") return;
    if (status.metering !== undefined) {
      setLevels((old) => [...old.slice(-39), Math.max(0, Math.min(1, (status.metering! + 60) / 60))]);
    }
    // A phone call or another app can take the microphone.
    if (!status.isRecording && !working.current && Date.now() - resumedAt.current > 1500) {
      setPhase("paused");
      return;
    }
    // Rotating only in the foreground: the system may refuse to start a
    // new recording while the app is in the background.
    if (status.durationMillis >= SEGMENT_MS && !working.current && AppState.currentState === "active") {
      working.current = true;
      closeSegment()
        .then(startSegment)
        .catch(() => { setPhase("paused"); setError(t("therapy.recordError")); })
        .finally(() => { working.current = false; });
    }
  }, [status, phase, closeSegment, startSegment, t]);

  const active = phase !== "idle";
  useEffect(() => {
    recordingState.active = active;
    return () => { recordingState.active = false; };
  }, [active]);

  usePreventRemove(active || progress !== null, ({ data }) => {
    if (progress === null) setLeave(() => () => navigation.dispatch(data.action));
  });

  const start = async () => {
    setError("");
    if (!isDate(date)) return setError(t("therapy.badDate"));
    setBusy(true);
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) return setError(t("therapy.micDenied"));
      const mode = { allowsRecording: true, playsInSilentMode: true };
      // Builds without the background audio capability reject the first call.
      await setAudioModeAsync({ ...mode, allowsBackgroundRecording: true })
        .catch(() => setAudioModeAsync(mode));
      await discardDraft();
      setPending(null);
      draft.current = { title, sessionDate: date, inputType: "recording", parts: [], durationMs: 0 };
      setSavedMs(0);
      await startSegment();
      setPhase("recording");
    } catch {
      setError(t("therapy.recordError"));
    } finally {
      setBusy(false);
    }
  };

  const pause = () => { recorder.pause(); setPhase("paused"); };
  const resume = () => {
    setError("");
    try {
      resumedAt.current = Date.now();
      recorder.record();
      setPhase("recording");
    } catch {
      setError(t("therapy.recordError"));
    }
  };

  const send = async (next: Draft) => {
    setError("");
    setProgress(0);
    try {
      const id = await uploadDraft(next, setProgress);
      // The server has the audio now, so this device no longer keeps it.
      await discardDraft();
      void refreshSessions();
      void transcribeSessionRequest(id).catch(() => {});
      setProgress(null);
      setTimeout(() => navigation.replace("TherapySession", { id }), 0);
    } catch (e) {
      setProgress(null);
      setPending(await loadDraft().catch(() => null));
      setError(t(e instanceof TooLargeError ? "therapy.tooLarge" : "therapy.uploadError"));
    }
  };

  const finish = async () => {
    setBusy(true);
    while (working.current) await new Promise((resolve) => setTimeout(resolve, 100));
    working.current = true;
    try {
      await closeSegment();
      setPhase("idle");
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (draft.current) await send(draft.current);
    } catch {
      setPhase("paused");
      setError(t("therapy.recordError"));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  const choose = async () => {
    setError("");
    const picker = loadPicker();
    if (!picker) return setError(t("therapy.needsUpdate"));
    try {
      const result = await picker.getDocumentAsync({ type: ["audio/*", "video/*"], copyToCacheDirectory: true });
      if (!result.canceled) setFile(result.assets[0]);
    } catch {
      setError(t("therapy.needsUpdate"));
    }
  };

  const sendImport = async () => {
    if (!file) return;
    if (!isDate(date)) return setError(t("therapy.badDate"));
    setBusy(true);
    try {
      await discardDraft();
      const next: Draft = {
        title, sessionDate: date, inputType: "import", durationMs: 0,
        parts: [await keepImport(file.uri)],
      };
      await saveDraft(next);
      await send(next);
    } catch {
      setError(t("therapy.uploadError"));
    } finally {
      setBusy(false);
    }
  };

  const uploading = progress !== null;
  const muted = [styles.muted, { color: theme.textMuted }];

  return (
    <KeyboardAwareScrollViewCompat
      style={{ flex: 1, backgroundColor: theme.backgroundRoot }}
      contentContainerStyle={{
        paddingTop: headerHeight + Spacing.lg,
        paddingBottom: insets.bottom + Spacing["3xl"],
        paddingHorizontal: Spacing.lg,
      }}
      testID="screen-therapy-capture"
    >
      {pending && !active && !uploading ? (
        <View style={styles.block}>
          <Text style={muted}>{t("therapy.unsent", { date: pending.sessionDate })}</Text>
          <Button label={t("therapy.sendSaved")} onPress={() => { void send(pending); }} />
          <Button secondary label={t("therapy.discard")} onPress={() => { void discardDraft().then(() => setPending(null)); }} />
        </View>
      ) : null}
      {!active && !uploading ? (
        <>
          <Field label={t("therapy.titleOptional")} value={title} onChangeText={setTitle} maxLength={120} />
          <Field label={t("therapy.date")} value={date} onChangeText={setDate} maxLength={10} />
          <View style={styles.consent}>
            <Switch value={consent} onValueChange={setConsent} testID="therapy-consent" />
            <Text style={[styles.consentText, { color: theme.text }]}>
              {t(importing ? "therapy.consentImport" : "therapy.consentRecord")}
            </Text>
          </View>
          <Text style={muted}>{t("therapy.audioDisclosure")}</Text>
        </>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={[styles.muted, { color: theme.orbPrimary }]}>{error}</Text> : null}
      {uploading ? (
        <Text accessibilityLiveRegion="polite" style={[styles.timer, { color: theme.text }]}>
          {t("therapy.uploading", { percent: Math.round(progress * 100) })}
        </Text>
      ) : importing ? (
        <>
          {file ? <Text style={muted}>{file.name}</Text> : null}
          <Button secondary={!!file} label={t("therapy.chooseFile")} onPress={choose} disabled={!consent || !!pending} />
          {file ? <Button label={t("therapy.uploadTranscribe")} onPress={sendImport} disabled={!consent || !!pending} busy={busy} /> : null}
        </>
      ) : active ? (
        <>
          <Text style={[styles.timer, { color: theme.text }]}>
            {clock(savedMs + (status.durationMillis || 0))}
          </Text>
          <Text style={[muted, styles.center]}>{t(phase === "paused" ? "therapy.paused" : "therapy.recording")}</Text>
          <View style={styles.wave} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            {levels.map((level, i) => (
              <View key={i} style={{ width: 4, borderRadius: 2, height: 4 + level * 56, backgroundColor: theme.orbPrimary }} />
            ))}
          </View>
          {phase === "paused"
            ? <Button label={t("therapy.resume")} onPress={resume} />
            : <Button secondary label={t("therapy.pause")} onPress={pause} />}
          <Button label={t("therapy.stop")} onPress={finish} busy={busy} />
          {Platform.OS !== "web" ? <Text style={muted}>{t("therapy.keepOpen")}</Text> : null}
        </>
      ) : (
        <Button label={t("therapy.startRecording")} onPress={start} disabled={!consent || !!pending} busy={busy} testID="therapy-start" />
      )}
      <ConfirmDialog
        visible={!!leave}
        title={t("therapy.stopTitle")}
        message={t("therapy.stopMessage")}
        confirmLabel={t("therapy.discard")}
        destructive
        onCancel={() => setLeave(null)}
        onConfirm={async () => {
          await recorder.stop().catch(() => {});
          await discardDraft();
          recordingState.active = false;
          setPhase("idle");
          const go = leave;
          setLeave(null);
          setTimeout(() => go?.(), 0);
        }}
      />
    </KeyboardAwareScrollViewCompat>
  );
}

const styles = StyleSheet.create({
  block: { marginBottom: Spacing.xl },
  muted: { fontSize: 13, lineHeight: 19, fontFamily: FontFamily.regular, marginBottom: Spacing.lg },
  center: { textAlign: "center" },
  consent: { flexDirection: "row", alignItems: "center", gap: Spacing.md, marginBottom: Spacing.lg },
  consentText: { flex: 1, fontSize: 15, lineHeight: 21, fontFamily: FontFamily.regular },
  timer: { fontSize: 40, textAlign: "center", fontFamily: FontFamily.regular, marginVertical: Spacing.xl },
  wave: { height: 64, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 3, marginBottom: Spacing.xl },
});
