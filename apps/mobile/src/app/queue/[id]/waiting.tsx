import type { ConsoleToken } from "@qpeer/shared";
import { type Href, Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  Button,
  ErrorState,
  LoadingState,
  OverflowMenu,
  Screen,
} from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { type ConsoleCommand, useConsole, useConsoleCommand } from "@/lib/api";
import { useOffline } from "@/lib/network";
import { formatClock, formatDateTime, useNow } from "@/lib/queue-format";
import { showErrorToast } from "@/lib/toast";
import {
  PersonRow,
  shownLabel,
  tokenKind,
  waitingLine,
} from "@/screens/console-parts";
import { StaffRejoinSheet } from "@/screens/staff-rejoin";

/**
 * The console's "See all": everyone waiting in call order, the missed
 * turns (with Rejoin) and the tickets kept for next time. Each waiting row
 * has ⋮ → "Move back a few places". The console below keeps this list live.
 */
export default function WaitingListScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const consoleQ = useConsole(id);
  const command = useConsoleCommand(id);
  const offline = useOffline();
  const now = useNow(true, 30_000);
  const [rejoinFor, setRejoinFor] = useState<ConsoleToken | null>(null);
  const [rejoinOpen, setRejoinOpen] = useState(false);
  const state = consoleQ.data;
  const busy = command.isPending || offline;

  const run = async (cmd: ConsoleCommand, errorTitle: string) => {
    if (busy) return;
    try {
      await command.mutateAsync(cmd);
    } catch (e) {
      showErrorToast(errorTitle, e);
      void consoleQ.refetch();
    }
  };

  if (!state) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "Everyone waiting" }} />
        {consoleQ.isError ? (
          <ErrorState
            title="Could not load the list"
            error={consoleQ.error}
            onRetry={() => consoleQ.refetch()}
            retrying={consoleQ.isFetching}
          />
        ) : (
          <LoadingState />
        )}
      </Screen>
    );
  }

  const closed = state.status === "closed";
  const missed = [...(state.missed ?? [])].sort(
    (a, b) => (b.missedAt ?? 0) - (a.missedAt ?? 0),
  );
  const booked = state.counts.booked ?? 0;

  return (
    <Screen
      refreshing={consoleQ.isRefetching}
      onRefresh={() => {
        void consoleQ.refetch();
      }}
    >
      <Stack.Screen options={{ title: "Everyone waiting" }} />
      <View style={styles.head}>
        <ThemedText type="body" accessibilityLiveRegion="polite">
          {closed
            ? state.waiting.length > 0
              ? `${state.waiting.length} kept for next time`
              : "The queue is closed"
            : waitingLine(state, now)}
        </ThemedText>
        {booked > 0 ? (
          <ThemedText type="small" themeColor="muted">
            {`${booked === 1 ? "1 Priority Pass is" : `${booked} Priority Passes are`} paid but not checked in yet. They join the line when they check in.`}
          </ThemedText>
        ) : null}
      </View>

      {state.waiting.length === 0 ? (
        <ThemedText type="body" themeColor="muted">
          Nobody waiting. New joiners appear here at once.
        </ThemedText>
      ) : (
        <View>
          {state.waiting.map((t, i) => (
            <PersonRow
              key={t.id}
              token={t}
              now={now}
              lead={String(t.position ?? i + 1)}
              sub={`${tokenKind(t)} · joined ${t.carriedOver ? formatDateTime(t.joinedAt) : formatClock(t.joinedAt)}`}
              trailing={
                closed ? null : (
                  <OverflowMenu
                    accessibilityLabel={`Actions for ${shownLabel(t.label)}`}
                    disabled={busy}
                    items={[
                      {
                        label: "Move back a few places",
                        onPress: () =>
                          void run(
                            { kind: "token", action: "skip", tokenId: t.id },
                            "Could not move back",
                          ),
                      },
                    ]}
                  />
                )
              }
            />
          ))}
        </View>
      )}

      {missed.length > 0 ? (
        <View style={styles.section}>
          <ThemedText type="overline" themeColor="muted">
            Missed their turn
          </ThemedText>
          <View>
            {missed.map((t) => (
              <PersonRow
                key={t.id}
                token={t}
                now={now}
                sub={`missed ${t.missedAt ? formatClock(t.missedAt) : ""}${t.rejoined ? " · already rejoined once" : " · can rejoin once"}`}
                trailing={
                  t.rejoined || closed ? null : (
                    <Button
                      title="Rejoin"
                      variant="outlined"
                      disabled={busy}
                      accessibilityLabel={`Put ${shownLabel(t.label)} back in line`}
                      onPress={() => {
                        setRejoinFor(t);
                        setRejoinOpen(true);
                      }}
                    />
                  )
                }
              />
            ))}
          </View>
        </View>
      ) : null}

      <StaffRejoinSheet
        visible={rejoinOpen}
        queueId={id}
        prefill={rejoinFor}
        onClose={() => setRejoinOpen(false)}
        onScan={() =>
          router.push(`/queue/${encodeURIComponent(id)}/verify` as Href)
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: Spacing.one },
  section: { gap: Spacing.one, paddingTop: Spacing.three },
});
