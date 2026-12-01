import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Icon, type IconName } from "@/components/ui/icon";
import { Radius, Spacing, type ThemeColor } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

export type StatusTone = "active" | "paused" | "closed";

/** Container role, its on-colour, and an icon so colour is never the only cue. */
const TONE: Record<
  StatusTone,
  { fill: ThemeColor; on: ThemeColor; icon: IconName }
> = {
  active: { fill: "youSoft", on: "onSurface", icon: "check_circle" },
  paused: { fill: "pausedSoft", on: "paused", icon: "pause_circle" },
  closed: { fill: "surfaceHigh", on: "muted", icon: "do_not_disturb_on" },
};

/**
 * Status strip (design guide §2 colours): a soft panel with an icon, a
 * title and a detail line. `youSoft` = active, amber `pausedSoft` = paused
 * or needs attention, grey = off/closed.
 */
export function StatusBanner({
  tone,
  title,
  detail,
  right,
}: {
  tone: StatusTone;
  title: string;
  detail?: string;
  right?: ReactNode;
}) {
  const theme = useTheme();
  const look = TONE[tone];
  return (
    <View
      style={[styles.banner, { backgroundColor: theme[look.fill] }]}
      accessibilityRole="summary"
    >
      <Icon name={look.icon} size={24} color={look.on} />
      <View style={styles.text}>
        <ThemedText type="bodyStrong" themeColor={look.on}>
          {title}
        </ThemedText>
        {detail ? (
          <ThemedText type="small" themeColor={look.on}>
            {detail}
          </ThemedText>
        ) : null}
      </View>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    paddingVertical: Spacing.twoHalf,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.alert,
  },
  text: { flex: 1, gap: Spacing.half },
});
