import {
  CROWD_SOURCE_NOTE,
  type CrowdInfo,
  freshCrowd,
  minutesText,
  type QueueLiveSummary,
  queueShownWait,
  reservationsAvailable,
  waitRangeAt,
} from "@qpeer/shared";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { ProblemCard } from "@/components/problem-card";
import { ThemedText } from "@/components/themed-text";
import {
  Button,
  EmptyState,
  ErrorState,
  Icon,
  LoadingState,
  Screen,
  TimeText,
} from "@/components/ui";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useHeldTickets } from "@/lib/active-ticket";
import { useQueue } from "@/lib/api";
import { categoryLabel } from "@/lib/format";
import { isQueueId } from "@/lib/join-link";
import { OFFLINE_ACTION_TEXT, useOffline } from "@/lib/network";
import { usePlace } from "@/lib/places";
import { formatTimeRange, formatWaitRange, useNow } from "@/lib/queue-format";
import {
  HeldLine,
  JoinActions,
  joinPhaseText,
  OpenTicketButton,
  radiusHint,
  useFarAction,
  useJoinFlow,
  usePaidWays,
  type Ways,
  WaysSheet,
  waysOf,
} from "@/screens/join-flow";

/**
 * Join screen: the QR code and deep-link landing (JON-02 `qpeer://q/<id>`,
 * JON-03 info before joining, JON-04–07 walk-in GPS check and its errors).
 * The business page joins in one tap; this screen is for arriving from a
 * link, so it says only what that person needs: the place, the answer
 * ("your turn, likely …"), the radius once (above Join) and Join.
 */
export default function JoinScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const valid = isQueueId(params.id);
  const id = valid ? params.id.toLowerCase() : "";
  const info = useQueue(id);
  const offline = useOffline();
  const now = useNow(true, 30_000);
  const flow = useJoinFlow(id, {
    onConflict: () => void info.refetch(),
    replace: true,
  });
  const place = usePlace(info.data?.business.id ?? "");
  const [waysOpen, setWaysOpen] = useState(false);
  // The live ticket this person already holds in this queue, if any.
  const held = useHeldTickets().get(id);

  const data = info.data;
  const settings = data?.queue.settings;
  const open = data?.live.status === "open";
  // PRI-07: the queue's public priority fields (with "Sold out").
  const priority = data
    ? (data.priority ??
      (data.queue.priority
        ? {
            ...data.queue.priority,
            soldOut: data.live.priority?.soldOut ?? false,
          }
        : null))
    : null;
  // Staff see the queue's settings; others get prices from the map payload.
  // None while payments are off (pilot).
  const ways: Ways | null = usePaidWays(
    data
      ? settings
        ? {
            reserve:
              open && reservationsAvailable(settings)
                ? { feePaise: settings.reservationFeePaise }
                : null,
            priority: settings.priorityEnabled,
          }
        : waysOf(
            { open, priorityEnabled: priority?.enabled === true },
            place?.queues.find((q) => q.id === id),
            false,
          )
      : null,
  );
  const far = useFarAction({
    queueId: id,
    ways,
    location: data?.business.location ?? null,
    placeName: data?.business.name ?? "",
  });

  if (!valid) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "Join queue" }} />
        <EmptyState
          icon="qr_code_scanner"
          title="This isn't a QPeer queue link"
          message="Scan the QR code shown at the business counter."
          action={
            <Button
              title="Scan QR code"
              icon="qr_code_scanner"
              onPress={() => router.replace("/scan")}
            />
          }
        />
      </Screen>
    );
  }

  if (!data) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "Join queue" }} />
        {info.isError ? (
          <ErrorState
            title="Could not load this queue"
            error={info.error}
            onRetry={() => info.refetch()}
            retrying={info.isFetching}
          />
        ) : (
          <LoadingState label="Loading the queue…" />
        )}
      </Screen>
    );
  }

  const { queue, business, live, myRole, joinRadiusM } = data;
  const hasWays =
    !held && ways !== null && (ways.reserve !== null || ways.priority);

  return (
    <Screen
      refreshing={info.isRefetching}
      onRefresh={() => {
        void info.refetch();
      }}
      contentStyle={styles.content}
      // What the tap does, above the one ink pill (design guide §3); the
      // only place the walk-in radius is said.
      bottomHint={
        held
          ? undefined
          : (joinPhaseText(flow.phase) ??
            (offline
              ? OFFLINE_ACTION_TEXT
              : open
                ? radiusHint(joinRadiusM)
                : "Joining opens when the queue is open."))
      }
      bottomBar={
        held ? (
          <OpenTicketButton ticket={held} />
        ) : (
          <JoinActions
            flow={flow}
            far={far}
            disabled={!open || offline}
            accessibilityLabel={`Join ${queue.name} at ${business.name}`}
          />
        )
      }
    >
      <Stack.Screen options={{ title: "" }} />

      <View style={styles.head}>
        <ThemedText type="overline" themeColor="muted">
          {categoryLabel(business.category)}
        </ThemedText>
        <ThemedText type="question" accessibilityRole="header">
          {business.name}
        </ThemedText>
        <ThemedText type="title">{queue.name}</ThemedText>
        {business.address ? (
          <ThemedText type="body" themeColor="muted">
            {business.address}
          </ThemedText>
        ) : null}
      </View>

      {held ? (
        // Already in this line: the ticket answers "how long?", not Join.
        <HeldLine ticket={held} />
      ) : (
        <JoinHero live={live} now={now} crowd={place?.crowd} />
      )}

      {!held && flow.problem ? (
        <ProblemCard problem={flow.problem} onFix={(p) => void flow.fix(p)} />
      ) : null}

      {hasWays ? (
        <View style={styles.start}>
          <Button
            title="Reserve or skip the line"
            variant="link"
            flush
            onPress={() => setWaysOpen(true)}
            accessibilityLabel={`Reserve or skip the line in ${queue.name}`}
          />
        </View>
      ) : null}

      {!held && live.status !== "closed" ? (
        // Step 6 (EXT-01): staff already added this person; the slip's
        // code puts that ticket on the phone instead of joining.
        <View style={styles.start}>
          <Button
            title="Have a slip from the counter?"
            variant="link"
            flush
            onPress={() =>
              router.push({
                pathname: "/claim/[queueId]",
                params: { queueId: queue.id },
              })
            }
            accessibilityLabel="Have a slip from the counter? Put that ticket on this phone"
          />
        </View>
      ) : null}

      {myRole ? (
        <ThemedText type="small" themeColor="muted">
          You manage this queue. You can still join it as a customer, for
          example to test it.
        </ThemedText>
      ) : null}

      <WaysSheet
        visible={waysOpen}
        queue={{
          id: queue.id,
          name: queue.name,
          priorityFeePaise: priority?.enabled ? priority.feePaise : null,
          soldOut: priority?.soldOut === true,
        }}
        ways={ways}
        onClose={() => setWaysOpen(false)}
      />
    </Screen>
  );
}

/** "3 people", "1 person". */
function people(n: number): string {
  return n === 1 ? "1 person" : `${n} people`;
}

/**
 * The answer to "how long if I join now?" (design guide §4.1 words, the
 * same as the ticket after joining): the likely time of your turn, how far
 * away it is and who is before you; "No wait"; or why joining is closed.
 * Crowd chain (2026-12-10): when the place's crowd counter (from the map
 * list) sees a longer wait than the app queue's, the hero says that wait,
 * as the pin and the business page do, so it never says "No wait" in a
 * packed room.
 */
function JoinHero({
  live,
  now,
  crowd,
}: {
  live: QueueLiveSummary;
  now: number;
  crowd?: CrowdInfo | null;
}) {
  const theme = useTheme();
  if (live.status === "paused") {
    return (
      <View style={styles.hero}>
        <View style={[styles.chip, { backgroundColor: theme.pausedSoft }]}>
          <Icon name="pause" size={18} color="paused" filled />
          <ThemedText type="smallStrong" themeColor="paused">
            Paused
          </ThemedText>
        </View>
        <ThemedText type="heroLong">Not taking people right now</ThemedText>
        <ThemedText type="body" themeColor="muted">
          {`Walk-ins can join again when it restarts. ${people(live.waiting)} waiting.`}
        </ThemedText>
      </View>
    );
  }
  if (live.status !== "open") {
    return (
      <View style={styles.hero}>
        <ThemedText type="heroLong">Not open now</ThemedText>
        <ThemedText type="body" themeColor="muted">
          The staff open the queue at the counter. You can join then.
        </ThemedText>
      </View>
    );
  }
  const range = waitRangeAt(live, now);
  const inService = live.inService ?? 0;
  const serving = live.nowServing ? ` Now serving #${live.nowServing}.` : "";
  const shown = queueShownWait(live, crowd, now);
  const room = freshCrowd(crowd, now);
  if (shown.waitSource === "crowd" && shown.shownWaitMin !== null && room) {
    const inApp =
      live.waiting <= 0
        ? "Nobody is before you in the app's line."
        : `${people(live.waiting)} before you in the app's line.`;
    return (
      <View style={styles.hero}>
        <ThemedText type="overline" themeColor="muted">
          If you join now
        </ThemedText>
        <ThemedText type="hero">
          {`${minutesText(shown.shownWaitMin)} wait`}
        </ThemedText>
        <ThemedText type="body" themeColor="muted">
          {`${CROWD_SOURCE_NOTE[0]?.toUpperCase()}${CROWD_SOURCE_NOTE.slice(1)}: about ${room.count} ${room.count === 1 ? "person" : "people"} here. ${inApp}${serving}`}
        </ThemedText>
      </View>
    );
  }
  if (live.waiting <= 0 && inService <= 0) {
    return (
      <View style={styles.hero}>
        <ThemedText type="overline" themeColor="you">
          If you join now
        </ThemedText>
        <ThemedText type="hero">No wait</ThemedText>
        <ThemedText type="body" themeColor="muted">
          Nobody is before you. You'd be seen next.
        </ThemedText>
      </View>
    );
  }
  const before =
    live.waiting <= 0
      ? "You'd be next."
      : `${people(live.waiting)} before you.`;
  if (!range) {
    return (
      <View style={styles.hero}>
        <ThemedText type="overline" themeColor="muted">
          If you join now
        </ThemedText>
        <ThemedText type="heroLong">
          {live.waiting <= 0
            ? "You'd be next"
            : `${people(live.waiting)} before you`}
        </ThemedText>
        {serving ? (
          <ThemedText type="body" themeColor="muted">
            {serving.trim()}
          </ThemedText>
        ) : null}
      </View>
    );
  }
  const at = Date.now();
  return (
    <View style={styles.hero}>
      <ThemedText type="overline" themeColor="muted">
        Your turn, likely, if you join now
      </ThemedText>
      <TimeText type="hero">
        {formatTimeRange(at + range.lowMs, at + range.highMs)}
      </TimeText>
      <ThemedText type="body" themeColor="muted">
        {`${formatWaitRange(range.lowMs, range.highMs)} from now. ${before}${serving}`}
      </ThemedText>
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
  hero: { gap: Spacing.one },
  start: { alignItems: "flex-start" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.one,
    alignSelf: "flex-start",
    minHeight: 32,
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.twoHalf,
    marginBottom: Spacing.one,
  },
});
