import { type QueueLiveSummary, waitRangeAt } from "@qpeer/shared";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, Icon } from "@/components/ui";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/lib/auth";
import { formatRupees } from "@/lib/format";
import { payHref } from "@/lib/pay-flow";
import { aboutWait } from "@/lib/place-format";

/**
 * PRI-02 entry on the join screen: a soft panel with "Priority Pass · ₹X",
 * what it does in plain words, and "Buy Priority Pass · ₹X" (outlined: the
 * free Join is the screen's one ink pill). A guest signs in first; "Sold
 * out for today" when the daily cap is reached. The honest preview and the
 * rules come on the pay screen, before any payment.
 */
export function PriorityBuyCard({
  queueId,
  feePaise,
  soldOut,
  live,
  now,
}: {
  queueId: string;
  feePaise: number;
  soldOut: boolean;
  live: QueueLiveSummary | null;
  now: number;
}) {
  const router = useRouter();
  const theme = useTheme();
  const { user } = useAuth();
  const guest = !user || user.isAnonymous;
  const p = live?.priority;
  const range =
    live && live.status !== "closed" && p
      ? waitRangeAt(
          {
            waiting: p.waiting,
            waitLowMs: p.waitLowMs,
            waitHighMs: p.waitHighMs,
            updatedAt: live.updatedAt,
          },
          now,
        )
      : null;
  return (
    <View style={[styles.panel, { backgroundColor: theme.surfaceLow }]}>
      <View style={styles.head}>
        <Icon name="bolt" size={22} />
        <ThemedText type="bodyStrong" style={styles.flex}>
          {`Priority Pass · ${formatRupees(feePaise)}`}
        </ThemedText>
      </View>
      <ThemedText type="body" themeColor="muted">
        {range
          ? `Pass holders wait ${aboutWait(range.lowMs, range.highMs)} right now. Buy from anywhere and check in when you arrive.`
          : "Buy from anywhere and check in when you arrive to join the priority lane."}
      </ThemedText>
      {soldOut ? (
        <ThemedText type="bodyStrong" themeColor="muted">
          Sold out for today
        </ThemedText>
      ) : guest ? (
        <>
          <View style={styles.action}>
            <Button
              title="Sign in to buy a pass"
              variant="outlined"
              icon="login"
              onPress={() => router.push("/sign-in")}
              style={{ backgroundColor: theme.surface }}
            />
          </View>
          <ThemedText type="small" themeColor="muted">
            A pass is tied to your account, so it needs a phone or Google
            sign-in.
          </ThemedText>
        </>
      ) : (
        <View style={styles.action}>
          <Button
            title={`Buy Priority Pass · ${formatRupees(feePaise)}`}
            variant="outlined"
            onPress={() => router.push(payHref({ kind: "priority", queueId }))}
            style={{ backgroundColor: theme.surface }}
            needsNetwork
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: Radius.panel,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  head: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  flex: { flex: 1 },
  action: { alignItems: "flex-start", marginTop: Spacing.one },
});
