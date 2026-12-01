import type { TokenView } from "@qpeer/shared";
import { useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";

import { ProblemCard } from "@/components/problem-card";
import { ThemedText } from "@/components/themed-text";
import { Button, Icon } from "@/components/ui";
import { Radius, RIPPLE_ALPHA, Spacing, Target } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useLocationCheck } from "@/lib/api";
import { formatRupees } from "@/lib/format";
import {
  type JoinProblem,
  joinErrorView,
  locationProblemView,
} from "@/lib/join-errors";
import { readJoinLocation, turnOnLocation } from "@/lib/join-location";
import { OFFLINE_ACTION_TEXT, useOffline } from "@/lib/network";

type GpsPhase = "idle" | "locating" | "sending";

export type GpsAction = ReturnType<typeof useGpsAction>;

/** Skip-ahead offers saving less than this are not shown (design guide §4.1). */
const MIN_SKIP_SAVING_MIN = 5;

/**
 * The walk-in GPS check for a ticket (same flow and texts as joining,
 * JON-05/06): Priority Pass check-in (PRI-03) or "I'm here" (QUE-23). The
 * reading goes straight into the request; it is never stored or logged.
 * The ticket screen owns it, so its button can sit in the pinned bar while
 * the explanation and any problem stay in the content.
 */
export function useGpsAction(
  tokenId: string,
  action: "checkin" | "rejoin",
  onDone: (t: TokenView) => void,
) {
  const check = useLocationCheck(tokenId, action);
  const [phase, setPhase] = useState<GpsPhase>("idle");
  const [problem, setProblem] = useState<JoinProblem | null>(null);

  const run = async () => {
    if (phase !== "idle") return;
    setProblem(null);
    setPhase("locating");
    try {
      const loc = await readJoinLocation();
      if (!loc.ok) {
        setProblem(locationProblemView(loc.problem));
        return;
      }
      setPhase("sending");
      const { lat, lng, accuracyM, mocked } = loc.body;
      onDone(await check.mutateAsync({ lat, lng, accuracyM, mocked }));
    } catch (e) {
      setProblem(joinErrorView(e, action));
    } finally {
      setPhase("idle");
    }
  };

  const fix = async (p: JoinProblem) => {
    if (p.fix === "open_settings") await Linking.openSettings();
    else if (p.fix === "turn_on_location") {
      if (await turnOnLocation()) await run();
    }
  };

  return { phase, problem, run, fix };
}

/** The hint above a GPS action: progress, offline, or the privacy note. */
export function gpsHint(
  phase: GpsPhase,
  offline: boolean,
  idleText: string,
): string {
  return phase === "locating"
    ? "Checking your location…"
    : phase === "sending"
      ? "Confirming…"
      : offline
        ? OFFLINE_ACTION_TEXT
        : idleText;
}

/** What went wrong with the GPS action, with its fix, next to the text. */
export function GpsProblem({ gps }: { gps: GpsAction }) {
  return gps.problem ? (
    <ProblemCard problem={gps.problem} onFix={(p) => void gps.fix(p)} />
  ) : null;
}

/** True when this missed ticket can still rejoin with "I'm here". */
export function canRejoin(t: TokenView): boolean {
  return t.rejoinAvailable !== false;
}

/** "I'm here" (MISSED) for the pinned bar. */
export function MissedAction({ gps }: { gps: GpsAction }) {
  const offline = useOffline();
  return (
    <Button
      title="I'm here"
      size="large"
      loading={gps.phase !== "idle"}
      disabled={offline}
      onPress={() => void gps.run()}
      accessibilityLabel="I'm here: check my location and rejoin the queue"
    />
  );
}

/** The pinned bar's hint for "I'm here". */
export function missedHint(gps: GpsAction, offline: boolean): string {
  return gpsHint(
    gps.phase,
    offline,
    "Your location is checked once to confirm you're here. It isn't stored.",
  );
}

/** "Check in" (BOOKED pass) for the pinned bar. */
export function CheckInAction({ t, gps }: { t: TokenView; gps: GpsAction }) {
  const offline = useOffline();
  const closed = t.queueStatus === "closed";
  const paused = t.queueStatus === "paused";
  return (
    <Button
      title="Check in"
      size="large"
      loading={gps.phase !== "idle"}
      disabled={offline || closed || paused}
      onPress={() => void gps.run()}
      accessibilityLabel="Check in: check my location and join the priority lane"
    />
  );
}

/** The pinned bar's hint for "Check in": also says why it is disabled. */
export function checkInHint(
  t: TokenView,
  gps: GpsAction,
  offline: boolean,
): string {
  return gpsHint(
    gps.phase,
    offline,
    t.queueStatus === "closed"
      ? "Check-in opens when the queue opens."
      : t.queueStatus === "paused"
        ? "The queue is paused. Check in when it restarts."
        : "Your location is checked once to confirm you're here. It isn't stored.",
  );
}

/**
 * PRI-05 / C2 skip-ahead offer as one row (design guide §4.1): "Be seen
 * about 20 min sooner · Move to the priority lane, keep #22 · Pay ₹40".
 * Only when the server says `upgrade.show` and the saving is 5 min or
 * more. The whole row is one button; the pay screen states the rules.
 */
export function SkipAheadCard({
  t,
  onPress,
}: {
  t: TokenView;
  onPress: () => void;
}) {
  const theme = useTheme();
  const u = t.upgrade;
  if (!u?.show || u.savingMin < MIN_SKIP_SAVING_MIN) return null;
  const price = formatRupees(u.pricePaise);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Be seen about ${u.savingMin} minutes sooner. Move to the priority lane and keep number ${t.label}. Pay ${price}.`}
      android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
      style={[styles.skip, { borderColor: theme.outline }]}
    >
      <Icon name="bolt" size={24} />
      <View style={styles.flex}>
        <ThemedText type="bodyStrong">
          {`Be seen about ${u.savingMin} min sooner`}
        </ThemedText>
        <ThemedText type="small" themeColor="muted">
          {`Move to the priority lane, keep #${t.label}`}
        </ThemedText>
      </View>
      <View style={[styles.price, { backgroundColor: theme.action }]}>
        <ThemedText type="smallStrong" themeColor="onAction">
          {`Pay ${price}`}
        </ThemedText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  skip: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    minHeight: 64,
    paddingVertical: Spacing.twoHalf,
    paddingLeft: Spacing.three,
    paddingRight: Spacing.twoHalf,
    borderRadius: Radius.alert,
    borderWidth: 1.5,
    overflow: "hidden",
  },
  price: {
    minHeight: 36,
    minWidth: Target.min,
    paddingHorizontal: Spacing.twoHalf,
    borderRadius: Radius.full,
    alignItems: "center",
    justifyContent: "center",
  },
});
