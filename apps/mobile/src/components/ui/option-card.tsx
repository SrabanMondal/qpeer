import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { ThemedSwitch } from "@/components/ui/app-switch";
import { Icon, type IconName } from "@/components/ui/icon";
import { Radius, RIPPLE_ALPHA, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/**
 * Option card (design guide §3): a 20-radius outline (ink outline when on),
 * a 40 dp icon circle, a title and one line, and a switch, or "Always on"
 * text for an option that cannot be turned off. `children` is the details
 * row under a divider (price field + "You keep ₹14"), shown while on.
 */
export function OptionCard({
  icon,
  title,
  subtitle,
  value,
  onValueChange,
  alwaysOn = false,
  disabled = false,
  children,
}: {
  icon: IconName;
  title: string;
  subtitle: string;
  value: boolean;
  onValueChange?: (v: boolean) => void;
  /** Shows "Always on" instead of a switch. */
  alwaysOn?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const theme = useTheme();
  const on = alwaysOn || value;
  const toggle = () => {
    if (!alwaysOn && !disabled) onValueChange?.(!value);
  };
  return (
    <View
      style={[
        styles.card,
        { borderColor: on ? theme.onSurface : theme.outline },
      ]}
    >
      <Pressable
        onPress={toggle}
        disabled={alwaysOn || disabled}
        accessibilityRole={alwaysOn ? undefined : "switch"}
        accessibilityState={alwaysOn ? undefined : { checked: value, disabled }}
        accessibilityLabel={`${title}. ${subtitle}${alwaysOn ? ". Always on" : ""}`}
        android_ripple={
          alwaysOn ? undefined : { color: theme.onSurface, alpha: RIPPLE_ALPHA }
        }
        style={styles.top}
      >
        <View style={[styles.icon, { backgroundColor: theme.surfaceHigh }]}>
          <Icon name={icon} size={22} />
        </View>
        <View style={styles.text}>
          <ThemedText type="bodyStrong">{title}</ThemedText>
          <ThemedText type="small" themeColor="muted">
            {subtitle}
          </ThemedText>
        </View>
        {alwaysOn ? (
          <ThemedText type="small" themeColor="muted">
            Always on
          </ThemedText>
        ) : (
          <ThemedSwitch
            value={value}
            onValueChange={(v) => onValueChange?.(v)}
            disabled={disabled}
            accessible={false}
          />
        )}
      </Pressable>
      {on && children ? (
        <View style={[styles.details, { borderTopColor: theme.outline }]}>
          {children}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1.5,
    borderRadius: Radius.panel,
    overflow: "hidden",
  },
  top: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    padding: Spacing.three,
    minHeight: 72,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: Radius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  text: { flex: 1, minWidth: 0 },
  details: {
    borderTopWidth: 1,
    marginHorizontal: Spacing.three,
    paddingTop: Spacing.twoHalf,
    paddingBottom: Spacing.three,
    gap: Spacing.two,
  },
});
