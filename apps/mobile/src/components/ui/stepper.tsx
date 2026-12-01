import { Pressable, StyleSheet, Text, View } from "react-native";

import { Icon } from "@/components/ui/icon";
import {
  DISABLED_ALPHA,
  Radius,
  RIPPLE_ALPHA,
  SMALL_UNIT_RATIO,
  Spacing,
  Target,
  Type,
} from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

const VALUE = Type.stepperValue;

/**
 * Stepper (design guide §3): a `surfaceLow` panel with 56 dp round −/+
 * buttons and the big value with its unit ("8 min"). The value is an
 * adjustable control for screen readers (swipe up/down).
 */
export function Stepper({
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  label,
  spokenUnit,
}: {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  /** Unit beside the value, drawn small ("min"). */
  unit?: string;
  /** What the value is ("Minutes per person"). */
  label: string;
  /** Unit as spoken ("minutes"); default `unit`. */
  spokenUnit?: string;
}) {
  const theme = useTheme();
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const spoken = `${value} ${spokenUnit ?? unit ?? ""}`.trim();
  const round = (sign: -1 | 1) => {
    const off = sign < 0 ? value <= min : value >= max;
    return (
      <View
        style={[
          styles.round,
          { backgroundColor: theme.surface, borderColor: theme.outline },
          off ? { opacity: DISABLED_ALPHA } : null,
        ]}
      >
        <Pressable
          onPress={() => onChange(clamp(value + sign * step))}
          disabled={off}
          accessibilityRole="button"
          accessibilityState={{ disabled: off }}
          accessibilityLabel={`${sign < 0 ? "Less" : "More"}: ${label}`}
          android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
          style={styles.roundInner}
        >
          <Icon name={sign < 0 ? "remove" : "add"} size={26} />
        </Pressable>
      </View>
    );
  };
  return (
    <View style={[styles.panel, { backgroundColor: theme.surfaceLow }]}>
      {round(-1)}
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: spoken }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === "increment") {
            onChange(clamp(value + step));
          } else if (e.nativeEvent.actionName === "decrement") {
            onChange(clamp(value - step));
          }
        }}
        style={styles.valueWrap}
      >
        <Text
          maxFontSizeMultiplier={1.3}
          style={[VALUE, { color: theme.onSurface }]}
        >
          {value}
          {unit ? (
            <Text
              style={[
                Type.label,
                {
                  color: theme.muted,
                  fontSize: VALUE.fontSize * SMALL_UNIT_RATIO * 0.75,
                },
              ]}
            >
              {` ${unit}`}
            </Text>
          ) : null}
        </Text>
      </View>
      {round(1)}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: Radius.panel,
    padding: Spacing.twoHalf,
    gap: Spacing.two,
  },
  round: {
    width: Target.primary,
    height: Target.primary,
    borderRadius: Radius.full,
    borderWidth: 1.5,
    overflow: "hidden",
  },
  roundInner: { flex: 1, alignItems: "center", justifyContent: "center" },
  valueWrap: { flex: 1, alignItems: "center" },
});
