import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Radius, RIPPLE_ALPHA, Spacing, Target } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/** "M4T9" → "M 4 T 9", so screen readers say each character. */
function spell(code: string): string {
  return code.split("").join(" ");
}

/**
 * Ticket stub (design guide §3): a dashed box with "TICKET #22", "CHECK
 * CODE M4T9" letter-spaced and "Show at the counter". With `onPress` the
 * stub opens the ticket's QR code (it works offline).
 */
export function TicketStub({
  label,
  checkCode,
  title = "Ticket",
  note = "Show at\nthe counter",
  onPress,
  accessibilityHint,
}: {
  /** "#22", "P3", "Priority Pass". */
  label: string;
  checkCode?: string | null;
  title?: string;
  note?: string;
  onPress?: () => void;
  accessibilityHint?: string;
}) {
  const theme = useTheme();
  const spoken = `${title} ${label}.${checkCode ? ` Check code ${spell(checkCode)}.` : ""} ${note.replace("\n", " ")}.`;
  const body = (
    <>
      <View>
        <ThemedText type="overline" themeColor="muted">
          {title}
        </ThemedText>
        <ThemedText type="ticketNumber">{label}</ThemedText>
      </View>
      {checkCode ? (
        <View style={styles.flex}>
          <ThemedText type="overline" themeColor="muted">
            Check code
          </ThemedText>
          <ThemedText type="title" style={styles.code} selectable>
            {checkCode}
          </ThemedText>
        </View>
      ) : (
        <View style={styles.flex} />
      )}
      <ThemedText type="small" themeColor="muted" style={styles.note}>
        {note}
      </ThemedText>
    </>
  );
  const style = [styles.stub, { borderColor: theme.outline }];
  return onPress ? (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint={accessibilityHint}
      android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
      style={style}
    >
      {body}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={spoken} style={style}>
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  stub: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.three,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderRadius: Radius.field,
    paddingVertical: Spacing.twoHalf,
    paddingHorizontal: Spacing.three,
    minHeight: Target.min,
    overflow: "hidden",
  },
  code: { letterSpacing: 20 * 0.18 },
  flex: { flex: 1 },
  note: { textAlign: "right" },
});
