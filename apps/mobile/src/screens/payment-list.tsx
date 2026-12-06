import type { BusinessPaymentView, PaymentView } from "@qpeer/shared";
import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Badge, Icon, TimeText } from "@/components/ui";
import { RIPPLE_ALPHA, Spacing, Target } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { formatRupees } from "@/lib/format";
import { PAYMENT_KIND_LABELS, paymentStatus } from "@/lib/payment-format";
import { formatDateTime } from "@/lib/queue-format";

/**
 * One payment on the customer's list (PAY-11) as a plain list row with a
 * hairline under it: what
 * and where, the amount, when (small AM/PM) and its status. With a ticket
 * the whole row opens it (ripple and a chevron).
 */
export function PaymentRow({
  payment: p,
  onPress,
  showBusiness = true,
}: {
  payment: PaymentView;
  /** Opens the ticket this payment belongs to. */
  onPress?: () => void;
  showBusiness?: boolean;
}) {
  const theme = useTheme();
  const status = paymentStatus(p);
  const kind = PAYMENT_KIND_LABELS[p.kind];
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityHint={onPress ? "Opens the ticket" : undefined}
      android_ripple={
        onPress ? { color: theme.onSurface, alpha: RIPPLE_ALPHA } : undefined
      }
      style={[styles.row, { borderBottomColor: theme.outline }]}
    >
      <View style={styles.body}>
        <View style={styles.top}>
          <View style={styles.flex}>
            <ThemedText type="bodyStrong">{kind}</ThemedText>
            <ThemedText type="small" themeColor="muted">
              {showBusiness
                ? `${p.businessName} · ${p.queueName}`
                : p.queueName}
            </ThemedText>
          </View>
          <ThemedText type="bodyStrong" style={styles.amount}>
            {formatRupees(p.amountPaise)}
          </ThemedText>
        </View>
        <View style={styles.top}>
          <TimeText type="small" themeColor="muted" style={styles.flex}>
            {formatDateTime(p.createdAt)}
          </TimeText>
          <Badge label={status.label} tone={status.tone} />
        </View>
        {status.detail ? (
          <ThemedText type="small" themeColor="muted">
            {status.detail}
          </ThemedText>
        ) : null}
      </View>
      {onPress ? <Icon name="chevron_right" color="muted" /> : null}
    </Pressable>
  );
}

/**
 * One payment on the owner's list (PAY-11, business side), two lines:
 * what and which queue with the owner's share at the end; when, and its
 * state, with what the customer paid. A forfeited fee reads "Kept
 * (no-show)", not red: it is money the business keeps.
 */
export function BusinessPaymentRow({
  payment: p,
}: {
  payment: BusinessPaymentView;
}) {
  const theme = useTheme();
  const status = paymentStatus(p, { owner: true });
  const kind = PAYMENT_KIND_LABELS[p.kind];
  const when = formatDateTime(p.createdAt);
  const share = formatRupees(p.businessSharePaise);
  const paid = formatRupees(p.amountPaise);
  return (
    <View
      accessible
      accessibilityLabel={`${kind}, ${p.queueName}. Your share ${share} of ${paid}. ${when}. ${status.label}.`}
      style={[
        styles.row,
        styles.ownerRow,
        { borderBottomColor: theme.outline },
      ]}
    >
      <View style={styles.top}>
        <ThemedText type="bodyStrong" numberOfLines={1} style={styles.flex}>
          {kind}
          <ThemedText type="body" themeColor="muted">
            {` · ${p.queueName}`}
          </ThemedText>
        </ThemedText>
        <ThemedText type="bodyStrong" style={styles.amount}>
          {share}
        </ThemedText>
      </View>
      <View style={styles.top}>
        <TimeText
          type="small"
          themeColor="muted"
          numberOfLines={1}
          style={styles.flex}
        >
          {`${when} · ${status.label}`}
        </TimeText>
        <ThemedText type="small" themeColor="muted" style={styles.amount}>
          {`of ${paid}`}
        </ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ownerRow: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: Spacing.one,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    minHeight: Target.primary,
    paddingVertical: Spacing.twoHalf,
    borderBottomWidth: 1,
  },
  body: { flex: 1, gap: Spacing.one },
  top: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
  },
  flex: { flex: 1, gap: Spacing.half },
  amount: { fontVariant: ["tabular-nums"] },
});
