import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, Icon } from "@/components/ui";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import type { JoinProblem } from "@/lib/join-errors";

/**
 * What went wrong and the one fix the app can offer (join, check-in,
 * "I'm here", payments). `retry` is left to the screen's main button.
 * An `errorSoft` panel with an icon and words (design guide §2: colour
 * never alone), so it sits next to what failed.
 */
export function ProblemCard({
  problem,
  onFix,
}: {
  problem: JoinProblem;
  onFix: (p: JoinProblem) => void;
}) {
  const theme = useTheme();
  const fix =
    problem.fix === "open_settings"
      ? { title: "Open settings", icon: "settings" as const }
      : problem.fix === "turn_on_location"
        ? { title: "Turn on location", icon: "my_location" as const }
        : problem.fix === "open_ticket"
          ? { title: "Open my ticket", icon: "confirmation_number" as const }
          : problem.fix === "sign_in"
            ? { title: "Sign in", icon: "login" as const }
            : null;
  return (
    <View
      style={[styles.panel, { backgroundColor: theme.errorSoft }]}
      accessibilityRole="alert"
    >
      <View style={styles.head}>
        <Icon name="error" size={22} color="error" />
        <ThemedText type="bodyStrong" themeColor="error" style={styles.flex}>
          {problem.title}
        </ThemedText>
      </View>
      <ThemedText type="body">{problem.message}</ThemedText>
      {problem.support ? (
        <ThemedText type="small" themeColor="muted" selectable>
          {problem.support}
        </ThemedText>
      ) : null}
      {fix ? (
        <View style={styles.action}>
          <Button
            title={fix.title}
            variant="outlined"
            icon={fix.icon}
            onPress={() => onFix(problem)}
            style={{ backgroundColor: theme.surface }}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: Radius.alert,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  head: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  flex: { flex: 1 },
  action: { alignItems: "flex-start", marginTop: Spacing.one },
});
