import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { Icon, type IconName } from "@/components/ui/icon";
import { Elevation, Radius, RIPPLE_ALPHA, Target } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/**
 * A floating round control over a map (design guide §2: shadows only on
 * things that float, such as the recenter button): a 56 dp `surface`
 * circle with the level 3 shadow and an `onSurface` icon. Icon only, so it
 * needs an `accessibilityLabel`; busy shows a spinner.
 */
export function Fab({
  icon,
  onPress,
  accessibilityLabel,
  loading = false,
}: {
  icon: IconName;
  onPress: () => void;
  accessibilityLabel: string;
  loading?: boolean;
}) {
  const theme = useTheme();
  return (
    // The shadow sits outside the ripple's clipping view.
    <View
      style={[
        styles.shadow,
        { backgroundColor: theme.surface, boxShadow: Elevation.level3 },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ busy: loading }}
        onPress={onPress}
        android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
        style={styles.round}
      >
        {loading ? (
          <ActivityIndicator color={theme.onSurface} />
        ) : (
          <Icon name={icon} />
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  shadow: { borderRadius: Radius.full },
  round: {
    width: Target.primary,
    height: Target.primary,
    borderRadius: Radius.full,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
});
