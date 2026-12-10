import {
  type BusinessView,
  businessShownWait,
  type CrowdInfo,
  liveQueueRows,
  type MapBusiness,
  openLook,
  priorityLaneLabel,
  type QueueView,
  summarizeQueues,
  summaryWait,
  waitText,
} from "@qpeer/shared";
import { Stack, useIsFocused, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { shownCrowd, WaitLevelLine } from "@/components/crowd-tag";
import { ProblemCard } from "@/components/problem-card";
import { StatusLine } from "@/components/status-line";
import { ThemedText } from "@/components/themed-text";
import {
  Button,
  ErrorState,
  LoadingState,
  NoteRow,
  Screen,
  TimeText,
} from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { type ActiveTicket, useHeldTickets } from "@/lib/active-ticket";
import { useBusiness } from "@/lib/api";
import { openDirections } from "@/lib/directions";
import { categoryLabel } from "@/lib/format";
import { OFFLINE_ACTION_TEXT, useOffline } from "@/lib/network";
import { usePaymentsEnabled } from "@/lib/payments-switch";
import { formatOpening, queueStatusParts } from "@/lib/place-format";
import { usePlace } from "@/lib/places";
import { useNow } from "@/lib/queue-format";
import {
  HeldLine,
  JoinActions,
  joinPhaseText,
  NO_WAYS,
  OpenTicketButton,
  radiusHint,
  useFarAction,
  useJoinFlow,
  type Ways,
  WaysSheet,
  waysOf,
} from "@/screens/join-flow";
import { BusinessNoteBlock, RatingsPanel } from "@/screens/ratings-panel";

/**
 * Public business page (MAP-05, design guide §4.5 commerce-light): what it
 * is, where, today's hours, each queue with its wait and Join, and the paid
 * ways one tap behind "Reserve or skip the line" (owner decision
 * 2026-11-15). Join joins right here, in one tap (same GPS check, errors
 * and paid ways as the join screen, phone review 2026-12-06). The customer
 * view; owners have `business/[id]` (index).
 */
export default function PublicBusinessScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const focused = useIsFocused();
  const business = useBusiness(id ?? "", { live: focused });
  const place = usePlace(id ?? "");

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

  return (
    <BusinessPage
      b={business.data}
      place={place}
      refreshing={business.isRefetching}
      refresh={() => void business.refetch()}
    />
  );
}

/** The paid ways of a business-page queue (map prices; older servers: shown while open). */
function queueWays(
  q: QueueView,
  place: MapBusiness | undefined,
  payments: boolean,
): Ways {
  // Pilot: no paid way in while payments are off.
  if (!payments) return NO_WAYS;
  return waysOf(
    {
      open: q.live?.status === "open",
      priorityEnabled: q.priority?.enabled === true,
    },
    place?.queues.find((m) => m.id === q.id),
    true,
  );
}

function BusinessPage({
  b,
  place,
  refreshing,
  refresh,
}: {
  b: BusinessView;
  place: MapBusiness | undefined;
  refreshing: boolean;
  refresh: () => void;
}) {
  const now = useNow(true, 30_000);
  const offline = useOffline();
  // The queue whose "Reserve or skip the line" sheet is (or was last) open;
  // kept while the sheet slides away.
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const queues = b.queues.filter((q) => q.status === "active");
  const radiusOf = (q: QueueView) =>
    place?.queues.find((m) => m.id === q.id)?.joinRadiusM ?? null;
  // With one queue its Join is the page's one action, in the pinned bar.
  const single = queues.length === 1 ? queues[0] : null;
  const singleOpen = single?.live?.status === "open";
  // Back from a ticket: a queue the person is already in offers its ticket.
  const held = useHeldTickets();
  const singleHeld = single ? held.get(single.id) : undefined;
  const flow = useJoinFlow(single?.id ?? "", { onConflict: refresh });
  const payments = usePaymentsEnabled();
  const singleWays = single ? queueWays(single, place, payments) : null;
  const far = useFarAction({
    queueId: single?.id ?? "",
    ways: singleWays,
    location: b.location,
    placeName: b.name,
  });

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
  const closedToday = b.todayHours.ranges.length === 0;
  // The quiet line under the hours: open after hours says only that;
  // "Closed today" isn't followed by "Closed now".
  const hoursSub =
    look.kind === "open_after_hours"
      ? "After usual hours"
      : look.kind === "closed" && closedToday
        ? opensAt
          ? `Opens ${formatOpening(opensAt, now)}`
          : null
        : opensAt
          ? `${look.label} · opens ${formatOpening(opensAt, now)}`
          : look.label;
  // RT1: lanes shown apart next to "Priority lane on · 1 in N".
  const pass = payments
    ? (queues.find((q) => q.priority?.enabled)?.priority ?? null)
    : null;
  const priorityLane = pass ? priorityLaneLabel(pass) : null;
  const sheetQueue = queues.find((q) => q.id === sheetFor) ?? null;
  // One walk-in radius for the page when every queue has the same one.
  const radii = new Set(queues.map(radiusOf));
  const sameRadius = radii.size === 1;
  const sharedRadius = sameRadius ? [...radii][0] : null;
  const openWays = (q: QueueView) => {
    setSheetFor(q.id);
    setSheetOpen(true);
  };
  // Crowd chain (2026-12-10): the place's shown wait, as on its map pin.
  const crowd = shownCrowd(b.crowd, now);
  const rows = liveQueueRows(b.queues);
  const placeWait = { queues: rows, summary: summarizeQueues(rows), crowd };
  const shown = businessShownWait(placeWait, now);

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={refresh}
      contentStyle={styles.content}
      // The walk-in radius is said once, here above Join (phone review
      // 2026-12-06).
      bottomHint={
        !single || singleHeld
          ? undefined
          : (joinPhaseText(flow.phase) ??
            (offline
              ? OFFLINE_ACTION_TEXT
              : singleOpen
                ? radiusHint(radiusOf(single))
                : single.live?.status === "paused"
                  ? "The queue is paused. Joining opens again when it restarts."
                  : "Joining opens when the queue opens."))
      }
      bottomBar={
        singleHeld ? (
          <OpenTicketButton ticket={singleHeld} />
        ) : single ? (
          <JoinActions
            flow={flow}
            far={far}
            disabled={!singleOpen || offline}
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
        {/* Crowd chain: "~32 min wait · Packed", then "estimated from
            crowd · ~24 here · updated 1 min ago". */}
        <WaitLevelLine
          shown={shown}
          queueText={waitText(summaryWait(placeWait), now) ?? ""}
          crowd={crowd}
          now={now}
        />
      </View>

      <View style={styles.facts}>
        <NoteRow
          icon="schedule"
          title={
            <TimeText type="bodyStrong">
              {/* Open outside its hours: "Open now", never "Closed today"
                  beside it (phone review 2026-12-06). */}
              {look.kind === "open_after_hours"
                ? "Open now"
                : closedToday
                  ? "Closed today"
                  : `Today ${b.todayHours.text}`}
            </TimeText>
          }
        >
          {hoursSub ? (
            <TimeText type="body" themeColor="muted">
              {hoursSub}
            </TimeText>
          ) : null}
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
        ) : single ? (
          <QueueInfo
            queue={single}
            withinHours={b.isOpenNow}
            now={now}
            crowd={crowd}
            held={singleHeld}
            onWays={
              !singleHeld &&
              singleWays &&
              (singleWays.reserve || singleWays.priority)
                ? () => openWays(single)
                : undefined
            }
          />
        ) : (
          queues.map((q) => {
            const ways = queueWays(q, place, payments);
            const mine = held.get(q.id);
            return (
              <JoinRow
                key={q.id}
                queue={q}
                business={b}
                held={mine}
                ways={ways}
                withinHours={b.isOpenNow}
                now={now}
                crowd={crowd}
                // Each row says its own radius only when they differ.
                radius={sameRadius ? null : radiusOf(q)}
                onConflict={refresh}
                onWays={
                  !mine && (ways.reserve || ways.priority)
                    ? () => openWays(q)
                    : undefined
                }
              />
            );
          })
        )}
        {!single && queues.length > 0 && sameRadius ? (
          <ThemedText type="small" themeColor="muted" style={styles.note}>
            {radiusHint(sharedRadius)}
          </ThemedText>
        ) : null}
      </View>

      {single && !singleHeld && flow.problem ? (
        <ProblemCard problem={flow.problem} onFix={(p) => void flow.fix(p)} />
      ) : null}

      {/* Step 6: verified ratings split by lane, then the business's note. */}
      <RatingsPanel ratings={b.ratings} priorityLane={priorityLane} />
      <BusinessNoteBlock businessName={b.name} note={b.note} />

      <WaysSheet
        visible={sheetOpen && sheetQueue !== null}
        queue={
          sheetQueue
            ? {
                id: sheetQueue.id,
                name: sheetQueue.name,
                priorityFeePaise: sheetQueue.priority?.enabled
                  ? sheetQueue.priority.feePaise
                  : null,
                soldOut: sheetQueue.live?.priority?.soldOut === true,
              }
            : null
        }
        ways={sheetQueue ? queueWays(sheetQueue, place, payments) : null}
        onClose={() => setSheetOpen(false)}
      />
    </Screen>
  );
}

/** The one queue of a one-queue page: its name, its wait, the paid ways link. */
function QueueInfo({
  queue: q,
  withinHours,
  now,
  crowd,
  held,
  onWays,
}: {
  queue: QueueView;
  withinHours: boolean;
  now: number;
  /** The place's fresh crowd: a longer crowd wait is the wait said here. */
  crowd: CrowdInfo | null;
  /** The live ticket the person holds here, if any. */
  held?: ActiveTicket;
  onWays?: () => void;
}) {
  return (
    <View style={styles.queue}>
      <ThemedText type="title">{q.name}</ThemedText>
      <StatusLine
        parts={queueStatusParts(q.live, withinHours, now, crowd)}
        type="body"
      />
      {held ? <HeldLine ticket={held} /> : null}
      {onWays ? <WaysLink name={q.name} onPress={onWays} /> : null}
    </View>
  );
}

function WaysLink({ name, onPress }: { name: string; onPress: () => void }) {
  return (
    <View style={styles.start}>
      <Button
        title="Reserve or skip the line"
        variant="link"
        flush
        onPress={onPress}
        accessibilityLabel={`Reserve or skip the line in ${name}`}
      />
    </View>
  );
}

/**
 * One queue of a several-queue page (design guide §4.5): its name, the
 * status line with the wait, and Join (outlined), which joins it right
 * here; what went wrong shows under the row with its way out.
 */
function JoinRow({
  queue: q,
  business: b,
  held,
  ways,
  withinHours,
  now,
  crowd,
  radius,
  onConflict,
  onWays,
}: {
  queue: QueueView;
  business: BusinessView;
  /** The live ticket the person holds here: "Open ticket" instead of Join. */
  held?: ActiveTicket;
  ways: Ways;
  withinHours: boolean;
  now: number;
  /** The place's fresh crowd: a longer crowd wait is the wait said here. */
  crowd: CrowdInfo | null;
  /** This queue's own walk-in radius, when queues differ. */
  radius: number | null;
  onConflict: () => void;
  onWays?: () => void;
}) {
  const theme = useTheme();
  const offline = useOffline();
  const flow = useJoinFlow(q.id, { onConflict });
  const far = useFarAction({
    queueId: q.id,
    ways,
    location: b.location,
    placeName: b.name,
  });
  const open = q.live?.status === "open";
  const phase = joinPhaseText(flow.phase);
  return (
    <View
      style={[styles.queue, styles.row, { borderBottomColor: theme.outline }]}
    >
      <View style={styles.queueTop}>
        <View style={styles.flex}>
          <ThemedText type="title">{q.name}</ThemedText>
          <StatusLine
            parts={queueStatusParts(q.live, withinHours, now, crowd)}
            type="body"
          />
          {held ? (
            <HeldLine ticket={held} />
          ) : radius ? (
            <ThemedText type="small" themeColor="muted">
              {`Join when you're there, within ${radius} m.`}
            </ThemedText>
          ) : null}
        </View>
        {held ? (
          <OpenTicketButton ticket={held} inRow />
        ) : open && !flow.problem?.tooFar ? (
          <JoinActions
            flow={flow}
            far={far}
            inRow
            disabled={offline}
            accessibilityLabel={`Join ${q.name}`}
          />
        ) : null}
      </View>
      {phase ? (
        <ThemedText
          type="small"
          themeColor="muted"
          accessibilityLiveRegion="polite"
        >
          {phase}
        </ThemedText>
      ) : null}
      {flow.problem ? (
        <ProblemCard problem={flow.problem} onFix={(p) => void flow.fix(p)} />
      ) : null}
      {!held && open && flow.problem?.tooFar ? (
        <JoinActions
          flow={flow}
          far={far}
          inRow
          disabled={offline}
          accessibilityLabel={`Join ${q.name}`}
        />
      ) : null}
      {onWays ? <WaysLink name={q.name} onPress={onWays} /> : null}
    </View>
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
  note: { marginTop: Spacing.twoHalf },
  flex: { flex: 1, minWidth: 0, gap: Spacing.half },
  queue: { gap: Spacing.two },
  row: {
    paddingVertical: Spacing.three,
    borderBottomWidth: 1,
  },
  queueTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
  },
});
