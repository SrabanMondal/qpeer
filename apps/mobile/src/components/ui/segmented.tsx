import { Pressable, StyleSheet, Text, View } from "react-native";

import type { Choice } from "@/components/ui/choice-chips";
import {
  DISABLED_ALPHA,
  Radius,
  RIPPLE_ALPHA,
  Target,
  Type,
} from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/**
 * Segmented choice (design guide §3): a row of equal cells inside one
 * outline, 48 dp tall; the selected cell is inverted (`action` fill). For
 * one choice among 2–5 visible options ("Counters 1 2 3 4 5+").
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
  disabled = false,
}: {
  options: readonly Choice<T>[];
  value: T | null;
  onChange: (value: T) => void;
  /** What the group chooses, spoken before each cell ("Counters"). */
  accessibilityLabel: string;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.row,
        { borderColor: theme.outline },
        disabled ? { opacity: DISABLED_ALPHA } : null,
      ]}
    >
      {options.map((o, i) => {
        const selected = o.value === value;
        const content = selected ? theme.onAction : theme.onSurface;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
            accessibilityLabel={`${accessibilityLabel}: ${o.label}`}
            android_ripple={{ color: content, alpha: RIPPLE_ALPHA }}
            style={[
              styles.cell,
              i > 0
                ? { borderLeftWidth: 1.5, borderColor: theme.outline }
                : null,
              selected ? { backgroundColor: theme.action } : null,
            ]}
          >
            <Text style={[Type.bodyStrong, { color: content }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    borderWidth: 1.5,
    borderRadius: Radius.full,
    overflow: "hidden",
    minHeight: Target.min,
  },
  cell: {
    flex: 1,
    minHeight: Target.min - 3,
    alignItems: "center",
    justifyContent: "center",
  },
});
