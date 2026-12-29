import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/hooks/useTheme";
import { FontFamily, Spacing } from "@/constants/theme";
import { Button, Field } from "@/components/TherapyUI";
import { therapyRequest } from "@/lib/therapy-api";
import type { ActionItem } from "@shared/therapy";

// A task with its short title; the rest opens underneath.
export function ActionRow({ action, busy, run, onEvidence, startOpen }: {
  action: ActionItem;
  busy: boolean;
  // Performs a change and refreshes the screen; resolves false if it failed.
  run: (work: () => Promise<unknown>) => Promise<boolean>;
  onEvidence?: () => void;
  startOpen?: boolean;
}) {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const [open, setOpen] = useState(!!startOpen);
  const [edit, setEdit] = useState<{ text: string; details: string } | null>(null);
  const path = `/actions/${action.id}`;
  const muted = [styles.muted, { color: theme.textMuted }];

  return (
    <View style={[styles.wrap, { borderColor: theme.backgroundTertiary }]}>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: action.completed }}
          accessibilityLabel={action.text}
          disabled={busy}
          hitSlop={10}
          onPress={() => { void run(() => therapyRequest("PATCH", path, { completed: !action.completed })); }}
          testID={`action-check-${action.id}`}
        >
          <Feather name={action.completed ? "check-square" : "square"} size={22} color={theme.orbPrimary} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          style={[styles.row, styles.flex]}
          onPress={() => setOpen(!open)}
          testID={`action-open-${action.id}`}
        >
          <Text style={[styles.title, styles.flex, { color: theme.text }, action.completed ? styles.done : null]}>{action.text}</Text>
          <Feather name={open ? "chevron-up" : "chevron-down"} size={18} color={theme.textMuted} />
        </Pressable>
      </View>
      {!open ? null : edit ? (
        <View>
          <Field label={t("therapy.taskTitle")} value={edit.text} onChangeText={(text) => setEdit({ ...edit, text })} maxLength={500} />
          <Field label={t("therapy.taskDetails")} value={edit.details} onChangeText={(details) => setEdit({ ...edit, details })} multiline maxLength={2000} />
          <Button
            label={t("common.save")} busy={busy} disabled={!edit.text.trim()}
            onPress={() => { void run(() => therapyRequest("PATCH", path, edit)).then((ok) => { if (ok) setEdit(null); }); }}
          />
          <Button secondary label={t("common.cancel")} onPress={() => setEdit(null)} />
        </View>
      ) : (
        <View style={styles.more}>
          {action.details ? <Text selectable style={muted}>{action.details}</Text> : null}
          {action.quote ? <Text selectable style={muted}>{action.timestamp ? `${action.timestamp}  ` : ""}“{action.quote}”</Text> : null}
          <View style={styles.links}>
            {action.quote && onEvidence ? (
              <Pressable accessibilityRole="button" hitSlop={10} onPress={onEvidence}>
                <Text style={[styles.link, { color: theme.link }]}>{t("therapy.showInText")}</Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setEdit({ text: action.text, details: action.details })}>
              <Text style={[styles.link, { color: theme.link }]}>{t("therapy.edit")}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" hitSlop={10} disabled={busy} onPress={() => { void run(() => therapyRequest("DELETE", path)); }}>
              <Text style={[styles.link, { color: theme.textMuted }]}>{t("common.delete")}</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderBottomWidth: 1, paddingVertical: Spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: Spacing.md, minHeight: 36 },
  flex: { flex: 1 },
  title: { fontSize: 16, lineHeight: 22, fontFamily: FontFamily.regular },
  done: { textDecorationLine: "line-through", opacity: 0.6 },
  more: { paddingLeft: 34, gap: Spacing.sm, paddingBottom: Spacing.xs },
  muted: { fontSize: 14, lineHeight: 20, fontFamily: FontFamily.regular },
  links: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.xl, marginTop: Spacing.xs },
  link: { fontSize: 14, fontFamily: FontFamily.medium },
});
