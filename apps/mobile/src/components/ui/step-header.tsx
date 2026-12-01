import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/**
 * Step header of a setup flow (design guide §3): segment bars, "STEP n OF
 * 3" and the one question of the screen, with an optional line under it.
 */
export function StepHeader({
  step,
  of = 3,
  question,
  sub,
}: {
  step: number;
  of?: number;
  question: string;
  sub?: string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.wrap}>
      <View
        style={styles.bars}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
      >
        {Array.from({ length: of }, (_, i) => (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed count
            key={i}
            style={[
              styles.bar,
              {
                backgroundColor: i < step ? theme.onSurface : theme.outline,
              },
            ]}
          />
        ))}
      </View>
      <ThemedText type="overline" themeColor="muted">
        {`Step ${step} of ${of}`}
      </ThemedText>
      <ThemedText type="question" accessibilityRole="header">
        {question}
      </ThemedText>
      {sub ? (
        <ThemedText type="body" themeColor="muted">
          {sub}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.two },
  bars: { flexDirection: "row", gap: 6, marginBottom: Spacing.half },
  bar: { flex: 1, height: 4, borderRadius: Radius.full },
});
