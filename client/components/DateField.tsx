import React, { useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { Button, Field } from "@/components/TherapyUI";

const pad = (n: number) => String(n).padStart(2, "0");
export const dateText = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeText = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// The platform's own picker. The web has none here, so it takes typed values.
export function DateField({ label, value, onChange, mode = "date", testID }: {
  label: string; value: Date; onChange: (next: Date) => void; mode?: "date" | "time"; testID?: string;
}) {
  const { theme, isDark } = useTheme();
  const { i18n } = useTranslation();
  const format = mode === "date" ? dateText : timeText;
  const [typed, setTyped] = useState(() => format(value));
  useEffect(() => { setTyped(format(value)); }, [value, format]);

  if (Platform.OS === "web") {
    return (
      <Field
        label={label} value={typed} testID={testID} maxLength={mode === "date" ? 10 : 5}
        onChangeText={(text) => {
          setTyped(text);
          const match = mode === "date" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(text) : /^(\d{2}):(\d{2})$/.exec(text);
          if (!match) return;
          const next = new Date(value);
          if (mode === "date") next.setFullYear(+match[1], +match[2] - 1, +match[3]);
          else next.setHours(+match[1], +match[2], 0, 0);
          if (format(next) === text) onChange(next);
        }}
      />
    );
  }
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: theme.text }]}>{label}</Text>
      {Platform.OS === "ios" ? (
        <DateTimePicker
          value={value} mode={mode} display="compact" testID={testID}
          themeVariant={isDark ? "dark" : "light"} accentColor={theme.orbPrimary} locale={i18n.language}
          onChange={(_event, next) => { if (next) onChange(next); }}
        />
      ) : (
        <Button
          secondary testID={testID}
          label={mode === "date" ? value.toLocaleDateString(i18n.language, { dateStyle: "medium" }) : timeText(value)}
          onPress={() => DateTimePickerAndroid.open({
            value, mode,
            onChange: (event, next) => { if (event.type === "set" && next) onChange(next); },
          })}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { marginBottom: Spacing.lg, alignItems: "flex-start" },
  label: { fontSize: 14, fontFamily: FontFamily.medium, marginBottom: Spacing.xs },
});
