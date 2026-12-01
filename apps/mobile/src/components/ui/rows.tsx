import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { Radius, RIPPLE_ALPHA, Spacing, Target } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/**
 * Summary row (design guide §3): icon, the value in bold and plain words
 * after it, and an "Edit" link. 56 dp, hairline under it. Put several in a
 * `SummaryRows` group (hairline on top).
 */
export function SummaryRow({
  icon,
  value,
  rest,
  onEdit,
  editLabel,
}: {
  icon: IconName;
  /** The bold part: "Walk in, free". */
  value: string;
  /** The plain part after it: "within 150 m". */
  rest?: string;
  onEdit?: () => void;
  /** Spoken label of Edit ("Edit how people walk in"). */
  editLabel?: string;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.summary, { borderBottomColor: theme.outline }]}>
      <Icon name={icon} size={22} color="muted" />
      <ThemedText type="body" style={styles.flex}>
        <ThemedText type="bodyStrong">{value}</ThemedText>
        {rest ? ` · ${rest}` : ""}
      </ThemedText>
      {onEdit ? (
        <Button
          title="Edit"
          variant="link"
          onPress={onEdit}
          accessibilityLabel={editLabel ?? `Edit ${value}`}
        />
      ) : null}
    </View>
  );
}

/** A group of summary rows with a hairline on top. */
export function SummaryRows({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: theme.outline }}>
      {children}
    </View>
  );
}

/**
 * Alert row (design guide §3): a `pausedSoft` panel with an icon, one
 * sentence and one action ("#4 Rahul Verma missed the turn · Rejoin").
 * Only when something needs attention.
 */
export function AlertRow({
  icon = "warning",
  title,
  message,
  actionLabel,
  onAction,
  actionBusy = false,
}: {
  icon?: IconName;
  /** The bold start of the sentence. */
  title: string;
  /** The rest of the sentence. */
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionBusy?: boolean;
}) {
  const theme = useTheme();
  return (
    <View
      style={[styles.alert, { backgroundColor: theme.pausedSoft }]}
      accessibilityRole="alert"
    >
      <Icon name={icon} size={22} color="paused" />
      <ThemedText type="body" style={styles.flex}>
        <ThemedText type="bodyStrong">{title}</ThemedText>
        {message ? ` ${message}` : ""}
      </ThemedText>
      {actionLabel && onAction ? (
        <Button
          title={actionLabel}
          variant="outlined"
          loading={actionBusy}
          onPress={onAction}
          style={{ backgroundColor: theme.surface }}
        />
      ) : null}
    </View>
  );
}

/**
 * A plain info row: icon, a bold line and a muted line ("Free until 11:12
 * AM / Go out if you like…"). Optional soft panel (`tone`), optional tap.
 */
export function NoteRow({
  icon,
  iconColor = "onSurface",
  title,
  message,
  tone,
  onPress,
  accessibilityHint,
  children,
}: {
  icon: IconName;
  iconColor?: "onSurface" | "you" | "paused" | "error" | "muted";
  title: ReactNode;
  message?: string;
  /** A soft panel behind the row; none = plain. */
  tone?: "surfaceLow" | "youSoft" | "pausedSoft" | "errorSoft";
  onPress?: () => void;
  accessibilityHint?: string;
  children?: ReactNode;
}) {
  const theme = useTheme();
  const body = (
    <>
      <Icon name={icon} size={24} color={iconColor} />
      <View style={styles.flex}>
        {typeof title === "string" ? (
          <ThemedText type="bodyStrong">{title}</ThemedText>
        ) : (
          title
        )}
        {message ? (
          <ThemedText type="body" themeColor="muted">
            {message}
          </ThemedText>
        ) : null}
        {children}
      </View>
    </>
  );
  const style = [
    styles.note,
    tone
      ? { backgroundColor: theme[tone], padding: Spacing.three }
      : { paddingHorizontal: Spacing.one },
  ];
  return onPress ? (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityHint={accessibilityHint}
      android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
      style={style}
    >
      {body}
    </Pressable>
  ) : (
    <View style={style}>{body}</View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  summary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: Target.primary,
    borderBottomWidth: 1,
  },
  alert: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    borderRadius: Radius.alert,
    paddingVertical: Spacing.two,
    paddingLeft: Spacing.three,
    paddingRight: Spacing.two,
    minHeight: Target.primary,
  },
  note: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 14,
    borderRadius: Radius.alert,
    overflow: "hidden",
    minHeight: Target.min,
  },
});
