import type { LatLng, MapQueue } from "@qpeer/shared";
import { useRouter } from "expo-router";
import { type ReactNode, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, Icon, type IconName, Sheet } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import type { ActiveTicket } from "@/lib/active-ticket";
import { ApiError, useJoinQueue } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { openDirections } from "@/lib/directions";
import { formatRupees } from "@/lib/format";
import {
  type JoinProblem,
  joinErrorView,
  locationProblemView,
} from "@/lib/join-errors";
import { readJoinLocation, turnOnLocation } from "@/lib/join-location";
import { payHref } from "@/lib/pay-flow";
import { usePaymentsEnabled } from "@/lib/payments-switch";
import { askForAlertsAfterJoin } from "@/lib/push";
import { ticketTitle } from "@/lib/queue-format";
import { showToast } from "@/lib/toast";

/**
 * Joining a queue as a walk-in, shared by the business page (one tap on
 * Join) and the join screen (`q/[id]`, the QR and deep-link landing):
 * the GPS check, the join, its errors and their fixes (JON-04–07), and the
 * paid ways in ("Reserve or skip the line").
 */

export type JoinPhase = "idle" | "locating" | "joining";

/** "Checking your location…", "Joining…" while a join runs; null when idle. */
export function joinPhaseText(phase: JoinPhase): string | null {
  if (phase === "locating") return "Checking your location…";
  if (phase === "joining") return "Joining…";
  return null;
}

/** "Join when you're there, within 150 m. …" (the one place the radius is said). */
export function radiusHint(radiusM: number | null): string {
  return radiusM
    ? `Join when you're there, within ${radiusM} m. Your location is checked once and not stored.`
    : "Join when you're there. Your location is checked once and not stored.";
}

/**
 * One queue's join: `join()` checks the location once, joins and opens the
 * new ticket; `problem` says what went wrong, `fix` runs its way out.
 * `onConflict` refreshes what the screen shows after a 409 (the queue
 * closed, paused or filled up meanwhile); `replace` swaps the screen for
 * the ticket (the join screen) instead of pushing it (the business page).
 */
export function useJoinFlow(
  queueId: string,
  opts: { onConflict?: () => void; replace?: boolean } = {},
) {
  const router = useRouter();
  const uid = useAuth().user?.uid ?? null;
  const mutation = useJoinQueue(queueId);
  const [phase, setPhase] = useState<JoinPhase>("idle");
  const [problem, setProblem] = useState<JoinProblem | null>(null);
  const { onConflict, replace = false } = opts;

  const openTicket = (tokenId: string) => {
    const to = { pathname: "/token/[id]" as const, params: { id: tokenId } };
    if (replace) router.replace(to);
    else router.push(to);
  };

  const join = async () => {
    if (phase !== "idle" || !queueId) return;
    setProblem(null);
    setPhase("locating");
    try {
      const loc = await readJoinLocation();
      if (!loc.ok) {
        setProblem(locationProblemView(loc.problem));
        return;
      }
      setPhase("joining");
      const token = await mutation.mutateAsync(loc.body);
      // ALR-01/02: explain and ask for alerts once, then register the token.
      if (uid) await askForAlertsAfterJoin(uid, token.id);
      openTicket(token.id);
    } catch (e) {
      const view = joinErrorView(e);
      if (view.fix === "open_ticket" && view.tokenId) {
        showToast({ title: "You are already in this queue", tone: "info" });
        openTicket(view.tokenId);
        return;
      }
      setProblem(view);
      if (e instanceof ApiError && e.status === 409) onConflict?.();
    } finally {
      setPhase("idle");
    }
  };

  const fix = async (p: JoinProblem) => {
    switch (p.fix) {
      case "retry":
        await join();
        return;
      case "open_settings":
        await Linking.openSettings();
        return;
      case "turn_on_location":
        if (await turnOnLocation()) await join();
        return;
      case "open_ticket":
        if (p.tokenId) openTicket(p.tokenId);
        return;
      default:
        return;
    }
  };

  return { phase, busy: phase !== "idle", problem, join, fix };
}

// ---------- the paid ways in ----------

/** The paid ways a queue offers. */
export type Ways = {
  /** Reserve from home is on, with its price when known. */
  reserve: { feePaise: number | null } | null;
  priority: boolean;
};

/** No paid way in (payments off, pilot 2026-12-07). */
export const NO_WAYS: Ways = { reserve: null, priority: false };

/** The ways a screen offers: none while payments are off. */
export function usePaidWays(ways: Ways | null): Ways | null {
  const payments = usePaymentsEnabled();
  return ways && !payments ? NO_WAYS : ways;
}

/**
 * The paid ways of a queue from the map payload (the only place reserve
 * prices are public). `mapQueue` undefined: this phone has not seen the
 * place on the map; `trustUnknown` then still offers reserving while open
 * (older servers send no fee), else not.
 */
export function waysOf(
  q: { open: boolean; priorityEnabled: boolean },
  mapQueue: MapQueue | undefined,
  trustUnknown: boolean,
): Ways {
  const fee = mapQueue?.reserveFeePaise;
  const known = mapQueue !== undefined;
  const reserve =
    q.open && fee !== null && (known || trustUnknown)
      ? { feePaise: fee === undefined ? null : fee }
      : null;
  const priority =
    q.priorityEnabled &&
    (mapQueue?.priorityFeePaise === undefined ||
      mapQueue.priorityFeePaise !== null);
  return { reserve, priority };
}

/**
 * Too far away (phone review 2026-12-06): what the person can do from
 * where they are, as the primary action: "Reserve from home · ₹20" when
 * reserving is on, else "Directions". Null when neither is possible.
 */
export function useFarAction(p: {
  queueId: string;
  ways: Ways | null;
  location: LatLng | null;
  placeName: string;
}): { title: string; icon: IconName; onPress: () => void } | null {
  const router = useRouter();
  const payments = usePaymentsEnabled();
  const reserve = payments ? p.ways?.reserve : null;
  if (reserve) {
    return {
      title:
        reserve.feePaise !== null
          ? `Reserve from home · ${formatRupees(reserve.feePaise)}`
          : "Reserve from home",
      icon: "event_available",
      onPress: () =>
        router.push(payHref({ kind: "reservation", queueId: p.queueId })),
    };
  }
  const at = p.location;
  if (at) {
    return {
      title: "Directions",
      icon: "directions",
      onPress: () => openDirections(at.lat, at.lng, p.placeName),
    };
  }
  return null;
}

/**
 * The join actions: "Join" (or "Try again" after a problem it can retry);
 * too far away, the far action first and "Try again" as a text action
 * under it. `size` large in the pinned bar, medium (outlined) in a row.
 */
export function JoinActions({
  flow,
  far,
  disabled,
  inRow = false,
  accessibilityLabel,
}: {
  flow: ReturnType<typeof useJoinFlow>;
  far: ReturnType<typeof useFarAction>;
  disabled: boolean;
  inRow?: boolean;
  accessibilityLabel: string;
}) {
  const { problem } = flow;
  if (problem?.tooFar && far) {
    return (
      <View style={inRow ? styles.rowActions : styles.barActions}>
        <Button
          title={far.title}
          icon={far.icon}
          size={inRow ? "medium" : "large"}
          variant={inRow ? "outlined" : "ink"}
          onPress={far.onPress}
          needsNetwork={far.icon !== "directions"}
        />
        <Button
          title="Try again"
          variant="link"
          flush={inRow}
          loading={flow.busy}
          disabled={disabled}
          onPress={() => void flow.join()}
          accessibilityLabel={`Try joining again. ${accessibilityLabel}`}
        />
      </View>
    );
  }
  return (
    <Button
      title={problem?.fix === "retry" ? "Try again" : "Join"}
      size={inRow ? "medium" : "large"}
      variant={inRow ? "outlined" : "ink"}
      onPress={() => void flow.join()}
      loading={flow.busy}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
    />
  );
}

// ---------- already in this line ----------

/** "You're in this line · #4" (or the booked pass) instead of the wait. */
export function heldText(t: ActiveTicket): string {
  return t.summary.state === "BOOKED"
    ? "You have a Priority Pass here"
    : `You're in this line · ${ticketTitle(t.summary)}`;
}

/**
 * The person already holds a live ticket in this queue (phone review
 * 2026-12-06): one green line in place of Join's words.
 */
export function HeldLine({ ticket }: { ticket: ActiveTicket }) {
  return (
    <View style={styles.held}>
      <Icon name="confirmation_number" size={20} color="you" filled />
      <ThemedText type="bodyStrong" themeColor="you" style={styles.heldText}>
        {heldText(ticket)}
      </ThemedText>
    </View>
  );
}

/** "Open ticket" (or "Open pass"): routes to the ticket the person holds. */
export function OpenTicketButton({
  ticket,
  inRow = false,
}: {
  ticket: ActiveTicket;
  inRow?: boolean;
}) {
  const router = useRouter();
  return (
    <Button
      title={ticket.summary.state === "BOOKED" ? "Open pass" : "Open ticket"}
      size={inRow ? "medium" : "large"}
      variant={inRow ? "outlined" : "ink"}
      onPress={() =>
        router.push({ pathname: "/token/[id]", params: { id: ticket.id } })
      }
    />
  );
}

/** One way in, in the sheet: icon, bold name and price, plain words, an action. */
function Way({
  icon,
  title,
  text,
  children,
}: {
  icon: IconName;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.way, { borderTopColor: theme.outline }]}>
      <Icon name={icon} size={22} color="muted" />
      <View style={styles.wayText}>
        <ThemedText type="bodyStrong">{title}</ThemedText>
        <ThemedText type="body" themeColor="muted">
          {text}
        </ThemedText>
        {children}
      </View>
    </View>
  );
}

/**
 * The paid ways in, one tap behind "Reserve or skip the line" (owner
 * decision 2026-11-15): walking in (free), Reserve from home and the
 * Priority Pass with their prices and availability, in plain words.
 * Prices and refund rules show again on the pay screen before any payment.
 */
export function WaysSheet({
  visible,
  queue,
  ways,
  onClose,
}: {
  visible: boolean;
  queue: {
    id: string;
    name: string;
    priorityFeePaise: number | null;
    soldOut: boolean;
  } | null;
  ways: Ways | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const { user } = useAuth();
  const guest = !user || user.isAnonymous;
  const reserveFee = ways?.reserve?.feePaise ?? null;
  const priorityFee = ways?.priority ? (queue?.priorityFeePaise ?? null) : null;
  return (
    <Sheet
      visible={visible}
      onDismiss={onClose}
      title="Reserve or skip the line"
    >
      {queue && ways ? (
        <View>
          <ThemedText type="body" themeColor="muted" style={styles.sheetSub}>
            {queue.name}
          </ThemedText>
          <Way
            icon="directions_walk"
            title="Walk in · free"
            text="Go there and tap Join, or scan the QR code at the counter."
          />
          {ways.reserve ? (
            <Way
              icon="event_available"
              title={
                reserveFee !== null
                  ? `Reserve from home · ${formatRupees(reserveFee)}`
                  : "Reserve from home"
              }
              text="Hold a place now and come when we alert you. You see the refund rules before you pay."
            >
              <View style={styles.wayAction}>
                <Button
                  title={
                    reserveFee !== null
                      ? `Reserve · ${formatRupees(reserveFee)}`
                      : "Reserve from home"
                  }
                  variant="outlined"
                  onPress={() => {
                    onClose();
                    router.push(
                      payHref({ kind: "reservation", queueId: queue.id }),
                    );
                  }}
                  accessibilityLabel={`Reserve a place in ${queue.name} from home`}
                  needsNetwork
                />
              </View>
            </Way>
          ) : null}
          {priorityFee !== null ? (
            <Way
              icon="bolt"
              title={`Priority Pass · ${formatRupees(priorityFee)}`}
              text="Be served sooner. Pass holders are called between regular customers."
            >
              <View style={styles.wayAction}>
                {queue.soldOut ? (
                  <ThemedText type="bodyStrong" themeColor="muted">
                    Sold out for today
                  </ThemedText>
                ) : (
                  <Button
                    title={
                      guest
                        ? "Sign in to buy a Priority Pass"
                        : `Buy Priority Pass · ${formatRupees(priorityFee)}`
                    }
                    variant="outlined"
                    onPress={() => {
                      onClose();
                      router.push(
                        guest
                          ? "/sign-in"
                          : payHref({ kind: "priority", queueId: queue.id }),
                      );
                    }}
                    needsNetwork
                  />
                )}
              </View>
            </Way>
          ) : null}
          {guest ? (
            <ThemedText type="small" themeColor="muted" style={styles.sheetSub}>
              Reserving and Priority Passes need a sign-in.
            </ThemedText>
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  barActions: { gap: Spacing.one },
  rowActions: { alignItems: "flex-start", gap: Spacing.one },
  sheetSub: { marginBottom: Spacing.two },
  way: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 14,
    paddingVertical: Spacing.three,
    borderTopWidth: 1,
  },
  wayText: { flex: 1, minWidth: 0, gap: Spacing.half },
  wayAction: { alignItems: "flex-start", marginTop: Spacing.two },
  held: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  heldText: { flexShrink: 1 },
});
