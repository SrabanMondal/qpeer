import { priorityLaneLabel, type QueuePriorityInfo } from "@qpeer/shared";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/**
 * PRI-07: "Priority lane on · 1 in N" as a small `surfaceHigh` tag with a
 * bolt. Never hidden while the lane is on; nothing when off. Information,
 * not a control.
 */
export function PriorityChip({
  priority,
}: {
  priority: QueuePriorityInfo | null | undefined;
}) {
  const theme = useTheme();
  const label = priority ? priorityLaneLabel(priority) : null;
  if (!label) return null;
  return (
    <View
      style={[styles.pill, { backgroundColor: theme.surfaceHigh }]}
      accessibilityRole="text"
      accessibilityLabel={`${label}: one priority customer for every ${priority?.perRegular} regular customers`}
    >
      <Icon name="bolt" size={18} />
      <ThemedText type="smallStrong">{label}</ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.one,
    alignSelf: "flex-start",
    minHeight: 32,
    borderRadius: Radius.full,
    paddingLeft: Spacing.two,
    paddingRight: Spacing.twoHalf,
    paddingVertical: Spacing.one,
  },
});
