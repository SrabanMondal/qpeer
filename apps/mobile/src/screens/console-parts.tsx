import {
  type ConsoleState,
  type ConsoleToken,
  waitRangeAt,
} from "@qpeer/shared";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, Icon, type IconName, TimeText } from "@/components/ui";
import { Radius, Spacing, Target } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { formatMinutes } from "@/lib/queue-format";

/** "#7" for a plain number, "P3" / "T1" for a pass or an urgent case. */
export function shownLabel(label: string): string {
  return /^\d/.test(label) ? `#${label}` : label;
}

/** How the person got their place, in staff words (guide §6). */
export function tokenKind(t: ConsoleToken): string {
  const lane = t.lane ?? t.cls;
  if (lane === "triage") return "Urgent case";
  if (lane === "priority") {
    if (t.series !== "P") return "Priority · upgraded";
    return t.checkedInAt != null
      ? "Priority Pass · checked in"
      : "Priority Pass";
  }
  if (t.method === "remote") return "Reserved from home";
  if (t.method === "staff") return "Added by staff";
  return "Walk-in";
}

/** "waiting 30 min" (or "just joined") from the join time. */
export function waitingFor(t: ConsoleToken, now: number): string {
  const min = Math.floor(Math.max(0, now - t.joinedAt) / 60_000);
  return min < 1 ? "just joined" : `waiting ${formatMinutes(min)}`;
}

/**
 * The two lines of a person in the console: their name (or how they came
 * when there is none) and a plain subline ("Walk-in · waiting 30 min",
 * "Priority Pass · checked in", "Reserved from home").
 */
export function tokenLines(
  t: ConsoleToken,
  now: number,
): { title: string; sub: string } {
  const kind = tokenKind(t);
  const lane = t.lane ?? t.cls;
  // Walk-ins and staff-added people show how long they've waited; passes
  // and reservations show how they came (console-calm).
  const timed = lane === "regular" && t.method !== "remote";
  const kept = t.carriedOver ? " · kept from last time" : "";
  if (!t.holderName) {
    return { title: kind, sub: `${waitingFor(t, now)}${kept}` };
  }
  return {
    title: t.holderName,
    sub: `${kind}${timed ? ` · ${waitingFor(t, now)}` : ""}${kept}`,
  };
}

/**
 * "about 1 h 10 min" for someone joining now, from the console's estimate
 * (aged to `now`); null when not known.
 */
export function joinWaitText(state: ConsoleState, now: number): string | null {
  const r = waitRangeAt(
    {
      waiting: state.counts.waiting,
      inService: state.counts.inService,
      waitLowMs: state.eta.waitLowMs,
      waitHighMs: state.eta.waitHighMs,
      updatedAt: state.updatedAt,
    },
    now,
  );
  if (!r) return null;
  const mid = Math.round((r.lowMs + r.highMs) / 2 / 60_000);
  return mid <= 0 ? "under a minute" : `about ${formatMinutes(mid)}`;
}

/** "15 waiting · joining now waits about 1 h 10 min". */
export function waitingLine(state: ConsoleState, now: number): string {
  const n = state.counts.waiting;
  if (n === 0) return "Nobody waiting";
  const wait = joinWaitText(state, now);
  return wait ? `${n} waiting · joining now waits ${wait}` : `${n} waiting`;
}

/** The token the server will call next (`nextCall`), else the list's head. */
export function nextToCall(
  state: ConsoleState,
): { label: string; lane: ConsoleToken["cls"] } | null {
  if (state.nextCall !== undefined) return state.nextCall ?? null;
  const head = state.waiting[0];
  return head ? { label: head.label, lane: head.lane ?? head.cls } : null;
}

/**
 * The Call button's words (guide §4.4): "Call #7", "Call P3 · Priority
 * Pass", "Call urgent case T1"; "Mark #6 served" when nobody waits but
 * someone is at the counter.
 */
export function callTitle(
  next: { label: string; lane: ConsoleToken["cls"] } | null,
  atCounter: ConsoleToken | undefined,
): string | null {
  if (next) {
    if (next.lane === "triage") return `Call urgent case ${next.label}`;
    if (next.lane === "priority") {
      return /^P/i.test(next.label)
        ? `Call ${next.label} · Priority Pass`
        : `Call ${shownLabel(next.label)} · Priority`;
    }
    return `Call ${shownLabel(next.label)}`;
  }
  if (atCounter) return `Mark ${shownLabel(atCounter.label)} served`;
  return null;
}

/**
 * Alert row of the console (guide §3): a `pausedSoft` panel, an icon, one
 * sentence (times with small AM/PM) and at most one action. Only when
 * something needs attention: a missed turn, someone late, the auto-close,
 * a pause, offline.
 */
export function ConsoleAlert({
  icon = "warning",
  title,
  message,
  actionLabel,
  actionA11y,
  onAction,
  actionDisabled = false,
}: {
  icon?: IconName;
  /** The bold start of the sentence. */
  title: string;
  /** The rest; may contain times ("since 1:02 PM"). */
  message?: string;
  actionLabel?: string;
  actionA11y?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.alert, { backgroundColor: theme.pausedSoft }]}>
      <Icon name={icon} size={22} color="paused" />
      <View style={styles.alertText} accessible>
        <TimeText type="body">
          {message ? `${title} ${message}` : title}
        </TimeText>
      </View>
      {actionLabel && onAction ? (
        <Button
          title={actionLabel}
          variant="outlined"
          onPress={onAction}
          disabled={actionDisabled}
          accessibilityLabel={actionA11y}
          style={{ backgroundColor: theme.surface }}
        />
      ) : null}
    </View>
  );
}

/** One person in a console list: label, name and subline, optional end. */
export function PersonRow({
  token,
  now,
  lead,
  trailing,
  sub,
}: {
  token: ConsoleToken;
  now: number;
  /** A small muted place number before the label (full list). */
  lead?: string;
  trailing?: ReactNode;
  /** Replaces the default subline. */
  sub?: string;
}) {
  const theme = useTheme();
  const lines = tokenLines(token, now);
  const subline = sub ?? lines.sub;
  return (
    <View style={[styles.row, { borderBottomColor: theme.outline }]}>
      <View
        style={styles.rowMain}
        accessible
        accessibilityLabel={`${lead ? `${lead}. ` : ""}${shownLabel(token.label)}, ${lines.title}, ${subline}`}
      >
        {lead ? (
          <ThemedText type="small" themeColor="muted" style={styles.lead}>
            {lead}
          </ThemedText>
        ) : null}
        <ThemedText type="count" style={styles.label}>
          {shownLabel(token.label)}
        </ThemedText>
        <View style={styles.flex}>
          <ThemedText type="body" numberOfLines={1}>
            {lines.title}
          </ThemedText>
          <TimeText type="small" themeColor="muted">
            {subline}
          </TimeText>
        </View>
      </View>
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  alert: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    borderRadius: Radius.alert,
    paddingVertical: Spacing.two,
    paddingLeft: Spacing.three,
    paddingRight: Spacing.two,
    minHeight: Target.primary,
  },
  alertText: { flex: 1, minWidth: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 60,
    borderBottomWidth: 1,
  },
  rowMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: Spacing.two,
  },
  lead: { width: 22, textAlign: "right" },
  label: { minWidth: 56 },
  flex: { flex: 1, minWidth: 0 },
});
