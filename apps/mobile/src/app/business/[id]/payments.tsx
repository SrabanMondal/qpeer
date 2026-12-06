import type { BusinessPaymentView } from "@qpeer/shared";
import { Stack, useLocalSearchParams } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
} from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { useBusiness, useBusinessPayments } from "@/lib/api";
import { formatRupees } from "@/lib/format";
import { useOffline } from "@/lib/network";
import { BusinessPaymentRow } from "@/screens/payment-list";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The owner's share at the top of the list, for a period the loaded rows
 * fully cover: the last 7 days once the list reaches that far back (or has
 * no older page), else since the oldest row shown.
 */
function shareTotal(
  items: readonly BusinessPaymentView[],
  complete: boolean,
  now: number,
): { label: string; paise: number } {
  const weekAgo = now - WEEK_MS;
  const oldest = items[items.length - 1]?.createdAt ?? now;
  if (complete || oldest <= weekAgo) {
    return {
      label: "Your share this week",
      paise: items
        .filter((p) => p.createdAt > weekAgo)
        .reduce((sum, p) => sum + p.businessSharePaise, 0),
    };
  }
  return {
    label: `Your share since ${formatDay(oldest)}`,
    paise: items.reduce((sum, p) => sum + p.businessSharePaise, 0),
  };
}

/** "2 Dec" */
function formatDay(ms: number): string {
  const d = new Date(ms);
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

/**
 * Owner: a business's payments with the net split from the ledger (PAY-11,
 * business side). Shares are after refunds; a forfeited fee keeps its split.
 * The owner's share for the period on top, then one two-line row each.
 */
export default function BusinessPaymentsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const businessId = id ?? "";
  const offline = useOffline();
  const business = useBusiness(businessId);
  const payments = useBusinessPayments(businessId);
  const items = payments.data?.pages.flatMap((p) => p.items) ?? [];

  let body: ReactNode;
  if (payments.isPending) {
    body = offline ? (
      <EmptyState
        icon="cloud_off"
        title="Payments need internet"
        message="They show as soon as you're online."
      />
    ) : (
      <LoadingState label="Loading payments…" />
    );
  } else if (payments.isError && items.length === 0) {
    body = (
      <ErrorState
        title="Could not load payments"
        error={payments.error}
        onRetry={() => payments.refetch()}
        retrying={payments.isFetching}
      />
    );
  } else if (items.length === 0) {
    body = (
      <EmptyState
        icon="receipt_long"
        title="No payments yet"
        message="Reservations, Priority Passes and Skip ahead payments for your queues show here, with your share."
      />
    );
  } else {
    const total = shareTotal(items, !payments.hasNextPage, Date.now());
    body = (
      <>
        <View style={styles.total}>
          <ThemedText type="overline" themeColor="muted">
            {total.label}
          </ThemedText>
          <ThemedText type="hero">{formatRupees(total.paise)}</ThemedText>
          <ThemedText type="small" themeColor="muted">
            After refunds. Walk-ins pay you directly, outside QPeer.
          </ThemedText>
        </View>
        <View>
          {items.map((p) => (
            <BusinessPaymentRow key={p.id} payment={p} />
          ))}
        </View>
        {payments.hasNextPage ? (
          <Button
            title="Show older payments"
            variant="outlined"
            loading={payments.isFetchingNextPage}
            onPress={() => void payments.fetchNextPage()}
            needsNetwork
          />
        ) : null}
      </>
    );
  }

  return (
    <Screen
      refreshing={payments.isRefetching}
      onRefresh={() => {
        void payments.refetch();
      }}
    >
      <Stack.Screen
        options={{
          title: business.data
            ? `Payments · ${business.data.name}`
            : "Payments",
        }}
      />
      {body}
    </Screen>
  );
}

const styles = StyleSheet.create({
  total: { gap: Spacing.one },
});
