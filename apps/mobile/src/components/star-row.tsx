import { starsLabel } from "@qpeer/shared";
import { Pressable, StyleSheet, Vibration, View } from "react-native";

import { Icon } from "@/components/ui";
import { RIPPLE_ALPHA } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/** A short tick on a star tap (needs VIBRATE, added in app.config.ts). */
function tick() {
  try {
    Vibration.vibrate(10);
  } catch {
    // No vibrator, or an older build without the permission: stay silent.
  }
}

/**
 * Five stars to tap (Step 6 rating ask, ride-app style): ink when chosen,
 * outlined grey when not; each a 52 dp target (48 dp in `small`) with
 * "3 of 5 stars" for screen readers, as a radio group named by `label`.
 */
export function StarRow({
  value,
  onChange,
  label,
  small = false,
}: {
  /** Stars chosen, 0 = none yet. */
  value: number;
  onChange: (stars: number) => void;
  /** What is rated, read before the stars ("Your visit", "The service"). */
  label: string;
  small?: boolean;
}) {
  const theme = useTheme();
  const box = small ? 48 : 52;
  const size = small ? 32 : 40;
  return (
    <View
      style={styles.row}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= value;
        return (
          <Pressable
            key={n}
            onPress={() => {
              tick();
              onChange(n);
            }}
            accessibilityRole="radio"
            accessibilityLabel={starsLabel(n)}
            accessibilityState={{ checked: n === value }}
            android_ripple={{
              color: theme.onSurface,
              alpha: RIPPLE_ALPHA,
              borderless: true,
              radius: box / 2,
            }}
            style={[styles.star, { width: box, height: box }]}
          >
            <Icon
              name="star"
              size={size}
              filled={on}
              color={on ? "onSurface" : "muted"}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  // The first star's glyph lines up with the text above it.
  row: { flexDirection: "row", gap: 4, marginLeft: -6 },
  star: { alignItems: "center", justifyContent: "center" },
});
