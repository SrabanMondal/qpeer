import {
  AUTO_CLOSE_WARNING_MS,
  type ConsoleState,
  type ConsoleToken,
  closeSummary,
  type QueueLiveSummary,
  type QueueSettings,
  reservationsAvailable,
} from "@qpeer/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  type Href,
  useFocusEffect,
  useNavigation,
  useRouter,
} from "expo-router";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Icon,
  IconButton,
  LoadingState,
  type MenuItem,
  OverflowMenu,
  type OverflowMenuHandle,
  Screen,
  Snackbar,
  SummaryRow,
  SummaryRows,
  TimeText,
} from "@/components/ui";
import { RIPPLE_ALPHA, Spacing, Target } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
  type ConsoleCommand,
  queryKeys,
  storeConsole,
  useConsole,
  useConsoleCommand,
  useMyBusinesses,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatRupees } from "@/lib/format";
import { useLiveSocket } from "@/lib/live";
import { useOffline } from "@/lib/network";
import { usePaymentsEnabled } from "@/lib/payments-switch";
import { queueStateText } from "@/lib/place-format";
import {
  formatClock,
  formatCountdown,
  formatMinutes,
  useNow,
} from "@/lib/queue-format";
import { useStored } from "@/lib/storage";
import { showErrorToast, showToast } from "@/lib/toast";
import {
  ConsoleAlert,
  callTitle,
  nextToCall,
  PersonRow,
  shownLabel,
  tokenLines,
  waitingLine,
} from "@/screens/console-parts";
import {
  AddPersonSheet,
  CloseDaySheet,
  SwitchQueueSheet,
} from "@/screens/console-sheets";
import { StaffRejoinSheet } from "@/screens/staff-rejoin";

/** People shown under NEXT UP; "See all" opens the full list. */
const NEXT_UP_ROWS = 3;
/** Missed turns shown as alert rows; the rest are in the full list. */
const MISSED_ALERTS = 2;

type ConsoleQueue = {
  id: string;
  name: string;
  businessName: string;
  settings: QueueSettings | null;
  /** The map snapshot (≤ ~30 s old) for the Switch queue sheet. */
  live: QueueLiveSummary | null;
};

function useConsoleQueues() {
  const list = useMyBusinesses();
  const queues: ConsoleQueue[] = [];
  for (const b of list.data?.items ?? []) {
    for (const q of b.queues) {
      if (q.status !== "active") continue;
      queues.push({
        id: q.id,
        name: q.name,
        businessName: b.name,
        settings: q.settings ?? null,
        live: q.live ?? null,
      });
    }
  }
  return { list, queues };
}

/** The full list of who is waiting (pushed over the tabs). */
function waitingHref(queueId: string): Href {
  return `/queue/${encodeURIComponent(queueId)}/waiting` as Href;
}

/**
 * Business mode Queue tab: the staff console (guide §4.4, `console-calm`).
 * "Who's with me, who's next?": the person at my counter big, the next
 * three, and one 72 dp button that calls the next person (and counts the
 * current one as served). Rare actions live in ⋮.
 */
export function QueueConsole() {
  const router = useRouter();
  const { list, queues } = useConsoleQueues();
  // C1: the chosen queue is remembered across restarts.
  const remembered = useStored("consoleQueue");
  const offline = useOffline();
  const selected = remembered.value ?? null;
  const current = queues.find((q) => q.id === selected) ?? queues[0] ?? null;

  if (list.isPending) {
    return (
      <Screen bottomInset={false}>
        {offline ? (
          <EmptyState
            icon="cloud_off"
            title="The console needs internet"
            message="Your queues show as soon as you're online."
          />
        ) : (
          <LoadingState label="Loading your queues…" />
        )}
      </Screen>
    );
  }
  if (list.isError) {
    return (
      <Screen bottomInset={false}>
        <ErrorState
          title="Could not load your queues"
          error={list.error}
          onRetry={() => list.refetch()}
          retrying={list.isFetching}
        />
      </Screen>
    );
  }
  if (!current) {
    const first = list.data.items[0];
    return (
      <Screen bottomInset={false}>
        {first ? (
          <EmptyState
            icon="queue"
            title="Create a queue first"
            message="The console runs a queue: call the next person, pause, and see who is waiting."
            action={
              <Button
                title="Create a queue"
                icon="add"
                onPress={() =>
                  router.push({
                    pathname: "/business/[id]/new-queue",
                    params: { id: first.id },
                  })
                }
              />
            }
          />
        ) : (
          <EmptyState
            icon="storefront"
            title="Set up your business first"
            message="Add your business and a queue, then run it from here."
            action={
              <Button
                title="Create business"
                icon="add"
                onPress={() => router.push("/business/new")}
              />
            }
          />
        )}
      </Screen>
    );
  }

  const manyBusinesses = new Set(queues.map((q) => q.businessName)).size > 1;
  return (
    <ConsoleBody
      // A different queue starts with fresh local state (counter, sheets).
      key={current.id}
      queue={current}
      queues={queues.map((q) => ({
        id: q.id,
        title: q.name,
        // Its state first ("Open · 14 waiting", "Paused", "Closed").
        subtitle: [queueStateText(q.live), manyBusinesses ? q.businessName : ""]
          .filter(Boolean)
          .join(" · "),
      }))}
      onPickQueue={(id) => remembered.set(id)}
      refreshList={() => {
        void list.refetch();
      }}
    />
  );
}

/** What the last Call did, for the Undo snackbar ("#6 served · #7 called"). */
type LastCall = {
  served: string | null;
  called: string | null;
  undoUntil: number | null;
};

function ConsoleBody({
  queue,
  queues,
  onPickQueue,
  refreshList,
}: {
  queue: ConsoleQueue;
  queues: { id: string; title: string; subtitle: string }[];
  onPickQueue: (id: string) => void;
  refreshList: () => void;
}) {
  const uid = useAuth().user?.uid ?? null;
  const router = useRouter();
  const offline = useOffline();
  const queryClient = useQueryClient();
  const consoleQ = useConsole(queue.id);
  const command = useConsoleCommand(queue.id);
  const [counter, setCounter] = useState(1);
  // R2: the rejoin sheet: closed, open blank, or for one missed ticket.
  const [rejoinFor, setRejoinFor] = useState<RejoinTarget>(null);
  const [sheet, setSheet] = useState<"add" | "close" | "queues" | null>(null);
  const [lastCall, setLastCall] = useState<LastCall | null>(null);
  const ownNoShows = useRef(new Set<string>());
  const seenGrace = useRef<Set<string> | null>(null);
  const counterMenu = useRef<OverflowMenuHandle>(null);
  const state = consoleQ.data;
  const navigation = useNavigation();

  const live = useLiveSocket({
    queueId: queue.id,
    query: "console=1",
    enabled: uid !== null,
    onOpen: () => {
      void consoleQ.refetch();
    },
    onMessage: (m) => {
      if (m.type === "queue" && m.console.queueId === queue.id) {
        storeConsole(queryClient, uid, m.console);
      }
    },
  });

  const refetchConsole = consoleQ.refetch;
  useFocusEffect(
    useCallback(() => {
      const s = queryClient.getQueryState(queryKeys.console(uid, queue.id));
      if (s && Date.now() - s.dataUpdatedAt > 2000) void refetchConsole();
    }, [queryClient, uid, queue.id, refetchConsole]),
  );

  // ALR-07: a small notice when someone lands in the late list.
  useEffect(() => {
    if (!state) return;
    const ids = new Set(state.grace.map((g) => g.id));
    const before = seenGrace.current;
    seenGrace.current = ids;
    if (!before) return;
    const fresh = state.grace.filter(
      (g) => !before.has(g.id) && !ownNoShows.current.has(g.id),
    );
    if (fresh.length > 0) {
      showToast({
        title: `${shownLabel(fresh[0].label)} is late`,
        message: "Tap Admit when they arrive.",
        tone: "warning",
      });
    }
  }, [state]);

  const undoActive = state?.undoUntil != null;
  // Ticks every second for the undo and late countdowns, else every 30 s.
  const fast = Boolean(undoActive || (state && state.grace.length > 0));
  const now = useNow(true, fast ? 1000 : 30_000);

  // C3: the ticket scanner (works offline: signature check on the phone).
  const onVerify = useCallback(
    () => router.push(`/queue/${encodeURIComponent(queue.id)}/verify` as Href),
    [router, queue.id],
  );

  const busy = command.isPending || offline;
  const run = useCallback(
    async (cmd: ConsoleCommand, errorTitle: string) => {
      if (command.isPending || offline) return false;
      if (cmd.kind === "token" && cmd.action === "no-show") {
        ownNoShows.current.add(cmd.tokenId);
      }
      try {
        await command.mutateAsync(cmd);
        return true;
      } catch (e) {
        showErrorToast(errorTitle, e);
        void refetchConsole();
        return false;
      }
    },
    [command, offline, refetchConsole],
  );

  const status = state?.status ?? null;
  const multi = (state?.counters ?? 1) > 1;
  const atCounterNo = Math.min(counter, state?.counters ?? 1);
  const atCounter = state ? servingAt(state, atCounterNo) : undefined;

  const onUrgent = useCallback(async () => {
    if (!state) return;
    const left = state.triageLeftToday;
    const ok = await ConfirmDialog.show({
      title: "Add an urgent case?",
      message: `They go to the front of the line, before everyone waiting, with a T number. ${left} left today.`,
      confirmLabel: "Add to the front",
      destructive: false,
    });
    if (!ok) return;
    if (await run({ kind: "triage" }, "Could not add the urgent case")) {
      showToast({ title: "Urgent case added at the front", tone: "success" });
    }
  }, [state, run]);

  // The app bar (console-calm): queue name and "Counter N ▾", a labelled
  // Pause / Resume, the ticket scanner, and ⋮ with the rare actions.
  useLayoutEffect(() => {
    const menu: MenuItem[] = [];
    if (state && status !== "closed") {
      if (atCounter && status === "open") {
        menu.push({
          label: `Skip ${shownLabel(atCounter.label)} for now`,
          onPress: () =>
            void run(
              { kind: "token", action: "skip", tokenId: atCounter.id },
              "Could not skip",
            ),
        });
      }
      menu.push({ label: "Add a person", onPress: () => setSheet("add") });
      menu.push({
        label: `Add an urgent case · ${state.triageLeftToday} left`,
        disabled: state.triageLeftToday <= 0,
        onPress: () => void onUrgent(),
      });
      menu.push({
        label: "Rejoin a ticket by number",
        onPress: () => setRejoinFor({ token: null }),
      });
    }
    if (multi && status !== "closed") {
      menu.push({
        label: "Switch counter",
        onPress: () => counterMenu.current?.open(),
      });
    }
    if (queues.length > 1) {
      menu.push({ label: "Switch queue", onPress: () => setSheet("queues") });
    }
    // C3: the ticket scanner is rare (offline check of a shown ticket), so it
    // lives here; the app-bar icon shows the queue QR (phone review 3).
    menu.push({ label: "Scan a ticket", onPress: onVerify });
    if (state && status !== "closed") {
      menu.push({
        label: "Close for the day",
        destructive: true,
        onPress: () => setSheet("close"),
      });
    }

    navigation.setOptions({
      headerTitle: () => (
        <ConsoleTitle
          name={queue.name}
          businessName={queue.businessName}
          counters={state?.counters ?? 1}
          counter={atCounterNo}
          onCounter={setCounter}
          menuRef={counterMenu}
        />
      ),
      headerRight: () => (
        <View style={styles.appBarActions}>
          {status === "open" || status === "paused" ? (
            <Button
              title={status === "paused" ? "Resume" : "Pause"}
              icon={status === "paused" ? "play_arrow" : "pause"}
              variant="outlined"
              disabled={busy}
              onPress={() =>
                void run(
                  {
                    kind: "queue",
                    action: status === "paused" ? "resume" : "pause",
                  },
                  status === "paused" ? "Could not resume" : "Could not pause",
                )
              }
              style={styles.pausePill}
            />
          ) : null}
          <IconButton
            icon="qr_code_2"
            accessibilityLabel="Show queue QR code"
            color="onSurface"
            onPress={() =>
              router.push({
                pathname: "/queue/[id]/qr",
                params: { id: queue.id },
              })
            }
          />
          {menu.length > 0 ? (
            <OverflowMenu
              accessibilityLabel="More console actions"
              disabled={busy}
              items={menu}
            />
          ) : null}
        </View>
      ),
    });
  }, [
    navigation,
    queue,
    queues.length,
    state,
    status,
    atCounter,
    atCounterNo,
    multi,
    busy,
    run,
    onUrgent,
    onVerify,
    router,
  ]);
  // Leaving (another queue, or no console): the tab's own title comes back.
  useLayoutEffect(
    () => () =>
      navigation.setOptions({
        headerTitle: "Queue console",
        headerRight: undefined,
      }),
    [navigation],
  );

  if (!state) {
    return (
      <Screen bottomInset={false}>
        {consoleQ.isError ? (
          <ErrorState
            title="Could not load the console"
            error={consoleQ.error}
            onRetry={() => consoleQ.refetch()}
            retrying={consoleQ.isFetching}
          />
        ) : (
          <LoadingState label="Loading the console…" />
        )}
      </Screen>
    );
  }

  // `now` is server-corrected (B9), so the undo window matches the server's.
  const undoLeft =
    state.undoUntil !== null ? Math.max(0, state.undoUntil - now) : 0;
  const showUndo = undoLeft > 0 && state.status !== "closed";

  /** Call next: counts the person at my counter as served, calls the next. */
  const callNext = async () => {
    if (command.isPending || offline) return;
    const served = atCounter?.label ?? null;
    try {
      const after = await command.mutateAsync({
        kind: "queue",
        action: "next",
        counter: multi ? atCounterNo : undefined,
      });
      // Called = whoever is at this counter now and wasn't before.
      const atNow = servingAt(after, atCounterNo)?.label ?? null;
      setLastCall({
        served,
        called: atNow !== null && atNow !== served ? atNow : null,
        undoUntil: after.undoUntil,
      });
    } catch (e) {
      showErrorToast("Could not call the next person", e);
      void consoleQ.refetch();
    }
  };

  /**
   * Didn't come: the person gets the late window, and staff are told so
   * right away ("#4 has 10 min to come back"), with the real length from
   * the server's answer (the queue's grace setting as a fallback).
   */
  const noShow = async (t: ConsoleToken) => {
    if (command.isPending || offline) return;
    ownNoShows.current.add(t.id);
    try {
      const after = await command.mutateAsync({
        kind: "token",
        action: "no-show",
        tokenId: t.id,
      });
      const late = after.grace.find((g) => g.id === t.id);
      const min =
        late?.graceUntil != null
          ? Math.round((late.graceUntil - after.updatedAt) / 60_000)
          : (queue.settings?.graceMinutes ?? null);
      showToast({
        title:
          min !== null && min > 0
            ? `${shownLabel(t.label)} has ${formatMinutes(min)} to come back`
            : `${shownLabel(t.label)} is marked late`,
        message: "Tap Admit when they arrive.",
      });
    } catch (e) {
      showErrorToast("Could not mark as didn't come", e);
      void consoleQ.refetch();
    }
  };

  const closed = state.status === "closed";
  const paused = state.status === "paused";

  return (
    <View style={styles.fill}>
      <Screen
        bottomInset={false}
        refreshing={consoleQ.isRefetching}
        onRefresh={() => {
          void consoleQ.refetch();
          refreshList();
        }}
        bottomBar={
          <ConsoleBar
            state={state}
            busy={busy}
            pending={command.isPending}
            atCounter={atCounter}
            undo={
              showUndo
                ? {
                    message: undoMessage(state, lastCall),
                    left: undoLeft,
                    onUndo: () =>
                      void run(
                        { kind: "queue", action: "undo-next" },
                        "Could not undo",
                      ),
                  }
                : null
            }
            onCall={() => void callNext()}
            run={run}
          />
        }
      >
        {offline ? (
          <ConsoleAlert
            icon="cloud_off"
            title="Offline."
            message={`Showing the queue as of ${formatClock(state.updatedAt)}. Actions come back when you're online.`}
          />
        ) : null}
        <View style={[styles.body, offline ? styles.greyed : null]}>
          {closed ? (
            <ClosedView state={state} queue={queue} />
          ) : (
            <OpenView
              state={state}
              paused={paused}
              live={live === "live"}
              busy={busy}
              now={now}
              atCounter={atCounter}
              counter={atCounterNo}
              run={run}
              onRejoin={setRejoinFor}
              onSeeAll={() => router.push(waitingHref(queue.id))}
              onNoShow={(t) => void noShow(t)}
            />
          )}
        </View>
      </Screen>
      <StaffRejoinSheet
        visible={rejoinFor !== null}
        queueId={queue.id}
        prefill={rejoinFor?.token ?? null}
        onClose={() => setRejoinFor(null)}
        onScan={onVerify}
      />
      <AddPersonSheet
        visible={sheet === "add"}
        queueId={queue.id}
        onClose={() => setSheet(null)}
      />
      <CloseDaySheet
        visible={sheet === "close"}
        queueName={queue.name}
        summary={closeSummary(state, now)}
        busy={command.isPending}
        onClose={() => setSheet(null)}
        onConfirm={() =>
          void run({ kind: "queue", action: "close" }, "Could not close").then(
            (ok) => {
              if (ok) setSheet(null);
            },
          )
        }
      />
      {queues.length > 1 ? (
        <SwitchQueueSheet
          visible={sheet === "queues"}
          queues={queues}
          currentId={queue.id}
          onPick={onPickQueue}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </View>
  );
}

/** Who is at this counter (with one counter: whoever was called). */
function servingAt(
  state: ConsoleState,
  counter: number,
): ConsoleToken | undefined {
  return (
    state.serving.find((s) => s.counter === counter) ??
    (state.counters > 1 ? undefined : state.serving[0])
  );
}

/**
 * "#6 served · #7 called" (what the last Call did) for the snackbar. Only
 * what really happened: the server's record of that Call, or (older server)
 * what this phone saw it do. Never a guess from the lists: "#5 called" once
 * showed for a Call that only served #7 while #5 was late.
 */
function undoMessage(state: ConsoleState, last: LastCall | null): string {
  const mine = last && last.undoUntil === state.undoUntil ? last : null;
  const done =
    state.lastNext ??
    (mine
      ? { served: mine.served ? [mine.served] : [], called: mine.called }
      : null);
  const parts = done
    ? [
        ...done.served.map((l) => `${shownLabel(l)} served`),
        done.called ? `${shownLabel(done.called)} called` : null,
      ].filter(Boolean)
    : [];
  return parts.length > 0 ? parts.join(" · ") : "Done";
}

/** Which rejoin form is open (a blank one, or for one missed ticket). */
type RejoinTarget = { token: ConsoleToken | null } | null;

/**
 * The app bar title: the queue's name and, with several counters, "Counter
 * 2 ▾" (opens the counter menu); with one counter, the business name.
 */
function ConsoleTitle({
  name,
  businessName,
  counters,
  counter,
  onCounter,
  menuRef,
}: {
  name: string;
  businessName: string;
  counters: number;
  counter: number;
  onCounter: (c: number) => void;
  menuRef: RefObject<OverflowMenuHandle | null>;
}) {
  const theme = useTheme();
  const title = (
    <ThemedText type="title" numberOfLines={1}>
      {name}
    </ThemedText>
  );
  if (counters <= 1) {
    return (
      <View style={styles.title} accessibilityRole="header">
        {title}
        <ThemedText type="small" themeColor="muted" numberOfLines={1}>
          {businessName}
        </ThemedText>
      </View>
    );
  }
  return (
    <OverflowMenu
      ref={menuRef}
      accessibilityLabel="Switch counter"
      items={Array.from({ length: counters }, (_, i) => ({
        label: `Counter ${i + 1}`,
        selected: i + 1 === counter,
        onPress: () => onCounter(i + 1),
      }))}
      trigger={(open) => (
        <Pressable
          onPress={open}
          accessibilityRole="button"
          accessibilityLabel={`${name}, you are at counter ${counter}. Switch counter`}
          android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
          style={styles.title}
        >
          {title}
          <View style={styles.counterLine}>
            <ThemedText type="small" themeColor="muted">
              {`Counter ${counter}`}
            </ThemedText>
            <Icon name="arrow_drop_down" size={20} color="muted" />
          </View>
        </Pressable>
      )}
    />
  );
}

/**
 * The pinned bar: the Undo snackbar (30 s) above one muted line that says
 * what the tap does, and the state's one primary action: the 72 dp ink
 * Call while open, green "Resume calling" while paused, QR code + green
 * "Open queue" while closed.
 */
function ConsoleBar({
  state,
  busy,
  pending,
  atCounter,
  undo,
  onCall,
  run,
}: {
  state: ConsoleState;
  /** Offline or a command running: the actions wait. */
  busy: boolean;
  /** A command is running: the spinner sits on the button. */
  pending: boolean;
  atCounter: ConsoleToken | undefined;
  undo: { message: string; left: number; onUndo: () => void } | null;
  onCall: () => void;
  run: (cmd: ConsoleCommand, errorTitle: string) => Promise<boolean>;
}) {
  const snack = undo ? (
    <Snackbar
      message={undo.message}
      actionLabel={`Undo ${formatCountdown(undo.left)}`}
      actionAccessibilityLabel={`Undo: ${undo.message}`}
      onAction={busy ? undefined : undo.onUndo}
    />
  ) : null;

  if (state.status === "closed") {
    return (
      <View style={styles.barRow}>
        {/* The queue QR is the app-bar icon in every state (phone review 3). */}
        <Button
          title="Open queue"
          variant="green"
          size="large"
          loading={pending}
          disabled={busy}
          needsNetwork
          onPress={() =>
            void run({ kind: "queue", action: "open" }, "Could not open")
          }
          style={styles.flex}
        />
      </View>
    );
  }

  if (state.status === "paused") {
    return (
      <View style={styles.bar}>
        {snack}
        <ThemedText type="small" themeColor="muted" style={styles.hint}>
          Customers see "Your place is kept"
        </ThemedText>
        <Button
          title="Resume calling"
          variant="green"
          size="hero"
          loading={pending}
          disabled={busy}
          needsNetwork
          onPress={() =>
            void run({ kind: "queue", action: "resume" }, "Could not resume")
          }
        />
      </View>
    );
  }

  const next = nextToCall(state);
  const title = callTitle(next, atCounter);
  // Nobody to call or serve: no button (the body says so once).
  if (title === null)
    return snack ? <View style={styles.bar}>{snack}</View> : null;
  // "#6 will count as served" only above "Call #7"; "Mark #6 served"
  // already says it.
  const hint =
    atCounter && next
      ? `${shownLabel(atCounter.label)} will count as served`
      : null;
  return (
    <View style={styles.bar}>
      {snack}
      {hint ? (
        <ThemedText
          type="small"
          themeColor="muted"
          style={styles.hint}
          accessibilityLiveRegion="polite"
        >
          {hint}
        </ThemedText>
      ) : null}
      <Button
        title={title}
        size="hero"
        loading={pending}
        disabled={busy}
        needsNetwork
        onPress={onCall}
      />
    </View>
  );
}

/** Open or paused: with you now, the alerts, next up. */
function OpenView({
  state,
  paused,
  live,
  busy,
  now,
  atCounter,
  counter,
  run,
  onRejoin,
  onSeeAll,
  onNoShow,
}: {
  state: ConsoleState;
  paused: boolean;
  live: boolean;
  busy: boolean;
  now: number;
  atCounter: ConsoleToken | undefined;
  counter: number;
  run: (cmd: ConsoleCommand, errorTitle: string) => Promise<boolean>;
  onRejoin: (t: RejoinTarget) => void;
  onSeeAll: () => void;
  onNoShow: (t: ConsoleToken) => void;
}) {
  // B20: warn 15 min before the auto-close; "Keep open" adds an hour.
  const autoCloseAt = state.autoCloseAt ?? null;
  const closingSoon =
    autoCloseAt !== null && now >= autoCloseAt - AUTO_CLOSE_WARNING_MS;
  const missed = [...(state.missed ?? [])]
    .filter((t) => !t.rejoined)
    .sort((a, b) => (b.missedAt ?? 0) - (a.missedAt ?? 0));
  const others = state.serving.filter(
    (s) => s.counter !== null && s.counter !== counter,
  );
  const next = state.waiting.slice(0, NEXT_UP_ROWS);
  // Nobody with you and nobody waiting: one calm line and one hint instead
  // of "Nobody" in every section (phone review 2026-12-06).
  const empty = !atCounter && state.waiting.length === 0;
  const othersLine = othersText(others);
  // "See all" only when the full list holds more than this screen: people
  // waiting (with "Move back a few places"), missed turns beyond the alert
  // rows (or already rejoined), Priority Passes not checked in (phone
  // review 4: a lone "See all" under the late rows led to nothing new).
  const shownMissed = Math.min(missed.length, MISSED_ALERTS);
  const seeAll =
    state.waiting.length > 0 ||
    (state.missed?.length ?? 0) > shownMissed ||
    (state.counts.booked ?? 0) > 0;
  const seeAllLink = seeAll ? (
    <Button
      title="See all"
      variant="link"
      onPress={onSeeAll}
      accessibilityLabel={
        state.waiting.length > 0 ? "See everyone waiting" : "See the full list"
      }
    />
  ) : null;

  return (
    <>
      {paused ? (
        <ConsoleAlert
          icon="pause"
          title="Paused."
          message="Nobody is called. New walk-ins can't join. Everyone keeps their place."
        />
      ) : null}
      {!live ? (
        <ThemedText type="small" themeColor="muted">
          Live updates are reconnecting. Pull down to refresh.
        </ThemedText>
      ) : null}

      {empty ? (
        <View style={styles.emptyState}>
          <ThemedText type="title" accessibilityRole="header">
            Nobody waiting
          </ThemedText>
          {/* The queue QR is the app-bar icon (phone review 3). */}
          {paused ? null : (
            <ThemedText type="body" themeColor="muted">
              Share your QR code so people can join.
            </ThemedText>
          )}
          {othersLine ? (
            <ThemedText type="small" themeColor="muted">
              {othersLine}
            </ThemedText>
          ) : null}
        </View>
      ) : !paused || atCounter ? (
        <WithYouNow
          token={atCounter}
          busy={busy}
          onNoShow={onNoShow}
          othersLine={othersLine}
        />
      ) : null}

      {missed.slice(0, MISSED_ALERTS).map((t) => (
        <ConsoleAlert
          key={t.id}
          title={`${shownLabel(t.label)}${t.holderName ? ` ${t.holderName}` : ""}`}
          message="missed the turn"
          actionLabel="Rejoin"
          actionA11y={`Put ${shownLabel(t.label)} back in line`}
          actionDisabled={busy}
          onAction={() => onRejoin({ token: t })}
        />
      ))}
      {missed.length > MISSED_ALERTS ? (
        <ThemedText type="small" themeColor="muted">
          {`${missed.length - MISSED_ALERTS} more missed earlier. They are in the full list.`}
        </ThemedText>
      ) : null}

      {state.grace.map((t) => (
        <ConsoleAlert
          key={t.id}
          icon="schedule"
          title={`${shownLabel(t.label)}${t.holderName ? ` ${t.holderName}` : ""}`}
          message={
            t.graceUntil !== null && t.graceUntil > now
              ? `is late · ${formatCountdown(t.graceUntil - now)} left to come`
              : "is late · time is up"
          }
          actionLabel="Admit"
          actionA11y={`Admit ${shownLabel(t.label)}`}
          actionDisabled={busy}
          onAction={() =>
            void run(
              { kind: "token", action: "admit", tokenId: t.id },
              "Could not admit",
            )
          }
        />
      ))}

      {closingSoon && autoCloseAt !== null ? (
        <ConsoleAlert
          icon="schedule"
          title={
            now >= autoCloseAt
              ? "Closing now."
              : `Closes by itself at ${formatClock(autoCloseAt)}.`
          }
          message="Opening hours are over. Tickets still waiting end as on Close."
          actionLabel="Keep open"
          actionA11y="Keep the queue open for another hour"
          actionDisabled={busy}
          onAction={() =>
            void run(
              { kind: "queue", action: "keep-open" },
              "Could not keep the queue open",
            ).then((ok) => {
              if (ok) {
                showToast({
                  title: "Kept open for another hour",
                  tone: "success",
                });
              }
            })
          }
        />
      ) : null}

      {empty ? (
        // Same place as in the summary row below: right, never alone on the left.
        seeAllLink ? (
          <View style={styles.end}>{seeAllLink}</View>
        ) : null
      ) : (
        <View style={styles.section}>
          <ThemedText type="overline" themeColor="muted">
            Next up
          </ThemedText>
          {next.length === 0 ? (
            <ThemedText type="body" themeColor="muted" style={styles.empty}>
              Nobody waiting
            </ThemedText>
          ) : (
            <View>
              {next.map((t) => (
                <PersonRow key={t.id} token={t} now={now} />
              ))}
            </View>
          )}
          {/* Said once: an empty list already says "Nobody waiting". */}
          {next.length > 0 || seeAllLink ? (
            <View style={styles.foot}>
              <ThemedText
                type="small"
                themeColor="muted"
                style={styles.flex}
                accessibilityLiveRegion="polite"
              >
                {next.length > 0 ? waitingLine(state, now) : ""}
              </ThemedText>
              {seeAllLink}
            </View>
          ) : null}
        </View>
      )}
    </>
  );
}

/** "Counter 2 has #5 · Asha" for the other counters, or "". */
function othersText(others: ConsoleToken[]): string {
  return others
    .map(
      (o) =>
        `Counter ${o.counter} has ${shownLabel(o.label)}${o.holderName ? ` · ${o.holderName}` : ""}`,
    )
    .join(". ");
}

/**
 * WITH YOU NOW: the big number, the name and when they were called, and a
 * red "Didn't come". With several counters, one quiet line for the others.
 */
function WithYouNow({
  token,
  busy,
  onNoShow,
  othersLine,
}: {
  token: ConsoleToken | undefined;
  busy: boolean;
  onNoShow: (t: ConsoleToken) => void;
  /** "Counter 2 has #5 · Asha", or "". */
  othersLine: string;
}) {
  if (!token) {
    // Someone is waiting (the empty console has its own line).
    return (
      <View style={styles.now}>
        <ThemedText type="overline" themeColor="muted">
          With you now
        </ThemedText>
        <ThemedText type="title" themeColor="muted">
          Nobody yet
        </ThemedText>
        <ThemedText type="small" themeColor="muted">
          Call the next person when you're ready.
        </ThemedText>
        {othersLine ? (
          <ThemedText type="small" themeColor="muted">
            {othersLine}
          </ThemedText>
        ) : null}
      </View>
    );
  }
  const lines = tokenLines(token, Date.now());
  const name = token.holderName ?? lines.title;
  const called = token.calledAt ? `called ${formatClock(token.calledAt)}` : "";
  return (
    <View style={styles.now}>
      <ThemedText type="overline" themeColor="muted">
        With you now
      </ThemedText>
      <View
        style={styles.nowRow}
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={`With you now: ${shownLabel(token.label)}, ${name}${called ? `, ${called}` : ""}`}
      >
        <ThemedText type="heroNumber">{shownLabel(token.label)}</ThemedText>
        <View style={styles.who}>
          <ThemedText type="title" numberOfLines={2}>
            {name}
          </ThemedText>
          {called ? (
            <TimeText type="small" themeColor="muted">
              {called}
            </TimeText>
          ) : null}
        </View>
      </View>
      <View style={styles.start}>
        <Button
          title="Didn't come"
          variant="danger"
          disabled={busy}
          accessibilityLabel={`${shownLabel(token.label)} didn't come`}
          onPress={() => onNoShow(token)}
        />
      </View>
      {othersLine ? (
        <ThemedText type="small" themeColor="muted">
          {othersLine}
        </ThemedText>
      ) : null}
    </View>
  );
}

/**
 * Closed, start of day (console-4): a plain statement, what customers will
 * meet, the tickets kept from last time, and the bar's green "Open queue".
 */
function ClosedView({
  state,
  queue,
}: {
  state: ConsoleState;
  queue: ConsoleQueue;
}) {
  const router = useRouter();
  const payments = usePaymentsEnabled();
  const s = queue.settings;
  const kept = state.waiting.filter((t) => t.carriedOver);
  const keptLabels = kept.slice(0, 3).map((t) => shownLabel(t.label));
  const keptRest =
    kept.length > 3
      ? `${keptLabels.join(", ")} and ${kept.length - 3} more`
      : keptLabels.join(" and ");
  return (
    <>
      <View style={styles.closedHead}>
        {/* One word for the state (phone review 2026-12-06): no "Not open
            yet" overline over "… is closed". */}
        <ThemedText type="question" accessibilityRole="header">
          {`${queue.name} is closed`}
        </ThemedText>
        <ThemedText type="body" themeColor="muted">
          Open it to start today's session. Customers can then scan your QR code
          and join.
        </ThemedText>
      </View>
      <SummaryRows>
        {kept.length > 0 ? (
          <SummaryRow
            icon="confirmation_number"
            value={
              kept.length === 1
                ? "1 ticket kept"
                : `${kept.length} tickets kept`
            }
            rest={`from last time · ${keptRest} ${kept.length === 1 ? "is" : "are"} served first`}
          />
        ) : null}
        {s ? (
          <>
            <SummaryRow
              icon="directions_walk"
              value="Walk in, free"
              rest={`within ${s.joinRadiusM} m`}
            />
            {payments && reservationsAvailable(s) ? (
              <SummaryRow
                icon="home"
                value="Reserve from home"
                rest={formatRupees(s.reservationFeePaise)}
              />
            ) : null}
            <SummaryRow
              icon="schedule"
              value={`About ${formatMinutes(s.serviceMinutesHint)}`}
              rest={`per person · ${s.counters === 1 ? "1 counter" : `${s.counters} counters`}`}
            />
          </>
        ) : null}
      </SummaryRows>
      <View style={styles.start}>
        <Button
          title="Change these settings"
          variant="link"
          flush
          onPress={() =>
            router.push({ pathname: "/queue/[id]", params: { id: queue.id } })
          }
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  body: { gap: Spacing.three },
  greyed: { opacity: 0.5 },
  appBarActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.half,
  },
  pausePill: { paddingHorizontal: Spacing.three },
  title: {
    minHeight: Target.min,
    justifyContent: "center",
    paddingRight: Spacing.two,
  },
  counterLine: { flexDirection: "row", alignItems: "center" },
  bar: { gap: Spacing.two },
  barRow: { flexDirection: "row", gap: Spacing.twoHalf },
  hint: { textAlign: "center" },
  now: { gap: Spacing.half, paddingTop: Spacing.one },
  nowRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: Spacing.three,
  },
  who: { flex: 1, minWidth: 0, paddingBottom: Spacing.two },
  start: { alignItems: "flex-start" },
  end: { alignItems: "flex-end" },
  section: { gap: Spacing.one, paddingTop: Spacing.two },
  empty: { paddingVertical: Spacing.two },
  foot: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
  },
  closedHead: { gap: Spacing.two, paddingTop: Spacing.two },
  emptyState: { gap: Spacing.one, paddingTop: Spacing.two },
  flex: { flex: 1 },
});
