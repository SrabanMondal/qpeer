import {
  type EarningsDay,
  type EarningsEvent,
  type EarningsResponse,
  earningsWeeks,
  splitPaise,
} from "@qpeer/shared";
import { type Href, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  InfoRow,
  LoadingState,
} from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { formatRupees } from "@/lib/format";
import {
  dayLabel,
  eventTitle,
  shortDate,
  signedRupees,
} from "@/lib/insights-format";
import { formatDateTime } from "@/lib/queue-format";
import { InsightSection, UnitText } from "@/screens/insights/charts";

/** Totals per day (7 days) or per week (28 days): your share of the total. */
function Periods({ days, range }: { days: EarningsDay[]; range: number }) {
  const rows =
    range === 7
      ? days.map((d) => ({ key: d.date, label: dayLabel(d), t: d }))
      : earningsWeeks(days).map((w, i) => ({
          key: String(w.weekStart),
          label: `Week of ${shortDate(days[i * 7]?.date ?? "")}`,
          t: w.totals,
        }));
  return (
    <InsightSection
      title={range === 7 ? "By day" : "By week"}
      sub="Your share of what was paid"
    >
      <View>
        {rows.map((r) => (
          <InfoRow
            key={r.key}
            label={r.label}
            value={
              r.t.captures + r.t.refunds + r.t.forfeits === 0
                ? "—"
                : `${formatRupees(r.t.businessSharePaise)} of ${formatRupees(r.t.netPaise)}`
            }
          />
        ))}
      </View>
    </InsightSection>
  );
}

function EventRow({ e, pct }: { e: EarningsEvent; pct: number }) {
  const theme = useTheme();
  return (
    <View style={[styles.event, { borderBottomColor: theme.outline }]}>
      <View style={styles.flex}>
        <ThemedText type="body">{eventTitle(e)}</ThemedText>
        <ThemedText type="small" themeColor="muted">
          {`${e.queueName} · ${formatDateTime(e.at)}`}
        </ThemedText>
        <ThemedText type="small" themeColor="muted">
          {e.kind === "forfeit"
            ? `You keep your ${formatRupees(splitPaise(e.paymentAmountPaise, pct).business)} share`
            : `Your share ${signedRupees(e.businessSharePaise)}`}
        </ThemedText>
      </View>
      {e.kind === "forfeit" ? (
        <Badge label="Kept" tone="warning" />
      ) : (
        <ThemedText
          type="bodyStrong"
          themeColor={e.amountPaise < 0 ? "error" : "onSurface"}
          style={styles.amount}
        >
          {signedRupees(e.amountPaise)}
        </ThemedText>
      )}
    </View>
  );
}

/**
 * INS-07 Earnings (owner): your share as the hero, how it splits, totals
 * by day or week, and the money in and out. The full payment history
 * stays on the Payments screen; this links to it.
 */
export function EarningsSection({
  businessId,
  range,
  pages,
  isPending,
  error,
  onRetry,
  retrying,
  hasNextPage,
  fetchingNext,
  onMore,
}: {
  businessId: string;
  range: number;
  pages: EarningsResponse[] | null;
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
  retrying: boolean;
  hasNextPage: boolean;
  fetchingNext: boolean;
  onMore: () => void;
}) {
  const router = useRouter();
  const first = pages?.[0] ?? null;
  const openPayments = () =>
    router.push(`/business/${encodeURIComponent(businessId)}/payments` as Href);

  let body: ReactNode;
  if (!first) {
    body = isPending ? (
      <LoadingState label="Loading earnings…" />
    ) : (
      <ErrorState
        title="Could not load earnings"
        error={error}
        onRetry={onRetry}
        retrying={retrying}
      />
    );
  } else if (!first.hasData) {
    body = (
      <EmptyState
        icon="payments"
        title="No earnings yet"
        message="Paid reservations and Priority Passes show here with your share. Walk-ins pay you directly, outside Qpeer."
      />
    );
  } else {
    const t = first.totals;
    const items = (pages ?? []).flatMap((p) => p.items);
    body = (
      <>
        <View
          style={styles.hero}
          accessible
          accessibilityLabel={`Your share: ${formatRupees(t.businessSharePaise)}`}
        >
          <ThemedText type="small" themeColor="muted">
            Your share
          </ThemedText>
          <UnitText value={formatRupees(t.businessSharePaise)} type="hero" />
        </View>
        <View>
          <InfoRow label="Fees paid" value={formatRupees(t.capturedPaise)} />
          <InfoRow
            label={`Refunds (${t.refunds})`}
            value={
              t.refundedPaise > 0 ? `−${formatRupees(t.refundedPaise)}` : "₹0"
            }
          />
          <InfoRow
            label="Qpeer share"
            value={formatRupees(t.platformSharePaise)}
          />
          <InfoRow
            label={`Fees kept when they didn't come (${t.forfeits})`}
            value={formatRupees(t.forfeitedPaise)}
          />
        </View>
        <ThemedText type="small" themeColor="muted">
          {`You keep ${first.businessSharePct}% of each fee, after refunds. Test mode: no real money moves.`}
        </ThemedText>
        <Periods days={first.days} range={range} />
        <InsightSection title="Money in and out">
          {items.length === 0 ? (
            <ThemedText type="body" themeColor="muted">
              Nothing in this period.
            </ThemedText>
          ) : (
            <View>
              {items.map((e) => (
                <EventRow key={e.id} e={e} pct={first.businessSharePct} />
              ))}
            </View>
          )}
          {hasNextPage ? (
            <Button
              title="Show older"
              variant="outlined"
              loading={fetchingNext}
              onPress={onMore}
              needsNetwork
            />
          ) : null}
        </InsightSection>
      </>
    );
  }

  return (
    <InsightSection title="Earnings">
      {body}
      <Button
        title="All payments"
        icon="receipt_long"
        variant="outlined"
        onPress={openPayments}
      />
    </InsightSection>
  );
}

const styles = StyleSheet.create({
  hero: { gap: Spacing.half },
  amount: { fontVariant: ["tabular-nums"] },
  event: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    paddingVertical: Spacing.twoHalf,
    borderBottomWidth: 1,
  },
  flex: { flex: 1, gap: Spacing.half },
});
