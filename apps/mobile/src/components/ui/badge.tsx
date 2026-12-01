import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Radius, Spacing, type ThemeColor } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

export type BadgeTone = "success" | "warning" | "danger" | "neutral";

/** Container roles with their on-colours (pairs only, §2). */
const TONE: Record<BadgeTone, { fill: ThemeColor; text: ThemeColor }> = {
  success: { fill: "youSoft", text: "onSurface" },
  warning: { fill: "surfaceHigh", text: "onSurface" },
  danger: { fill: "errorSoft", text: "error" },
  neutral: { fill: "surfaceHigh", text: "muted" },
};

/**
 * A small status label (radius 8, small strong). Colour is never the only
 * signal: the words say it all.
 */
export function Badge({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: BadgeTone;
}) {
  const theme = useTheme();
  const look = TONE[tone];
  return (
    <View style={[styles.pill, { backgroundColor: theme[look.fill] }]}>
      <ThemedText type="smallStrong" themeColor={look.text}>
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: "flex-start",
    borderRadius: Radius.tag,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.half,
  },
});
