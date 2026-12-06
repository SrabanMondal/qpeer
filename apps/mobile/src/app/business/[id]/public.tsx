import {
  type MapQueue,
  openLook,
  type QueueView,
  statsSummary,
} from "@qpeer/shared";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { type ReactNode, useState } from "react";
import { StyleSheet, View } from "react-native";

import { PriorityChip } from "@/components/priority-chip";
import { StatusLine } from "@/components/status-line";
import { ThemedText } from "@/components/themed-text";
import {
  Button,
  ErrorState,
  Icon,
  type IconName,
  LoadingState,
  NoteRow,
  Screen,
  Sheet,
  TimeText,
} from "@/components/ui";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useBusiness } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { openDirections } from "@/lib/directions";
import { categoryLabel, formatRupees } from "@/lib/format";
import { payHref } from "@/lib/pay-flow";
import { formatOpening, queueStatusParts } from "@/lib/place-format";
import { usePlace } from "@/lib/places";
import { useNow } from "@/lib/queue-format";

/** "within 150 m of the counter" (the walk-in GPS check, JON-04). */
function radiusText(m: number): string {
  return `within ${m} m`;
}

/** The paid ways a queue offers, from the map payload when this phone has it. */
type Ways = {
  /** Reserve from home is on (and its price when known). */
  reserve: { feePaise: number | null } | null;
  priority: boolean;
};

function waysOf(q: QueueView, mapQueue: MapQueue | undefined): Ways {
  const open = q.live?.status === "open";
  // Older servers don't send the fee: then reserving shows while open, as before.
  const fee = mapQueue?.reserveFeePaise;
  const reserve =
    open && fee !== null ? { feePaise: fee === undefined ? null : fee } : null;
  const priority =
    q.priority?.enabled === true &&
    (mapQueue?.priorityFeePaise === undefined ||
      mapQueue.priorityFeePaise !== null);
  return { reserve, priority };
}

/**
 * Public business page (MAP-05, design guide §4.5 commerce-light): what it
 * is, where, today's hours, each queue with its wait and Join, the walk-in
 * radius, and the paid ways one tap behind "Reserve or skip the line"
 * (owner decision 2026-11-15). The customer view; owners have
 * `business/[id]` (index).
 */
export default function PublicBusinessScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const business = useBusiness(id ?? "");
  const place = usePlace(id ?? "");
  const now = useNow(true, 30_000);
  const { user } = useAuth();
  const guest = !user || user.isAnonymous;
  // The queue whose "Reserve or skip the line" sheet is (or was last) open;
  // kept while the sheet slides away.
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  if (!business.data) {
    return (
      <Screen>
        <Stack.Screen options={{ title: place?.name ?? "" }} />
        {business.isError ? (
          <ErrorState
            title="Could not load this place"
            error={business.error}
            onRetry={() => void business.refetch()}
            retrying={business.isFetching}
          />
        ) : (
          <LoadingState />
        )}
      </Screen>
    );
  }

  const b = business.data;
  const queues = b.queues.filter((q) => q.status === "active");
  const mapQueue = (q: QueueView) => place?.queues.find((m) => m.id === q.id);
  // B16: the queues decide (same rule as the map pin), the hours inform.
  const open = queues.filter((q) => q.live && q.live.status !== "closed");
  const bizStatus =
    open.length === 0
      ? "closed"
      : open.every((q) => q.live?.status === "paused")
        ? "paused"
        : "open";
  const look = openLook(bizStatus, b.isOpenNow);
  const opensAt = bizStatus === "closed" ? (place?.opensAt ?? null) : null;
  const stats = b.stats ?? null;
  const summary = stats ? statsSummary(stats) : null;
  const sheetQueue = queues.find((q) => q.id === sheetFor) ?? null;
  // With one queue its Join is the page's one action, in the pinned bar.
  const single = queues.length === 1 ? queues[0] : null;
  const singleOpen = single?.live?.status === "open";
  // One walk-in radius for the page when every queue has the same one.
  const radii = new Set(
    queues
      .map((q) => mapQueue(q)?.joinRadiusM)
      .filter((r): r is number => r !== undefined),
  );
  const radius =
    radii.size === 1 && queues.every((q) => mapQueue(q)?.joinRadiusM)
      ? [...radii][0]
      : null;

  const join = (q: QueueView) =>
    router.push({ pathname: "/q/[id]", params: { id: q.id } });

  return (
    <Screen
      refreshing={business.isRefetching}
      onRefresh={() => {
        void business.refetch();
      }}
      contentStyle={styles.content}
      bottomHint={
        !single
          ? undefined
          : singleOpen
            ? radius
              ? `Join when you're there, ${radiusText(radius)}.`
              : undefined
            : single.live?.status === "paused"
              ? "The queue is paused. Joining opens again when it restarts."
              : "Joining opens when the queue opens."
      }
      bottomBar={
        single ? (
          <Button
            title="Join"
            size="large"
            onPress={() => join(single)}
            disabled={!singleOpen}
            accessibilityLabel={`Join ${single.name} at ${b.name}`}
          />
        ) : undefined
      }
    >
      <Stack.Screen options={{ title: "" }} />

      <View style={styles.head}>
        <ThemedText type="overline" themeColor="muted">
          {categoryLabel(b.category)}
        </ThemedText>
        <ThemedText type="question" accessibilityRole="header">
          {b.name}
        </ThemedText>
        {b.address ? (
          <ThemedText type="body" themeColor="muted">
            {b.address}
          </ThemedText>
        ) : null}
      </View>

      <View style={styles.facts}>
        <NoteRow
          icon="schedule"
          title={
            <TimeText type="bodyStrong">
              {b.todayHours.ranges.length > 0
                ? `Today ${b.todayHours.text}`
                : "Closed today"}
            </TimeText>
          }
        >
          <TimeText type="body" themeColor="muted">
            {opensAt
              ? `${look.label} · opens ${formatOpening(opensAt, now)}`
              : look.label}
          </TimeText>
        </NoteRow>
        {b.location ? (
          <View style={styles.start}>
            <Button
              title="Directions"
              variant="outlined"
              icon="directions"
              onPress={() => {
                if (b.location) {
                  openDirections(b.location.lat, b.location.lng, b.name);
                }
              }}
              accessibilityLabel={`Directions to ${b.name}`}
            />
          </View>
        ) : null}
      </View>

      <View>
        <ThemedText
          type="overline"
          themeColor="muted"
          accessibilityRole="header"
          style={styles.overline}
        >
          {queues.length === 1 ? "Queue" : `Queues · ${queues.length}`}
        </ThemedText>
        {queues.length === 0 ? (
          <ThemedText type="body" themeColor="muted">
            No queue is running here right now. Check again later.
          </ThemedText>
        ) : (
          queues.map((q) => {
            const m = mapQueue(q);
            const ways = waysOf(q, m);
            return (
              <QueueRow
                key={q.id}
                queue={q}
                withinHours={b.isOpenNow}
                now={now}
                radius={radius === null ? (m?.joinRadiusM ?? null) : null}
                onJoin={single ? undefined : () => join(q)}
                onWays={
                  ways.reserve || ways.priority
                    ? () => {
                        setSheetFor(q.id);
                        setSheetOpen(true);
                      }
                    : undefined
                }
              />
            );
          })
        )}
      </View>

      <NoteRow
        icon="my_location"
        title={
          radius
            ? `Walk in and join ${radiusText(radius)}`
            : "Walk in and join at the place"
        }
        message="Your location is checked once when you join. It isn't stored."
      />

      {stats && summary && summary.parts.length > 0 ? (
        <View style={[styles.panel, { backgroundColor: theme.surfaceLow }]}>
          <ThemedText type="overline" themeColor="muted">
            Last 4 weeks
          </ThemedText>
          <ThemedText type="bodyStrong">{summary.parts.join(" · ")}</ThemedText>
          <ThemedText type="small" themeColor="muted">
            {summary.basis.charAt(0).toUpperCase() + summary.basis.slice(1)}.
          </ThemedText>
        </View>
      ) : null}

      <WaysSheet
        visible={sheetOpen && sheetQueue !== null}
        queue={sheetQueue}
        ways={sheetQueue ? waysOf(sheetQueue, mapQueue(sheetQueue)) : null}
        guest={guest}
        onClose={() => setSheetOpen(false)}
        onReserve={(q) => {
          setSheetOpen(false);
          router.push(payHref({ kind: "reservation", queueId: q.id }));
        }}
        onPriority={(q) => {
          setSheetOpen(false);
          router.push(
            guest ? "/sign-in" : payHref({ kind: "priority", queueId: q.id }),
          );
        }}
      />
    </Screen>
  );
}

/**
 * One queue (design guide §4.5): its name, the status line with the wait,
 * Join (outlined; the pinned bar holds it on a one-queue page), and the
 * "Reserve or skip the line" link when it has paid ways.
 */
function QueueRow({
  queue: q,
  withinHours,
  now,
  radius,
  onJoin,
  onWays,
}: {
  queue: QueueView;
  withinHours: boolean;
  now: number;
  /** This queue's own walk-in radius, when queues differ. */
  radius: number | null;
  onJoin?: () => void;
  onWays?: () => void;
}) {
  const theme = useTheme();
  const open = q.live?.status === "open";
  return (
    <View style={[styles.queue, { borderBottomColor: theme.outline }]}>
      <View style={styles.queueTop}>
        <View style={styles.flex}>
          <ThemedText type="title">{q.name}</ThemedText>
          <StatusLine
            parts={queueStatusParts(q.live, withinHours, now)}
            type="body"
          />
          {radius ? (
            <ThemedText type="small" themeColor="muted">
              {`Walk in and join ${radiusText(radius)}`}
            </ThemedText>
          ) : null}
        </View>
        {onJoin && open ? (
          <Button
            title="Join"
            variant="outlined"
            onPress={onJoin}
            accessibilityLabel={`Join ${q.name}`}
          />
        ) : null}
      </View>
      <PriorityChip priority={q.priority} />
      {onWays ? (
        <View style={styles.start}>
          <Button
            title="Reserve or skip the line"
            variant="link"
            flush
            onPress={onWays}
            accessibilityLabel={`Reserve or skip the line in ${q.name}`}
          />
        </View>
      ) : null}
    </View>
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
 * Priority Pass with their prices and availability. Prices and refund rules
 * show again on the pay screen before any payment.
 */
function WaysSheet({
  visible,
  queue: q,
  ways,
  guest,
  onClose,
  onReserve,
  onPriority,
}: {
  visible: boolean;
  queue: QueueView | null;
  ways: Ways | null;
  guest: boolean;
  onClose: () => void;
  onReserve: (q: QueueView) => void;
  onPriority: (q: QueueView) => void;
}) {
  const priority = ways?.priority && q?.priority?.enabled ? q.priority : null;
  const soldOut = q?.live?.priority?.soldOut === true;
  const reserveFee = ways?.reserve?.feePaise ?? null;
  return (
    <Sheet
      visible={visible}
      onDismiss={onClose}
      title="Reserve or skip the line"
    >
      {q && ways ? (
        <View>
          <ThemedText type="body" themeColor="muted" style={styles.sheetSub}>
            {q.name}
          </ThemedText>
          <Way
            icon="directions_walk"
            title="Walk in · free"
            text="Go there and tap Join, or scan the QR code at the counter. Qpeer checks once that you're there."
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
                  onPress={() => onReserve(q)}
                  accessibilityLabel={`Reserve a place in ${q.name} from home`}
                  needsNetwork
                />
              </View>
            </Way>
          ) : null}
          {priority ? (
            <Way
              icon="bolt"
              title={`Priority Pass · ${formatRupees(priority.feePaise)}`}
              text={`Be called sooner: the staff call 1 pass holder for every ${priority.perRegular} regular ${priority.perRegular === 1 ? "customer" : "customers"}.`}
            >
              <View style={styles.wayAction}>
                {soldOut ? (
                  <ThemedText type="bodyStrong" themeColor="muted">
                    Sold out for today
                  </ThemedText>
                ) : (
                  <Button
                    title={
                      guest
                        ? "Sign in to buy a Priority Pass"
                        : `Buy Priority Pass · ${formatRupees(priority.feePaise)}`
                    }
                    variant="outlined"
                    onPress={() => onPriority(q)}
                    needsNetwork
                  />
                )}
              </View>
            </Way>
          ) : null}
          {guest ? (
            <ThemedText type="small" themeColor="muted" style={styles.sheetSub}>
              Reserving and Priority Passes need a phone or Google sign-in.
            </ThemedText>
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  // Side margin 20 (design guide §2); Screen sets 16 with paddingLeft/Right.
  content: {
    paddingLeft: Spacing.side,
    paddingRight: Spacing.side,
    gap: Spacing.four,
  },
  head: { gap: Spacing.one },
  facts: { gap: Spacing.twoHalf },
  start: { alignItems: "flex-start" },
  overline: { marginBottom: Spacing.one },
  flex: { flex: 1, minWidth: 0, gap: Spacing.half },
  queue: {
    gap: Spacing.two,
    paddingVertical: Spacing.three,
    borderBottomWidth: 1,
  },
  queueTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
  },
  panel: {
    borderRadius: Radius.panel,
    padding: Spacing.three,
    gap: Spacing.one,
  },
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
});
