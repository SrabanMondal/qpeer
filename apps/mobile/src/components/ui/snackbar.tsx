import { Pressable, StyleSheet, Text, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  Elevation,
  Radius,
  RIPPLE_ALPHA,
  Spacing,
  Target,
  Type,
} from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/**
 * Snackbar (design guide §3): an `inverse` panel that floats just above the
 * pinned bar, one line and one action (Undo, for 30 s; the caller owns the
 * timer). Put it as the first child of `Screen`'s `bottomBar`, or above
 * any pinned action.
 */
export function Snackbar({
  message,
  actionLabel,
  onAction,
  actionAccessibilityLabel,
}: {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  /** Spoken label of the action ("Undo: #6 served"). */
  actionAccessibilityLabel?: string;
}) {
  const theme = useTheme();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[
        styles.bar,
        { backgroundColor: theme.inverse, boxShadow: Elevation.level3 },
      ]}
    >
      <ThemedText type="body" themeColor="onInverse" style={styles.text}>
        {message}
      </ThemedText>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionAccessibilityLabel ?? actionLabel}
          android_ripple={{ color: theme.onInverse, alpha: RIPPLE_ALPHA }}
          style={styles.action}
        >
          <Text style={[Type.bodyStrong, { color: theme.inverseAction }]}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 52,
    borderRadius: Radius.field,
    paddingLeft: Spacing.three,
    paddingRight: Spacing.one,
  },
  text: { flex: 1, paddingVertical: Spacing.two },
  action: {
    minHeight: Target.min,
    minWidth: Target.min,
    paddingHorizontal: Spacing.twoHalf,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Radius.full,
    overflow: "hidden",
  },
});
