import { Pressable, StyleSheet, Text, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui/icon";
import {
  DISABLED_ALPHA,
  Radius,
  RIPPLE_ALPHA,
  Spacing,
  Target,
  Type,
} from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

export type Choice<T extends string> = { value: T; label: string };

/** Visible chip height (design guide §3); the tap area is 48. */
const CHIP_HEIGHT = 40;

/**
 * One chip (design guide §3): a 40 dp pill with an outline; selected =
 * inverted (`action` fill, `onAction` text, a check). The tap area is a
 * real 48 dp view around it; the ripple sits on the visible pill.
 */
export function Chip({
  label,
  selected = false,
  onPress,
  disabled = false,
  role = "button",
  accessibilityLabel,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  disabled?: boolean;
  /** `radio` inside a single-choice group, `button` for a suggestion. */
  role?: "radio" | "button" | "checkbox";
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  const content = selected ? theme.onAction : theme.onSurface;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={role}
      accessibilityState={{
        selected: role === "checkbox" ? undefined : selected,
        checked: role === "checkbox" ? selected : undefined,
        disabled,
      }}
      accessibilityLabel={accessibilityLabel ?? label}
      style={[styles.target, disabled ? { opacity: DISABLED_ALPHA } : null]}
    >
      <View
        style={[
          styles.chip,
          selected
            ? { backgroundColor: theme.action, borderColor: theme.action }
            : { borderColor: theme.outline },
        ]}
      >
        <Pressable
          onPress={onPress}
          disabled={disabled}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          android_ripple={{ color: content, alpha: RIPPLE_ALPHA }}
          style={styles.inner}
        >
          {selected ? (
            <Icon name="check" size={18} colorValue={content} />
          ) : null}
          <Text style={[Type.smallStrong, { color: content }]}>{label}</Text>
        </Pressable>
      </View>
    </Pressable>
  );
}

/**
 * Single choice shown as wrapping chips (presets, categories, sort), with
 * a label above and an error line under them.
 */
export function ChoiceChips<T extends string>({
  label,
  options,
  value,
  onChange,
  error,
  disabled = false,
}: {
  label: string;
  options: readonly Choice<T>[];
  value: T | null;
  onChange: (value: T) => void;
  error?: string | null;
  disabled?: boolean;
}) {
  return (
    <View style={styles.wrap} accessibilityRole="radiogroup">
      <ThemedText type="small" themeColor="muted">
        {label}
      </ThemedText>
      <View style={styles.row}>
        {options.map((o) => (
          <Chip
            key={o.value}
            label={o.label}
            role="radio"
            selected={o.value === value}
            disabled={disabled}
            onPress={() => onChange(o.value)}
          />
        ))}
      </View>
      {error ? (
        <ThemedText type="small" themeColor="error">
          {error}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.one },
  row: { flexDirection: "row", flexWrap: "wrap", columnGap: Spacing.two },
  target: { minHeight: Target.min, justifyContent: "center" },
  chip: {
    minHeight: CHIP_HEIGHT,
    borderRadius: Radius.full,
    borderWidth: 1.5,
    overflow: "hidden",
  },
  inner: {
    minHeight: CHIP_HEIGHT - 3,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.one + 2,
    paddingHorizontal: Spacing.three - 2,
  },
});
