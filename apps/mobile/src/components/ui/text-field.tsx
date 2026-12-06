import { useContext, useState } from "react";
import {
  StyleSheet,
  TextInput,
  type TextInputProps,
  useWindowDimensions,
  View,
} from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui/icon";
import { SurfaceContext } from "@/components/ui/surface-context";
import {
  DISABLED_ALPHA,
  Radius,
  Spacing,
  type ThemeColor,
  Type,
  withAlpha,
} from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

type TextFieldProps = Omit<TextInputProps, "style"> & {
  label: string;
  /** The error and its way out, under the field with an icon. */
  error?: string | null;
  /** Shown under the field when there is no error. */
  hint?: string;
  /**
   * The colour behind the field, so the label on the border cuts the line
   * cleanly. Default: the container's (`SurfaceContext`: `surface` on
   * screens, `surfaceLow` in sheets).
   */
  background?: ThemeColor;
  /**
   * Lines of room a `multiline` field shows before it grows, so a longer
   * placeholder or note isn't clipped (phone review step 6).
   */
  minLines?: number;
};

/** Height of the label on the border; the field leaves this much room above. */
const LABEL_LIFT = 10;

/**
 * Outlined field (design guide §3): radius 12, the label sits on the
 * border, a counter on the right when `maxLength` is set. Idle: 1.5 dp
 * `outline`; focused: 2 dp `onSurface`; error: 2 dp `error` and an icon
 * line under it with the way out.
 */
export function TextField({
  label,
  error,
  hint,
  editable = true,
  onFocus,
  onBlur,
  maxLength,
  value,
  background: backgroundProp,
  minLines,
  ...input
}: TextFieldProps) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  // Body lines (they grow with the font size) plus the vertical padding.
  const linesHeight =
    input.multiline && minLines
      ? Math.ceil(minLines * Type.body.lineHeight * fontScale) + 2 * Spacing.two
      : undefined;
  const container = useContext(SurfaceContext);
  const background = backgroundProp ?? container;
  const [focused, setFocused] = useState(false);
  const strong = focused || Boolean(error);
  const borderColor = error
    ? theme.error
    : focused
      ? theme.onSurface
      : theme.outline;
  const width = strong ? 2 : 1.5;
  return (
    <View style={styles.wrap}>
      <View
        style={[
          styles.box,
          { borderColor, borderWidth: width },
          editable ? null : { opacity: DISABLED_ALPHA },
        ]}
      >
        <TextInput
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          placeholderTextColor={theme.muted}
          cursorColor={theme.you}
          selectionColor={withAlpha(theme.you, 0.35)}
          editable={editable}
          maxLength={maxLength}
          value={value}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[
            styles.input,
            {
              color: theme.onSurface,
              // The wider border comes out of the padding: no jump.
              paddingHorizontal: Spacing.three - width,
            },
            linesHeight
              ? { minHeight: linesHeight, textAlignVertical: "top" }
              : null,
          ]}
          {...input}
        />
        {maxLength !== undefined ? (
          <ThemedText
            type="small"
            themeColor="muted"
            style={styles.count}
            accessibilityLabel={`${value?.length ?? 0} of ${maxLength} characters`}
          >
            {`${value?.length ?? 0} / ${maxLength}`}
          </ThemedText>
        ) : null}
        <View
          pointerEvents="none"
          style={[styles.label, { backgroundColor: theme[background] }]}
          importantForAccessibility="no-hide-descendants"
        >
          <ThemedText
            type="smallStrong"
            themeColor={error ? "error" : focused ? "onSurface" : "muted"}
            numberOfLines={1}
          >
            {label}
          </ThemedText>
        </View>
      </View>
      {error ? (
        <View style={styles.errorLine} accessibilityLiveRegion="polite">
          <Icon name="error" size={18} color="error" />
          <ThemedText type="small" themeColor="error" style={styles.flex}>
            {error}
          </ThemedText>
        </View>
      ) : hint ? (
        <ThemedText type="small" themeColor="muted">
          {hint}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.two, paddingTop: LABEL_LIFT },
  box: {
    borderRadius: Radius.field,
    flexDirection: "row",
    alignItems: "center",
    minHeight: 56,
  },
  input: {
    ...Type.body,
    flex: 1,
    minHeight: 52,
    paddingVertical: Spacing.two,
  },
  count: { paddingRight: Spacing.three },
  label: {
    position: "absolute",
    top: -LABEL_LIFT - 1,
    left: Spacing.twoHalf,
    maxWidth: "80%",
    paddingHorizontal: Spacing.one,
  },
  errorLine: {
    flexDirection: "row",
    gap: Spacing.two,
    alignItems: "flex-start",
  },
  flex: { flex: 1 },
});
