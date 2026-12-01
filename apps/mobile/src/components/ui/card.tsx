import type { ReactNode } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";

import { Radius, Spacing, type ThemeColor } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/**
 * A soft panel (design guide §2): a `surfaceLow` fill, radius 20, padding
 * 16, no shadow and no border. `tone` picks another soft fill. Not every
 * group needs one: use space and type first.
 */
export function Card({
  children,
  style,
  tone = "surfaceLow",
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  tone?: ThemeColor;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme[tone] }, style]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.panel,
    padding: Spacing.three,
    gap: Spacing.two,
  },
});
