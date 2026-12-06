import type { TokenSummary } from "@qpeer/shared";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { StarRow } from "@/components/star-row";
import { ThemedText } from "@/components/themed-text";
import { IconButton, TimeText } from "@/components/ui";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useMyTokens } from "@/lib/api";
import { formatClock, formatDateTime } from "@/lib/queue-format";
import { useStored } from "@/lib/storage";

/** "Seen today at 11:48 AM", "Seen yesterday at 6:10 PM", "Seen Mon 1 Dec, 5:30 PM". */
export function seenText(at: number, now = Date.now()): string {
  const day = (ms: number) => new Date(ms).toDateString();
  if (day(at) === day(now)) return `Seen today at ${formatClock(at)}`;
  if (day(at) === day(now - 24 * 3_600_000)) {
    return `Seen yesterday at ${formatClock(at)}`;
  }
  return `Seen ${formatDateTime(at)}`;
}

/** A served ticket that can still be rated (newest first from the server). */
export function canRateNow(t: TokenSummary, now = Date.now()): boolean {
  return t.state === "SERVED" && t.rateUntil != null && t.rateUntil > now;
}

/**
 * The ticket Home asks about (Step 6): the newest served visit that can
 * still be rated (3 days) and whose card wasn't closed.
 */
export function usePendingRating(): {
  ticket: TokenSummary | null;
  dismiss: (t: TokenSummary) => void;
} {
  const recent = useMyTokens("recent");
  const closed = useStored("rateDismissed");
  const now = Date.now();
  const ticket =
    (closed.ready &&
      recent.data?.items.find(
        (t) => canRateNow(t, now) && !closed.value?.[t.id],
      )) ||
    null;
  return {
    ticket,
    dismiss: (t) => {
      // Keep only cards still inside their window, plus this one.
      const kept = Object.fromEntries(
        Object.entries(closed.value ?? {}).filter(([, until]) => until > now),
      );
      closed.set({ ...kept, [t.id]: t.rateUntil ?? now });
    },
  };
}

/**
 * Home's "Rate your visit to <place>" card (mockup step6 b): the visit,
 * five stars, and a close button. A star opens the ticket's Done screen
 * with that many stars set, where the service is asked and Submit sends.
 */
export function RateCard({
  ticket: t,
  onDismiss,
}: {
  ticket: TokenSummary;
  onDismiss: () => void;
}) {
  const theme = useTheme();
  const router = useRouter();
  const seenAt = t.endedAt ?? t.calledAt ?? t.joinedAt;
  return (
    <View style={[styles.card, { backgroundColor: theme.surfaceLow }]}>
      <View style={styles.top}>
        <View style={styles.text}>
          <ThemedText type="bodyStrong" accessibilityRole="header">
            {`Rate your visit to ${t.businessName}`}
          </ThemedText>
          <TimeText type="small" themeColor="muted">
            {seenText(seenAt)}
          </TimeText>
        </View>
        <IconButton
          icon="close"
          onPress={onDismiss}
          accessibilityLabel="Close, don't ask about this visit here"
          color="onSurface"
        />
      </View>
      <StarRow
        small
        value={0}
        label={`Your visit to ${t.businessName}`}
        onChange={(n) =>
          router.push({
            pathname: "/token/[id]",
            params: { id: t.id, stars: String(n) },
          })
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.alert,
    paddingTop: Spacing.twoHalf,
    paddingBottom: Spacing.two,
    paddingLeft: Spacing.three,
    paddingRight: Spacing.one,
    gap: Spacing.one,
  },
  top: { flexDirection: "row", alignItems: "flex-start", gap: Spacing.two },
  text: { flex: 1, paddingTop: Spacing.one },
});
