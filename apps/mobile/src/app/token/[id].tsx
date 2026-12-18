import { isActiveState, type TokenView } from "@qpeer/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  Stack,
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";
import QRCode from "react-native-qrcode-svg";

import { ThemedText } from "@/components/themed-text";
import {
  ArtMoment,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  InfoRow,
  LoadingState,
  NoteRow,
  OverflowMenu,
  Screen,
  Sheet,
  TicketStub,
  TimeText,
} from "@/components/ui";
import {
  PrintColors,
  Radius,
  Spacing,
  type ThemeColor,
} from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
  mergeToken,
  queryKeys,
  storeToken,
  useCancelToken,
  useLeaveToken,
  useQueue,
  useToken,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { openDirections } from "@/lib/directions";
import { useLiveSocket } from "@/lib/live";
import { goHome, useAppMode } from "@/lib/mode";
import { useOffline } from "@/lib/network";
import { payHref } from "@/lib/pay-flow";
import { usePaymentsEnabled } from "@/lib/payments-switch";
import {
  type AlertPermission,
  alertPermission,
  askForAlertsAfterJoin,
  openBatterySettings,
} from "@/lib/push";
import {
  formatClock,
  formatDateTime,
  peopleAheadText,
  ticketTitle,
  useNow,
} from "@/lib/queue-format";
import { useJoinPlace, useSavedTicket, useStored } from "@/lib/storage";
import { showErrorToast, showToast } from "@/lib/toast";
import { useHandsFree } from "@/lib/use-ble-checkin";
import { useAtPlace } from "@/lib/user-location";
import { HandsFree } from "@/screens/hands-free";
import {
  RateAsk,
  RateBar,
  RateThanks,
  rateHint,
  useRateVisit,
} from "@/screens/rate-visit";
import {
  CheckInAction,
  canRejoin,
  checkInHint,
  GpsProblem,
  MissedAction,
  missedHint,
  SkipAheadCard,
  useGpsAction,
} from "@/screens/ticket-cards";
import {
  CalledBody,
  endedText,
  Group,
  missedText,
  SmallLine,
  StateHead,
  TicketLine,
  ticketLook,
  WaitingHead,
  waitedText,
} from "@/screens/ticket-states";

// Art moments (design guide §3), bundled; file names stay stable when the
// art is replaced.
const calledArt = require("../../../assets/art/called.webp");
const doneArt = require("../../../assets/art/served.webp");
/** Art share on the Done screen while the stars are asked (mockup: 300 dp). */
const RATE_ART_SHARE = 0.33;

/** The app bar title: the place, and the queue under it. */
function HeaderTitle({
  title,
  sub,
  color,
  subColor,
}: {
  title: string;
  sub: string;
  color: ThemeColor;
  subColor: ThemeColor;
}) {
  return (
    <View style={styles.headerTitle} accessibilityRole="header">
      <ThemedText type="title" themeColor={color} numberOfLines={1}>
        {title}
      </ThemedText>
      <ThemedText type="small" themeColor={subColor} numberOfLines={1}>
        {sub}
      </ThemedText>
    </View>
  );
}

/**
 * Customer ticket (TOK-01–09, design guide §4.1, `flow-b.html`). The
 * screen changes with the ticket's state: far (the time is the hero, then
 * the line), near (people before you), paused or closed (place kept, the
 * door shut), called and done (art moments), missed ("I'm here"), a
 * booked Priority Pass ("Check in"), and ended. Offline it keeps the last
 * state with the time it was saved.
 */
export default function TicketScreen() {
  // `stars`: tapped on Home's "Rate your visit" card (Step 6).
  const { id, stars } = useLocalSearchParams<{ id: string; stars?: string }>();
  const tokenId = id ?? "";
  const focused = useIsFocused();
  const queryClient = useQueryClient();
  const uid = useAuth().user?.uid ?? null;
  const { mode } = useAppMode();
  const theme = useTheme();
  const token = useToken(tokenId);
  // C1: the last view saved on the phone, for offline (also a cold start).
  const saved = useSavedTicket(uid, tokenId);
  const place = useJoinPlace(uid, tokenId);
  const offline = useOffline();
  const payments = usePaymentsEnabled();
  const t = token.data ?? saved?.view;
  const fromSaved = !token.data && saved !== undefined;
  const active = t ? isActiveState(t.state) : false;
  const queue = useQueue(t?.queueId ?? "");
  // Called and already at the place: the code to show leads, not Directions.
  const atPlace = useAtPlace(
    queue.data?.business.location ?? null,
    queue.data?.joinRadiusM ?? null,
    t?.state === "CALLED" || t?.state === "GRACE",
  );
  const leave = useLeaveToken(tokenId);
  const cancel = useCancelToken(tokenId);
  const router = useRouter();
  const tip = useStored("batteryTipDismissed");
  // The hands-free row asks for the same setting: never both at once.
  const handsFreeAsks = useHandsFree(tokenId).note === "background";
  const [alerts, setAlerts] = useState<AlertPermission>("granted");
  const [codeOpen, setCodeOpen] = useState(false);
  const rate = useRateVisit(t, Number(stars ?? 0));
  // A socket view of the call → served change carries no rating side:
  // fetch the ticket once over HTTP to learn whether it can be rated.
  const servedNoRating =
    t?.state === "SERVED" && t.rating === undefined && !fromSaved && !offline;
  const refetchForRating = token.refetch;
  useEffect(() => {
    if (servedNoRating) void refetchForRating();
  }, [servedNoRating, refetchForRating]);

  const onPositionChange = (fresh: TokenView, title: string) => {
    showToast({
      title,
      message:
        fresh.state === "WAITING"
          ? `${peopleAheadText(fresh.peopleAhead, fresh.peopleAheadHigh)} before you.`
          : undefined,
      tone: "success",
    });
  };
  // "I'm here" (MISSED) or "Check in" (BOOKED pass): the GPS check whose
  // button sits in the pinned bar.
  const checkIn = t?.state === "BOOKED";
  const gps = useGpsAction(tokenId, checkIn ? "checkin" : "rejoin", (fresh) => {
    onPositionChange(
      fresh,
      checkIn
        ? `Checked in: you're #${fresh.label} in the priority lane`
        : "You're back in the line",
    );
    // ALR-01, as after a join (once per ticket in this app run).
    if (uid) {
      void askForAlertsAfterJoin(uid, fresh.id).then(async () =>
        setAlerts(await alertPermission()),
      );
    }
  });

  // GRACE: the countdown ticks every second (R3).
  const now = useNow(active && focused, t?.state === "GRACE" ? 1000 : 15_000);

  // TOK-02: live updates; after every (re)connect refetch over HTTP (TOK-03).
  const live = useLiveSocket({
    queueId: t?.queueId ?? null,
    query: `tokenId=${encodeURIComponent(tokenId)}`,
    enabled: active && uid !== null,
    onOpen: () => {
      void token.refetch();
    },
    onMessage: (m) => {
      if (m.type !== "token" || m.token.id !== tokenId) return;
      const before = queryClient.getQueryData<TokenView>(
        queryKeys.token(uid, tokenId),
      );
      // Older than what we show (e.g. sent before our leave): ignore (H1).
      if (before && before.rev > m.token.rev) return;
      if (before?.state !== m.token.state) {
        // State changed: also refresh "My tokens".
        storeToken(queryClient, uid, m.token);
      } else {
        // Keeps the signed ticket the socket view doesn't carry (C3) and
        // saves the view on the phone (C1).
        mergeToken(queryClient, uid, m.token);
      }
    },
  });

  // TOK-03: fresh state whenever the screen comes back into view.
  const refetchToken = token.refetch;
  useFocusEffect(
    useCallback(() => {
      const state = queryClient.getQueryState(queryKeys.token(uid, tokenId));
      if (state && Date.now() - state.dataUpdatedAt > 2000) {
        void refetchToken();
      }
      void alertPermission().then(setAlerts);
    }, [queryClient, uid, tokenId, refetchToken]),
  );

  if (!t) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "Your ticket" }} />
        {offline ? (
          <EmptyState
            icon="cloud_off"
            title="This ticket isn't saved on this phone"
            message="It shows as soon as you're online. Your place in the queue is kept."
          />
        ) : token.isError ? (
          <ErrorState
            title="Couldn't load your ticket"
            error={token.error}
            onRetry={() => token.refetch()}
            retrying={token.isFetching}
          />
        ) : (
          <LoadingState label="Loading your ticket…" />
        )}
      </Screen>
    );
  }

  const look = ticketLook(t);
  const location = queue.data?.business.location ?? null;
  const address = queue.data?.business.address ?? null;
  const booked = look === "booked";
  const waiting =
    look === "far" || look === "near" || look === "paused" || look === "closed";
  const headerSub = address ? `${t.queueName} · ${address}` : t.queueName;

  const onLeave = async () => {
    const ok = await ConfirmDialog.show({
      title: "Leave the queue?",
      message: `You will lose your place (#${t.label}). This can't be undone.`,
      confirmLabel: "Leave queue",
      cancelLabel: "Stay",
    });
    if (!ok) return;
    try {
      // No toast: the ended screen itself says "You left the queue".
      await leave.mutateAsync();
    } catch (e) {
      showErrorToast("Couldn't leave the queue", e);
      void token.refetch();
    }
  };

  // PAY-07 / PRI-09: paid tickets are cancelled; the refund is shown first.
  const onCancel = async () => {
    const pct = t.cancelRefundPct ?? 0;
    const what = booked ? "pass" : "ticket";
    const ok = await ConfirmDialog.show({
      title: booked ? "Cancel your Priority Pass?" : "Cancel your paid ticket?",
      message:
        pct >= 100
          ? `You get the full fee back. Your place (${ticketTitle(t)}) is given up. This can't be undone.`
          : pct > 0
            ? `You get ${pct}% of the fee back. The rest is kept by the business and QPeer. This can't be undone.`
            : `No refund: ${
                booked
                  ? "this pass can no longer be refunded"
                  : t.lane === "priority" || t.cls === "priority"
                    ? "a ticket in the priority lane keeps its fee"
                    : "it is too close to your turn"
              }. Your place (${ticketTitle(t)}) is given up. This can't be undone.`,
      confirmLabel: `Cancel ${what}`,
      cancelLabel: booked ? "Keep pass" : "Stay",
    });
    if (!ok) return;
    try {
      // The ended screen says "Ticket cancelled"; the toast adds only the
      // refund, which that screen doesn't know.
      const r = await cancel.mutateAsync();
      if (r.refund) {
        showToast({
          title: `Refund of ${r.refundPct ?? 100}% started`,
          message: "It takes 5–7 days to reach your account.",
          tone: "success",
        });
      }
    } catch (e) {
      showErrorToast(`Couldn't cancel the ${what}`, e);
      void token.refetch();
    }
  };

  const directions = location
    ? () => openDirections(location.lat, location.lng, t.businessName)
    : null;
  // Leave (free) or Cancel (paid, with the refund line under it). On the
  // called screen it is a quiet text action away from the bottom bar, so it
  // can't be hit by mistake at the counter (phone review 3).
  const leaveButton = (variant: "danger" | "flood-link") => {
    const quiet = variant === "flood-link";
    return t.paid ? (
      <Button
        title="Cancel ticket"
        variant={variant}
        size={quiet ? "medium" : "large"}
        flush={quiet}
        loading={cancel.isPending}
        needsNetwork
        onPress={() => void onCancel()}
      />
    ) : (
      <Button
        title="Leave queue"
        variant={variant}
        size={quiet ? "medium" : "large"}
        flush={quiet}
        loading={leave.isPending}
        needsNetwork
        onPress={() => void onLeave()}
      />
    );
  };

  const codeSheet = t.signedTicket ? (
    <Sheet
      visible={codeOpen}
      onDismiss={() => setCodeOpen(false)}
      title="Your ticket code"
    >
      <View style={styles.qrBlock}>
        <View style={styles.qrBox}>
          <QRCode value={t.signedTicket} size={200} quietZone={12} ecl="M" />
        </View>
        <ThemedText type="small" themeColor="muted" style={styles.centre}>
          Staff can scan it to check your ticket. It works without internet.
        </ThemedText>
      </View>
      <InfoRow label="Joined" value={formatClock(t.joinedAt)} />
    </Sheet>
  ) : null;

  // ----- Art moments: called and done -----
  if (look === "called" || look === "done") {
    const called = look === "called";
    // At the place (last known location within the join radius): the
    // primary shows the code for the counter; Directions becomes a text
    // action. Far away, Directions stays the primary.
    const showCode = called && atPlace && t.signedTicket;
    return (
      <>
        <Stack.Screen
          options={{
            headerTransparent: true,
            headerTintColor: theme.onArt,
            headerStyle: { backgroundColor: "transparent" },
            headerTitle: () => (
              <HeaderTitle
                title={t.businessName}
                sub={headerSub}
                color="onArt"
                subColor="onArt"
              />
            ),
            headerRight: undefined,
          }}
        />
        <ArtMoment
          source={called ? calledArt : doneArt}
          contentPosition={called ? "center" : { left: "20%", top: "50%" }}
          flood={called}
          // Step 6: smaller art while the stars are asked, so they fit.
          artShare={
            !called && rate.phase === "ask" ? RATE_ART_SHARE : undefined
          }
          bottomBar={
            called ? (
              showCode ? (
                <Button
                  title="Show ticket code"
                  variant="flood"
                  size="large"
                  onPress={() => setCodeOpen(true)}
                  accessibilityLabel="Show ticket code to the staff"
                />
              ) : directions && !atPlace ? (
                <Button
                  title="Directions"
                  variant="flood"
                  size="large"
                  onPress={directions}
                />
              ) : undefined
            ) : rate.phase === "ask" ? (
              <>
                {rateHint(rate) ? (
                  <ThemedText
                    type="small"
                    themeColor="muted"
                    style={styles.centre}
                    accessibilityLiveRegion="polite"
                  >
                    {rateHint(rate)}
                  </ThemedText>
                ) : null}
                <RateBar r={rate} />
              </>
            ) : (
              <Button
                title="Back to home"
                size="large"
                onPress={() => goHome(mode)}
              />
            )
          }
        >
          {called ? (
            <>
              <CalledBody
                key={`${t.id}:${t.state}`}
                t={t}
                now={now}
                here={atPlace}
              />
              <HandsFree tokenId={t.id} onFlood />
              <View style={styles.calledLinks}>
                {atPlace && directions ? (
                  <Button
                    title="Directions"
                    variant="flood-link"
                    flush
                    onPress={directions}
                  />
                ) : null}
                {leaveButton("flood-link")}
              </View>
            </>
          ) : (
            <>
              <StateHead
                overline={`Done${t.endedAt !== null ? ` · ${formatClock(t.endedAt)}` : ""}`}
                title="You've been seen"
                message={waitedText(t)}
              />
              {rate.phase === "ask" ? (
                <RateAsk r={rate} place={t.businessName} />
              ) : rate.phase === "thanks" ? (
                <RateThanks />
              ) : null}
            </>
          )}
        </ArtMoment>
        {codeSheet}
      </>
    );
  }

  // ----- Everything else: plain screen with a pinned bar -----
  const stale = active && (offline || fromSaved || live !== "live");
  const updatedAt = fromSaved
    ? (saved?.savedAt ?? null)
    : token.dataUpdatedAt || null;
  const showTip =
    active &&
    Platform.OS === "android" &&
    tip.ready &&
    !tip.value &&
    !handsFreeAsks;
  const missed = look === "missed";
  const ended = look === "ended";

  const bar =
    missed && canRejoin(t) ? (
      <MissedAction gps={gps} />
    ) : booked ? (
      <CheckInAction t={t} gps={gps} />
    ) : waiting ? (
      <View style={styles.row}>
        {directions ? (
          <Button
            title="Directions"
            variant="outlined"
            size="large"
            onPress={directions}
            style={styles.flex}
          />
        ) : null}
        {leaveButton("danger")}
      </View>
    ) : (
      <Button title="Back to home" size="large" onPress={() => goHome(mode)} />
    );
  const hint =
    missed && canRejoin(t)
      ? missedHint(gps, offline)
      : booked
        ? checkInHint(t, gps, offline)
        : undefined;

  const turnOnAlerts = async () => {
    if (alerts === "denied") await Linking.openSettings();
    else if (uid) await askForAlertsAfterJoin(uid);
    setAlerts(await alertPermission());
  };
  const alertsOff =
    active && alerts !== "granted" ? (
      <NoteRow
        icon="notifications_off"
        iconColor="muted"
        tone="surfaceLow"
        title="Alerts are off"
        message="Turn them on so we can tell you when to head back."
      >
        <Button
          title="Turn on alerts"
          variant="link"
          accessibilityLabel={
            alerts === "denied"
              ? "Turn on alerts in the phone's settings"
              : "Turn on alerts"
          }
          onPress={() => void turnOnAlerts()}
          style={styles.linkStart}
        />
      </NoteRow>
    ) : null;

  const menuItems =
    t.signedTicket && active
      ? [{ label: "Show ticket QR code", onPress: () => setCodeOpen(true) }]
      : [];

  return (
    <Screen
      refreshing={token.isRefetching}
      onRefresh={() => {
        void token.refetch();
        void queue.refetch();
      }}
      bottomBar={bar}
      bottomHint={hint}
    >
      <Stack.Screen
        options={{
          // Back from an art moment (GRACE → MISSED): a plain bar again.
          headerTransparent: false,
          headerTintColor: theme.onSurface,
          headerStyle: { backgroundColor: theme.surface },
          headerTitle: () => (
            <HeaderTitle
              title={t.businessName}
              sub={headerSub}
              color="onSurface"
              subColor="muted"
            />
          ),
          headerRight:
            menuItems.length > 0
              ? () => (
                  <OverflowMenu
                    items={menuItems}
                    accessibilityLabel="More for this ticket"
                  />
                )
              : undefined,
        }}
      />

      {stale ? (
        <View style={styles.staleRow} accessibilityLiveRegion="polite">
          <TimeText type="small" themeColor="muted">
            {updatedAt !== null
              ? offline
                ? `Offline · saved at ${formatClock(updatedAt)}. Your place is kept.`
                : `Updated at ${formatClock(updatedAt)} · reconnecting…`
              : "Reconnecting… pull down to refresh"}
          </TimeText>
        </View>
      ) : null}

      {waiting ? (
        <>
          <WaitingHead t={t} now={now} />
          <TicketLine t={t} place={place} />
          {look === "near" ? (
            <NoteRow
              icon="location_on"
              iconColor="you"
              tone="youSoft"
              title="Stay near the counter"
              message="We'll alert you the moment you're called."
            />
          ) : look === "paused" || look === "closed" ? (
            <NoteRow
              icon="notifications"
              tone="surfaceLow"
              title={
                look === "paused"
                  ? "We'll tell you when it restarts"
                  : "We'll tell you when it opens"
              }
              message="No need to keep this screen open."
            />
          ) : t.beBackByMs !== null && alerts === "granted" ? (
            <NoteRow
              icon="schedule"
              title={
                <TimeText type="bodyStrong">
                  {`Free until ${formatClock(t.beBackByMs)}`}
                </TimeText>
              }
              message="Go out if you like. We'll alert you when it's time to head back."
            />
          ) : null}
          <HandsFree tokenId={t.id} />
          {alertsOff}
        </>
      ) : missed ? (
        <>
          <StateHead
            overline="Turn missed"
            overlineColor="paused"
            {...missedText(t, now)}
          />
          <TicketLine t={t} place={place} />
          <GpsProblem gps={gps} />
        </>
      ) : booked ? (
        <>
          <StateHead
            overline="Priority Pass"
            title="Check in when you arrive"
            message={`${t.validUntil ? `Valid until ${formatDateTime(t.validUntil)}. ` : ""}You're not in the line yet. At ${t.businessName}, tap Check in: you join the priority lane and get your P number.`}
          />
          <GpsProblem gps={gps} />
          {alertsOff}
        </>
      ) : (
        <StateHead {...endedText(t)} />
      )}

      {!ended ? (
        <Group>
          <TicketStub
            label={booked ? "Pass" : `#${t.label}`}
            checkCode={t.checkCode}
            onPress={t.signedTicket ? () => setCodeOpen(true) : undefined}
            accessibilityHint={
              t.signedTicket ? "Shows your ticket QR code" : undefined
            }
          />
          {active && !booked && !missed && t.expiresAt ? (
            <SmallLine>{`Valid until ${formatDateTime(t.expiresAt)}.`}</SmallLine>
          ) : null}
          {active && t.carriedOver === true && look !== "closed" ? (
            <SmallLine>
              {`Kept from an earlier session: you keep #${t.label} and are seen first.`}
            </SmallLine>
          ) : null}
          {active && t.paid && t.cancelRefundPct != null ? (
            <SmallLine>
              {t.cancelRefundPct >= 100
                ? "Cancelling now gives the full fee back."
                : t.cancelRefundPct > 0
                  ? `Cancelling now gives ${t.cancelRefundPct}% of the fee back.`
                  : "Cancelling now gives no refund."}
            </SmallLine>
          ) : null}
        </Group>
      ) : null}

      {/* The offer comes after the stub: the ticket itself stays on the
          first screen (phone review 2026-12-06). */}
      {(look === "far" || look === "near") && !offline && payments ? (
        <SkipAheadCard
          t={t}
          onPress={() =>
            router.push(
              payHref({
                kind: "upgrade",
                queueId: t.queueId,
                tokenId: t.id,
              }),
            )
          }
        />
      ) : null}

      {booked ? (
        <Button
          title={
            t.cancelRefundPct != null && t.cancelRefundPct > 0
              ? `Cancel pass · ${t.cancelRefundPct}% back`
              : "Cancel pass · no refund"
          }
          variant="danger"
          loading={cancel.isPending}
          needsNetwork
          onPress={() => void onCancel()}
          style={styles.linkStart}
        />
      ) : null}

      {codeSheet}

      {/* ALR-06: a one-time setup step, shown once as a sheet (Profile keeps
          a permanent "Alerts and battery" row). */}
      <Sheet
        visible={showTip}
        onDismiss={() => tip.set(true)}
        title="Let alerts arrive on time"
      >
        <ThemedText type="body">
          Allow QPeer to run in the background. In the list, find QPeer and
          choose "Don't optimise" (or "Not optimised").
        </ThemedText>
        <Button
          title="Open battery settings"
          size="large"
          onPress={() => {
            tip.set(true);
            void openBatterySettings();
          }}
        />
        <Button title="Not now" variant="link" onPress={() => tip.set(true)} />
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerTitle: { flexShrink: 1 },
  row: { flexDirection: "row", gap: Spacing.twoHalf, alignItems: "center" },
  flex: { flex: 1 },
  centre: { textAlign: "center" },
  staleRow: { minHeight: 24, justifyContent: "center" },
  linkStart: { alignSelf: "flex-start", paddingHorizontal: 0 },
  // Directions, then Leave well apart from it and from the bottom bar.
  calledLinks: { alignItems: "flex-start", gap: Spacing.four },
  qrBlock: { alignItems: "center", gap: Spacing.two },
  // The QR's quiet zone stays pure white in both themes so scanners read it.
  qrBox: {
    backgroundColor: PrintColors.paper,
    borderRadius: Radius.alert,
    overflow: "hidden",
  },
});
