import { useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Icon, TimeText } from "@/components/ui";
import { Radius, RIPPLE_ALPHA, Spacing, Target } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import type { ActiveTicket } from "@/lib/active-ticket";
import { formatTimeRange, tokenStatusBadge } from "@/lib/queue-format";

/** "15 before you", "1 before you", "you're next". */
function before(n: number, high?: number | null): string {
  if (high != null && high > n) return `${n}–${high} before you`;
  return n === 0 ? "you're next" : `${n} before you`;
}

/** The two lines of the banner for the ticket's state. */
export function bannerLines(t: ActiveTicket): { title: string; sub: string } {
  const v = t.view;
  const place = t.summary.businessName;
  if (!v) {
    return {
      title: `${place} · ${t.summary.queueName}`,
      sub: tokenStatusBadge(t.summary).label,
    };
  }
  switch (v.state) {
    case "BOOKED":
      return {
        title: `Priority Pass · ${place}`,
        sub: "Check in when you arrive",
      };
    case "CALLED":
    case "GRACE":
      return {
        title: "It's your turn",
        sub: v.counter
          ? `Counter ${v.counter} · ${place}`
          : `${place} · go now`,
      };
    case "MISSED":
      return {
        title: `${place} · you missed your turn`,
        sub: v.rejoinAvailable
          ? "Tap I'm here when you're back"
          : "Open the ticket to see what to do",
      };
    default:
      break;
  }
  if (v.queueStatus === "paused") {
    return { title: `${place} · paused`, sub: "Your place is kept" };
  }
  if (v.queueStatus === "closed") {
    return { title: `${place} · closed for now`, sub: "Your number is kept" };
  }
  return {
    title: `${place} · ${before(v.peopleAhead, v.peopleAheadHigh)}`,
    sub:
      v.etaLowMs !== null && v.etaHighMs !== null
        ? `Likely ${formatTimeRange(v.etaLowMs, v.etaHighMs)}`
        : v.queueName,
  };
}

/**
 * Home's ticket banner (design guide §4.2): the ticket the person already
 * has, one tap from Home. `youSoft` panel, the number in green, two lines,
 * a chevron.
 */
export function TicketBanner({ ticket }: { ticket: ActiveTicket }) {
  const router = useRouter();
  const theme = useTheme();
  const { title, sub } = bannerLines(ticket);
  const booked = ticket.view?.state === "BOOKED";
  return (
    <Pressable
      onPress={() =>
        router.push({ pathname: "/token/[id]", params: { id: ticket.id } })
      }
      accessibilityRole="button"
      accessibilityLabel={`Your ticket ${booked ? "" : `number ${ticket.summary.label}`}. ${title}. ${sub}`}
      accessibilityHint="Opens your ticket"
      android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
      style={[styles.banner, { backgroundColor: theme.youSoft }]}
    >
      {booked ? (
        <Icon name="confirmation_number" size={26} color="you" />
      ) : (
        <ThemedText type="count" themeColor="you" style={styles.number}>
          {`#${ticket.summary.label}`}
        </ThemedText>
      )}
      <View style={styles.text}>
        <ThemedText type="bodyStrong" numberOfLines={2}>
          {title}
        </ThemedText>
        <TimeText type="small" themeColor="muted" numberOfLines={1}>
          {sub}
        </TimeText>
      </View>
      <Icon name="chevron_right" size={24} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    minHeight: Target.primary,
    borderRadius: Radius.alert,
    overflow: "hidden",
    paddingVertical: Spacing.twoHalf,
    paddingLeft: Spacing.three,
    paddingRight: Spacing.twoHalf,
  },
  number: { minWidth: 40 },
  text: { flex: 1, minWidth: 0 },
});
