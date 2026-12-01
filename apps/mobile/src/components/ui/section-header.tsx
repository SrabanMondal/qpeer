import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";

/**
 * A group heading (design guide §2 `overline`: "WITH YOU NOW", muted
 * capitals). Space above it separates the group; no divider.
 */
export function SectionHeader({
  title,
  right,
}: {
  title: string;
  /** Optional control on the right. */
  right?: ReactNode;
}) {
  return (
    <View style={styles.row}>
      <ThemedText
        type="overline"
        themeColor="muted"
        accessibilityRole="header"
        style={styles.title}
      >
        {title}
      </ThemedText>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: Spacing.two,
    marginBottom: -Spacing.one,
    gap: Spacing.two,
  },
  title: { flex: 1 },
});
