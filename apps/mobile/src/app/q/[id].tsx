import { openLook, type QueueLiveSummary, waitRangeAt } from "@qpeer/shared";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Linking, StyleSheet, View } from "react-native";

import { PriorityChip } from "@/components/priority-chip";
import { ProblemCard } from "@/components/problem-card";
import { ThemedText } from "@/components/themed-text";
import {
  Button,
  EmptyState,
  ErrorState,
  Icon,
  LoadingState,
  NoteRow,
  Screen,
  TimeText,
} from "@/components/ui";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { ApiError, useJoinQueue, useQueue } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { categoryLabel } from "@/lib/format";
import {
  type JoinProblem,
  joinErrorView,
  locationProblemView,
} from "@/lib/join-errors";
import { isQueueId } from "@/lib/join-link";
import { readJoinLocation, turnOnLocation } from "@/lib/join-location";
import { OFFLINE_ACTION_TEXT, useOffline } from "@/lib/network";
import { askForAlertsAfterJoin } from "@/lib/push";
import { formatTimeRange, formatWaitRange, useNow } from "@/lib/queue-format";
import { showToast } from "@/lib/toast";
import { PriorityBuyCard } from "@/screens/priority-buy-card";

type Phase = "idle" | "locating" | "joining";

/**
 * Join screen (JON-02 deep link `qpeer://q/<id>`, JON-03 info before joining,
 * JON-04–07 walk-in GPS check and its errors).
 */
export default function JoinScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const valid = isQueueId(params.id);
  const id = valid ? params.id.toLowerCase() : "";
  const uid = useAuth().user?.uid ?? null;
  const info = useQueue(id);
  const join = useJoinQueue(id);
  const offline = useOffline();
  const now = useNow(true, 30_000);
  const [phase, setPhase] = useState<Phase>("idle");
  const [problem, setProblem] = useState<JoinProblem | null>(null);

  const openTicket = (tokenId: string) =>
    router.replace({ pathname: "/token/[id]", params: { id: tokenId } });

  const doJoin = async () => {
    if (phase !== "idle") return;
    setProblem(null);
    setPhase("locating");
    try {
      const loc = await readJoinLocation();
      if (!loc.ok) {
        setProblem(locationProblemView(loc.problem));
        return;
      }
      setPhase("joining");
      const token = await join.mutateAsync(loc.body);
      // ALR-01/02: explain and ask for alerts once, then register the token.
      if (uid) await askForAlertsAfterJoin(uid);
      openTicket(token.id);
    } catch (e) {
      const view = joinErrorView(e);
      if (view.fix === "open_ticket" && view.tokenId) {
        showToast({ title: "You are already in this queue", tone: "info" });
        openTicket(view.tokenId);
        return;
      }
      setProblem(view);
      // Status may have changed (closed/paused/full): show the latest.
      if (e instanceof ApiError && e.status === 409) void info.refetch();
    } finally {
      setPhase("idle");
    }
  };

  const runFix = async (p: JoinProblem) => {
    switch (p.fix) {
      case "retry":
        await doJoin();
        return;
      case "open_settings":
        await Linking.openSettings();
        return;
      case "turn_on_location":
        if (await turnOnLocation()) await doJoin();
        return;
      case "open_ticket":
        if (p.tokenId) openTicket(p.tokenId);
        return;
      default:
        return;
    }
  };

  if (!valid) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "Join queue" }} />
        <EmptyState
          icon="qr_code_scanner"
          title="This isn't a Qpeer queue link"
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

  if (!info.data) {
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

  const { queue, business, live, myRole, joinRadiusM } = info.data;
  // PRI-07: the queue's public priority fields (with "Sold out").
  const priority =
    info.data.priority ??
    (queue.priority
      ? { ...queue.priority, soldOut: live.priority?.soldOut ?? false }
      : null);
  // B16: the queue state decides; the hours only add "(after usual hours)".
  const look = openLook(live.status, business.isOpenNow);
  const busy = phase !== "idle";
  const open = live.status === "open";
  const today = business.todayHours
    ? business.todayHours.ranges.length > 0
      ? `Today ${business.todayHours.text}`
      : "Closed today"
    : null;

  return (
    <Screen
      refreshing={info.isRefetching}
      onRefresh={() => {
        void info.refetch();
      }}
      contentStyle={styles.content}
      // What the tap does, above the one ink pill (design guide §3).
      bottomHint={
        phase === "locating"
          ? "Checking your location…"
          : phase === "joining"
            ? "Joining…"
            : offline
              ? OFFLINE_ACTION_TEXT
              : open
                ? `Walk-in check: you need to be within ${joinRadiusM} m. Your location is checked once and not stored.`
                : "Joining opens when the queue is open."
      }
      bottomBar={
        <Button
          title={problem?.fix === "retry" ? "Try again" : "Join"}
          size="large"
          onPress={() => void doJoin()}
          loading={busy}
          disabled={!open || offline}
          accessibilityLabel={`Join ${queue.name} at ${business.name}`}
        />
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

      <JoinHero live={live} now={now} />

      <View style={styles.facts}>
        {today ? (
          <NoteRow
            icon="schedule"
            title={<TimeText type="bodyStrong">{today}</TimeText>}
            message={look.label}
          />
        ) : null}
        <PriorityChip priority={priority} />
      </View>

      {problem ? (
        <ProblemCard problem={problem} onFix={(p) => void runFix(p)} />
      ) : null}

      {myRole ? (
        <ThemedText type="small" themeColor="muted">
          You manage this queue. You can still join it as a customer, for
          example to test it.
        </ThemedText>
      ) : null}

      {priority?.enabled ? (
        <PriorityBuyCard
          queueId={queue.id}
          feePaise={priority.feePaise}
          soldOut={priority.soldOut}
          live={live}
          now={now}
        />
      ) : null}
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
 */
function JoinHero({ live, now }: { live: QueueLiveSummary; now: number }) {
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
  facts: { gap: Spacing.twoHalf },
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
