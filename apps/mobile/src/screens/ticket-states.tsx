import type { TokenView } from "@qpeer/shared";
import { type ReactNode, useState } from "react";
import { StyleSheet, View } from "react-native";

import { QueueLine } from "@/components/queue-line";
import { ThemedText } from "@/components/themed-text";
import { Icon, IconButton, type IconName, TimeText } from "@/components/ui";
import { FontFamily, Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
  formatClock,
  formatCountdown,
  formatDateTime,
  formatMinutes,
  formatTimeRange,
  formatWaitRange,
} from "@/lib/queue-format";
import type { JoinPlace } from "@/lib/storage";
import { showToast } from "@/lib/toast";

/** Near the front (design guide §4.1): 3 or fewer people before you. */
export const NEAR = 3;

/** How the customer ticket reads in each state (design guide §4.1). */
export type TicketLook =
  | "booked"
  | "far"
  | "near"
  | "paused"
  | "closed"
  | "called"
  | "missed"
  | "done"
  | "ended";

export function ticketLook(t: TokenView): TicketLook {
  switch (t.state) {
    case "BOOKED":
      return "booked";
    case "CALLED":
    case "GRACE":
      return "called";
    case "MISSED":
      return "missed";
    case "SERVED":
      return "done";
    case "WAITING":
      if (t.queueStatus === "paused") return "paused";
      if (t.queueStatus === "closed") return "closed";
      return t.peopleAhead <= NEAR ? "near" : "far";
    default:
      return "ended";
  }
}

/** "2 people before you", "1 person before you", "You're next". */
function peopleBefore(low: number, high?: number | null): string {
  if (high != null && high > low) return `${low}–${high} people before you`;
  if (low === 0) return "You're next";
  return low === 1 ? "1 person before you" : `${low} people before you`;
}

/** True when the hero says the count ("3–5 people before you"), not the time. */
export function heroSaysCount(t: TokenView): boolean {
  const look = ticketLook(t);
  return (
    look === "near" ||
    (look === "far" && (t.etaLowMs === null || t.etaHighMs === null))
  );
}

/**
 * The line under the hero, with a small (i) when the answer is a range:
 * why it is a range is one tap away instead of a long sentence (phone
 * review 2026-12-06). The button keeps its 48 dp target but takes no
 * extra height.
 */
function SubLine({ text, ranged }: { text: string; ranged: boolean }) {
  return (
    <View style={styles.subRow}>
      <TimeText type="body" themeColor="muted" style={styles.subText}>
        {text}
      </TimeText>
      {ranged ? (
        <View style={styles.info}>
          <IconButton
            icon="info"
            accessibilityLabel="Why is this a range?"
            onPress={() =>
              showToast({
                title: "Why a range",
                message: "People with a Priority Pass may check in before you.",
              })
            }
          />
        </View>
      ) : null}
    </View>
  );
}

/** The overline + hero + line under it: the answer to "when is my turn?". */
export function WaitingHead({ t, now }: { t: TokenView; now: number }) {
  const look = ticketLook(t);
  const theme = useTheme();
  const ranged = t.peopleAheadHigh != null && t.peopleAheadHigh > t.peopleAhead;
  const eta =
    t.etaLowMs !== null && t.etaHighMs !== null
      ? { low: t.etaLowMs, high: t.etaHighMs }
      : null;

  if (look === "paused" || look === "closed") {
    const paused = look === "paused";
    return (
      <View style={styles.head}>
        <View
          style={[
            styles.chip,
            { backgroundColor: paused ? theme.pausedSoft : theme.surfaceLow },
          ]}
        >
          <Icon
            name={paused ? "pause" : "door_front"}
            size={18}
            color={paused ? "paused" : "muted"}
            filled
          />
          <ThemedText
            type="smallStrong"
            themeColor={paused ? "paused" : "muted"}
          >
            {paused ? "Paused" : "Closed for now"}
          </ThemedText>
        </View>
        <ThemedText
          type="heroLong"
          accessibilityRole="header"
          style={styles.gapTop}
        >
          {paused ? "Your place is kept" : "Your number is kept"}
        </ThemedText>
        <ThemedText type="body" themeColor="muted">
          {paused
            ? `${t.businessName} paused the queue. Times will show again when it restarts.`
            : `You go first when it opens again${t.expiresAt ? `, if that is before ${formatDateTime(t.expiresAt)}` : ""}.`}
        </ThemedText>
      </View>
    );
  }

  if (look === "near" || !eta) {
    return (
      <View style={styles.head}>
        <ThemedText type="overline" themeColor="you">
          {look === "near" ? "Almost your turn" : "Your turn"}
        </ThemedText>
        {/* One line on a 360 dp phone: the words shrink to fit. */}
        <ThemedText
          type="heroLong"
          accessibilityRole="header"
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.6}
        >
          {peopleBefore(t.peopleAhead, t.peopleAheadHigh)}
        </ThemedText>
        {eta ? (
          <SubLine
            text={`likely ${formatTimeRange(eta.low, eta.high)}`}
            ranged={ranged}
          />
        ) : ranged ? (
          <SubLine text="The count can change a little." ranged />
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.head}>
      <ThemedText type="overline" themeColor="muted">
        Your turn, likely
      </ThemedText>
      <TimeText
        type="hero"
        accessibilityRole="header"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
      >
        {formatTimeRange(eta.low, eta.high)}
      </TimeText>
      <SubLine
        text={`${formatWaitRange(eta.low - now, eta.high - now)} from now`}
        ranged={ranged}
      />
    </View>
  );
}

/** The line for a waiting or missed ticket, with "Moved up N". */
export function TicketLine({
  t,
  place,
}: {
  t: TokenView;
  place: JoinPlace | undefined;
}) {
  const look = ticketLook(t);
  const moved = place ? place.before - t.peopleAhead : null;
  return (
    <QueueLine
      seed={t.id}
      before={look === "missed" ? 0 : t.peopleAhead}
      beforeHigh={look === "missed" ? null : t.peopleAheadHigh}
      nowServing={t.nowServing}
      // The hero already says the count: the picture doesn't repeat it.
      hideCount={heroSaysCount(t)}
      movedUp={moved}
      joinedAtText={place ? formatClock(place.at) : null}
      rejoined={place?.rejoined}
      paused={look === "paused"}
      closed={look === "closed"}
      missed={look === "missed"}
    />
  );
}

/** Overline + hero + sub for the states without the time answer. */
export function StateHead({
  overline,
  overlineColor = "muted",
  title,
  message,
}: {
  overline: string;
  overlineColor?: "muted" | "paused" | "you" | "error";
  title: string;
  message?: string | null;
}) {
  return (
    <View style={styles.head}>
      <TimeText type="overline" themeColor={overlineColor}>
        {overline}
      </TimeText>
      <ThemedText type="heroLong" accessibilityRole="header">
        {title}
      </ThemedText>
      {message ? (
        <TimeText type="body" themeColor="muted">
          {message}
        </TimeText>
      ) : null}
    </View>
  );
}

/** MISSED: what happened and the way back. */
export function missedText(
  t: TokenView,
  now: number,
): {
  title: string;
  message: string;
} {
  const until = t.rejoinUntil ?? null;
  if (t.rejoinAvailable === false) {
    return {
      title: "You missed your turn",
      message: t.rejoined
        ? "This ticket already rejoined once, so it can't rejoin again. Ask the staff if you need help."
        : "The queue is closed, so this ticket can't rejoin. You can join again when it opens.",
    };
  }
  return {
    title: "You missed your turn",
    message:
      until === null
        ? "When you're here, tap I'm here. You go back in a little behind the front. You can rejoin once."
        : now > until
          ? "When you're here, tap I'm here. You'll rejoin at the end of the line."
          : `Tap I'm here by ${formatClock(until)} to go back in a little behind the front. After that you rejoin at the end of the line. You can rejoin once.`,
  };
}

/** Text of an ended ticket (left, cancelled, expired, closed). */
export function endedText(t: TokenView): {
  icon: IconName;
  overline: string;
  title: string;
  message: string;
} {
  const at = t.endedAt !== null ? ` · ${formatClock(t.endedAt)}` : "";
  switch (t.state) {
    case "LEFT":
      return {
        icon: "logout",
        overline: `Left${at}`,
        title: "You left the queue",
        message: "Your place was given up. You can join again any time.",
      };
    case "CANCELLED":
      return {
        icon: "cancel",
        overline: `Cancelled${at}`,
        title: t.cls === "priority" ? "Pass cancelled" : "Ticket cancelled",
        message: t.paid
          ? "Any refund shows in Profile, My payments."
          : "You can join again any time.",
      };
    default:
      if (t.endReason === "closed") {
        return {
          icon: "event_busy",
          overline: `Ended${at}`,
          title: "The queue closed for the day",
          message: t.paid
            ? "If you were not seen, the fee is refunded automatically. You can join again when it opens."
            : "You can join again when it opens.",
        };
      }
      if (t.endReason === "validity") {
        return {
          icon: "event_busy",
          overline: `Ended${at}`,
          title:
            t.cls === "priority" && t.checkedInAt == null
              ? "This pass ended before check-in"
              : "This ticket's time ran out",
          message:
            "It was valid for a set time that has now passed. You can join again.",
        };
      }
      // Second miss, or a missed turn never rejoined (QUE-24).
      return {
        icon: "event_busy",
        overline: `Ended${at}`,
        title: t.rejoined ? "Your turn passed again" : "This ticket has ended",
        message: t.rejoined
          ? "You missed your turn after rejoining, so this ticket has ended. You're welcome to join again."
          : "Your turn passed and the time to come back ran out. You're welcome to join again.",
      };
  }
}

/**
 * "You waited 1 h 14 min with ticket #22." for the done moment. The title
 * ("You've been seen") already says it ended, so no "The ticket is closed"
 * (phone review step 6).
 */
export function waitedText(t: TokenView): string {
  const end = t.calledAt ?? t.endedAt;
  return end !== null
    ? `You waited ${formatMinutes((end - t.joinedAt) / 60_000)} with ticket #${t.label}.`
    : `Ticket #${t.label}.`;
}

/**
 * The called moment's words on the flood (design guide §4.1): "IT'S YOUR
 * TURN / Counter 2 / Go now and show #22 · M4T9". While late (GRACE): the
 * draining "Come within m:ss left" bar and the rejoin rule.
 */
export function CalledBody({
  t,
  now,
  here = false,
}: {
  t: TokenView;
  now: number;
  /** The phone is already at the place: "Show … at the counter". */
  here?: boolean;
}) {
  const theme = useTheme();
  const grace = t.state === "GRACE";
  const ends = t.graceEndsAt ?? t.graceUntil;
  const left = grace && ends !== null ? Math.max(0, ends - now) : 0;
  // The full length of the grace time isn't in the ticket: the bar starts
  // full at the most time left seen on this screen.
  const [total, setTotal] = useState(left);
  if (left > total) setTotal(left);
  const share = total > 0 ? Math.min(1, left / total) : 0;
  const show = t.checkCode ? `#${t.label} · ${t.checkCode}` : `#${t.label}`;
  return (
    <>
      <ThemedText type="overline" themeColor="onFlood">
        {grace ? "Your turn · you're late" : "It's your turn"}
      </ThemedText>
      <ThemedText
        type={t.counter !== null ? "heroNumber" : "hero"}
        themeColor="onFlood"
        accessibilityRole="header"
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {t.counter !== null ? `Counter ${t.counter}` : "Go in now"}
      </ThemedText>
      <ThemedText type="title" themeColor="onFlood" style={styles.regular}>
        {here ? "Show " : "Go now and show "}
        <ThemedText type="title" themeColor="onFlood">
          {show}
        </ThemedText>
        {here ? " at the counter" : ""}
      </ThemedText>
      {grace ? (
        <View
          style={styles.drainBlock}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={`Come within ${Math.ceil(left / 60_000)} minutes`}
          accessibilityValue={{
            min: 0,
            max: 100,
            now: Math.round(share * 100),
          }}
        >
          <View style={styles.drainRow}>
            <ThemedText type="bodyStrong" themeColor="onFlood">
              Come within
            </ThemedText>
            <ThemedText type="bodyStrong" themeColor="onFlood">
              {left > 0 ? `${formatCountdown(left)} left` : "Now"}
            </ThemedText>
          </View>
          <View style={[styles.track, { backgroundColor: theme.floodTrack }]}>
            <View
              style={[
                styles.fillBar,
                { backgroundColor: theme.onFlood, width: `${share * 100}%` },
              ]}
            />
          </View>
          <ThemedText type="small" themeColor="onFlood">
            {`If you're late, you can rejoin once with "I'm here".`}
          </ThemedText>
        </View>
      ) : null}
    </>
  );
}

/** A small muted line (valid until, kept from yesterday, refund). */
export function SmallLine({ children }: { children: string }) {
  return (
    <TimeText type="small" themeColor="muted">
      {children}
    </TimeText>
  );
}

/** Groups content with the gaps of the ticket layout. */
export function Group({ children }: { children: ReactNode }) {
  return <View style={styles.group}>{children}</View>;
}

const styles = StyleSheet.create({
  head: { gap: Spacing.one },
  subRow: { flexDirection: "row", alignItems: "center" },
  subText: { flexShrink: 1 },
  // 48 dp target, 22 dp of layout: the target overlaps the gaps around it.
  info: { marginVertical: -13, marginLeft: -Spacing.one },
  gapTop: { marginTop: Spacing.two },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: Spacing.one + 2,
    minHeight: 32,
    paddingHorizontal: Spacing.twoHalf,
    borderRadius: Radius.full,
  },
  regular: { fontFamily: FontFamily.regular },
  drainBlock: { gap: Spacing.two, marginTop: Spacing.four },
  drainRow: { flexDirection: "row", justifyContent: "space-between" },
  track: { height: 8, borderRadius: 4, overflow: "hidden" },
  fillBar: { height: 8, borderRadius: 4 },
  group: { gap: Spacing.two },
});
