import {
  ActivityIndicator,
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native";

import { Icon, type IconName } from "@/components/ui/icon";
import {
  DISABLED_ALPHA,
  Radius,
  RIPPLE_ALPHA,
  Spacing,
  Target,
  type ThemeColor,
  Type,
} from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { OFFLINE_ACTION_TEXT, useOffline } from "@/lib/network";

/**
 * Buttons (design guide §3), all full pills:
 * - `ink`: `action` fill. The state's one primary action, in the pinned bar.
 * - `green`: `you` fill. Only "go / done" actions (Resume calling, Open
 *   queue, Directions on the called screen).
 * - `outlined`: 1.5 dp `outline`, `onSurface` text (Directions while
 *   waiting, Pause, QR code).
 * - `link`: underlined 600 text, 48 dp tall ("See all", "Edit").
 * - `danger`: red text ("Leave queue", "Didn't come").
 * - `danger-soft`: `errorSoft` fill, red text (a destructive action in a row).
 * - `flood` / `flood-outlined`: the two buttons on the called screen's
 *   green flood.
 *
 * `filled`, `tonal`, `text` and `danger-tonal` are the old names, mapped to
 * the nearest new look for screens not yet redone (part B removes them).
 */
export type ButtonVariant =
  | "ink"
  | "green"
  | "outlined"
  | "link"
  | "danger"
  | "danger-soft"
  | "flood"
  | "flood-outlined"
  /** @deprecated use `ink` */
  | "filled"
  /** @deprecated use `outlined` */
  | "tonal"
  /** @deprecated use `link` */
  | "text"
  /** @deprecated use `danger-soft` */
  | "danger-tonal";

type Look = {
  fill: ThemeColor | null;
  content: ThemeColor;
  border?: ThemeColor;
  underline?: boolean;
};

const LOOK: Record<ButtonVariant, Look> = {
  ink: { fill: "action", content: "onAction" },
  green: { fill: "you", content: "onYou" },
  outlined: { fill: null, content: "onSurface", border: "outline" },
  link: { fill: null, content: "onSurface", underline: true },
  danger: { fill: null, content: "error" },
  "danger-soft": { fill: "errorSoft", content: "error" },
  flood: { fill: "floodAction", content: "onFloodAction" },
  "flood-outlined": { fill: null, content: "onFlood", border: "floodOutline" },
  filled: { fill: "action", content: "onAction" },
  tonal: { fill: null, content: "onSurface", border: "outline" },
  text: { fill: null, content: "onSurface", underline: true },
  "danger-tonal": { fill: "errorSoft", content: "error" },
};

/**
 * Heights: `medium` 48 (every button keeps a 48 dp target), `large` 56 for
 * the state's primary action, `hero` 72 for the console's Call.
 */
export type ButtonSize = "medium" | "large" | "hero";

const HEIGHT: Record<ButtonSize, number> = {
  medium: Target.min,
  large: Target.primary,
  hero: Target.hero,
};
const ICON: Record<ButtonSize, number> = { medium: 18, large: 20, hero: 28 };
const LABEL: Record<ButtonSize, TextStyle> = {
  medium: Type.bodyStrong,
  large: Type.label,
  hero: Type.labelHero,
};

type ButtonProps = {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  /**
   * Disabled: 38% opacity. Show the reason next to its cause (never a
   * silent disabled button).
   */
  disabled?: boolean;
  /** Busy: a spinner on the button itself, which ignores taps meanwhile. */
  loading?: boolean;
  /** Spoken label when the title alone is not clear enough. */
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  /**
   * B13: the action needs the server. While offline the button is disabled
   * and says why (title "… (offline)", spoken hint `OFFLINE_ACTION_TEXT`).
   */
  needsNetwork?: boolean;
};

/** A pill button with ripple, busy and disabled states. */
export function Button({
  title,
  onPress,
  variant = "ink",
  size = "medium",
  icon,
  disabled = false,
  loading = false,
  accessibilityLabel,
  style,
  needsNetwork = false,
}: ButtonProps) {
  const theme = useTheme();
  const look = LOOK[variant];
  const offline = useOffline();
  const blocked = needsNetwork && offline;
  const off = disabled || blocked;
  const inactive = off || loading;
  const label = blocked ? `${title} (offline)` : title;
  const content = theme[look.content];
  const boxed = look.fill !== null || look.border !== undefined;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={blocked ? OFFLINE_ACTION_TEXT : undefined}
      accessibilityState={{ disabled: inactive, busy: loading }}
      onPress={onPress}
      disabled={inactive}
      android_ripple={{ color: content, alpha: RIPPLE_ALPHA }}
      style={[
        styles.base,
        {
          minHeight: HEIGHT[size],
          backgroundColor: look.fill ? theme[look.fill] : "transparent",
          paddingHorizontal: boxed ? Spacing.four : Spacing.twoHalf,
        },
        look.border
          ? { borderWidth: 1.5, borderColor: theme[look.border] }
          : null,
        off ? { opacity: DISABLED_ALPHA } : null,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={content} />
      ) : icon ? (
        <Icon name={icon} size={ICON[size]} colorValue={content} />
      ) : null}
      <View style={styles.labelWrap}>
        <Text
          style={[
            LABEL[size],
            styles.label,
            { color: content },
            look.underline ? styles.underline : null,
          ]}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: Radius.full,
    // Keeps the ripple inside the round corners.
    overflow: "hidden",
    paddingVertical: Spacing.two,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.two,
  },
  labelWrap: { flexShrink: 1 },
  label: { textAlign: "center" },
  underline: { textDecorationLine: "underline" },
});
