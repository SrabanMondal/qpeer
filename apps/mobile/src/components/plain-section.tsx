import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";

/**
 * A titled group on a plain utility screen (guide §4.5): an overline title,
 * an optional muted line, then its rows. Space separates groups; no cards
 * and no extra dividers.
 */
export function PlainSection({
  title,
  sub,
  right,
  children,
}: {
  title: string;
  sub?: string;
  /** A small control beside the title. */
  right?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.head}>
        <View style={styles.flex}>
          <ThemedText
            type="overline"
            themeColor="muted"
            accessibilityRole="header"
          >
            {title}
          </ThemedText>
          {sub ? (
            <ThemedText type="small" themeColor="muted">
              {sub}
            </ThemedText>
          ) : null}
        </View>
        {right}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.twoHalf, paddingTop: Spacing.three },
  head: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  flex: { flex: 1, gap: Spacing.half },
});
