import {
  isActiveState,
  type TokenState,
  type TokenSummary,
} from "@qpeer/shared";
import { useFocusEffect, useRouter } from "expo-router";
import { type ReactNode, useCallback } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  Button,
  ErrorState,
  Icon,
  LoadingState,
  Screen,
  TimeText,
} from "@/components/ui";
import { RIPPLE_ALPHA, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { type ActiveTicket, useActiveTickets } from "@/lib/active-ticket";
import { useMyTokens, useToken } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useOffline } from "@/lib/network";
import { formatAge, formatDateTime } from "@/lib/queue-format";
import { useSavedTickets } from "@/lib/storage";
import { canRateNow } from "@/screens/home/rate-card";
import { TicketBanner } from "@/screens/home/ticket-banner";

/** How an ended ticket ended, in the person's words (design guide §6). */
const ENDED: Partial<Record<TokenState, string>> = {
  SERVED: "Seen",
  LEFT: "You left",
  EXPIRED: "Expired",
  CANCELLED: "Cancelled",
  MISSED: "Missed",
};

/** An active ticket, its view fetched again while the tab shows it. */
function ActiveRow({ ticket }: { ticket: ActiveTicket }) {
  const fresh = useToken(ticket.id);
  const view = fresh.data ?? ticket.view;
  if (view && !isActiveState(view.state)) return null;
  return <TicketBanner ticket={{ ...ticket, view }} />;
}

/** An ended ticket: "#14 · OPD", the place and when, how it ended. */
function PastRow({ t, onPress }: { t: TokenSummary; onPress: () => void }) {
  const theme = useTheme();
  const ended = ENDED[t.state] ?? "Ended";
  const when = formatDateTime(t.endedAt ?? t.joinedAt);
  // Step 6: a visit that can still be rated (3 days) says so on its row;
  // the ticket's Done screen asks.
  const rate = canRateNow(t);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Ticket ${t.label}, ${t.queueName}, ${t.businessName}, ${when}. ${ended}${rate ? ". Rate your visit" : ""}`}
      android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
      style={[styles.past, { borderBottomColor: theme.outline }]}
    >
      <View style={styles.flex}>
        <ThemedText type="bodyStrong" numberOfLines={1}>
          {`#${t.label} · ${t.queueName}`}
        </ThemedText>
        <TimeText type="small" themeColor="muted" numberOfLines={1}>
          {`${t.businessName} · ${when}`}
        </TimeText>
      </View>
      {rate ? (
        <View style={styles.rate}>
          <Icon name="star" size={18} />
          <ThemedText type="smallStrong">Rate your visit</ThemedText>
        </View>
      ) : (
        <ThemedText type="small" themeColor="muted">
          {ended}
        </ThemedText>
      )}
    </Pressable>
  );
}

function Heading({ children }: { children: string }) {
  return (
    <ThemedText
      type="overline"
      themeColor="muted"
      accessibilityRole="header"
      style={styles.heading}
    >
      {children}
    </ThemedText>
  );
}

/**
 * Customer Tickets tab: your tickets (TOK-06, design guide §5). Active
 * tickets first, as on Home (the number in green, people before you, the
 * likely time), then earlier ones with how they ended. Offline, the
 * tickets saved on this phone.
 */
export function MyTokens() {
  const router = useRouter();
  const active = useMyTokens("active");
  const recent = useMyTokens("recent");
  const tickets = useActiveTickets();
  const uid = useAuth().user?.uid ?? null;
  const saved = useSavedTickets(uid);
  const offline = useOffline();

  const refetchActive = active.refetch;
  const refetchRecent = recent.refetch;
  useFocusEffect(
    useCallback(() => {
      void refetchActive();
      void refetchRecent();
    }, [refetchActive, refetchRecent]),
  );

  const open = (id: string) =>
    router.push({ pathname: "/token/[id]", params: { id } });
  const findPlace = () => router.navigate("/");

  const activeIds = new Set(tickets.map((t) => t.id));
  const past = (recent.data?.items ?? []).filter((t) => !activeIds.has(t.id));
  const newestSave = saved.tickets.find((t) => isActiveState(t.view.state));
  // Step 6 (EXT-01): staff added you and gave you a slip with a code.
  const slipLink = (
    <Button
      title="Have a slip from the counter?"
      variant="link"
      flush
      onPress={() =>
        router.push({ pathname: "/scan", params: { for: "claim" } })
      }
      accessibilityLabel="Have a slip from the counter? Put that ticket on this phone"
      style={styles.slip}
    />
  );

  let body: ReactNode;
  if (!active.data && tickets.length > 0) {
    // C1: no answer yet (offline, cold start): the tickets saved here.
    body = (
      <>
        <Heading>Now</Heading>
        {tickets.map((t) => (
          <TicketBanner key={t.id} ticket={t} />
        ))}
        {newestSave ? (
          <ThemedText type="small" themeColor="muted">
            {`Saved on this phone, updated ${formatAge(newestSave.savedAt)}.`}
          </ThemedText>
        ) : null}
      </>
    );
  } else if (active.isPending && offline) {
    body = (
      <Empty
        title="No saved tickets"
        text="Your tickets show here as soon as you're online."
      />
    );
  } else if (active.isPending) {
    body = <LoadingState label="Loading your tickets…" />;
  } else if (active.isError) {
    body = (
      <ErrorState
        title="Could not load your tickets"
        error={active.error}
        onRetry={() => active.refetch()}
        retrying={active.isFetching}
      />
    );
  } else if (tickets.length === 0 && past.length === 0) {
    body = (
      <Empty
        title="No tickets yet"
        text="Find a place near you and join its line, or scan the QR code at the counter."
      >
        <Button
          title="Find a place"
          size="large"
          icon="search"
          onPress={findPlace}
        />
        <Button
          title="Scan a QR"
          variant="outlined"
          size="large"
          icon="qr_code_scanner"
          onPress={() => router.push("/scan")}
        />
        {slipLink}
      </Empty>
    );
  } else {
    body = (
      <>
        <Heading>Now</Heading>
        {tickets.length === 0 ? (
          <View style={styles.none}>
            <ThemedText type="body" themeColor="muted" style={styles.flex}>
              You're not in a line right now.
            </ThemedText>
            <Button title="Find a place" variant="link" onPress={findPlace} />
          </View>
        ) : (
          tickets.map((t) => <ActiveRow key={t.id} ticket={t} />)
        )}
        {slipLink}
        {past.length > 0 ? (
          <View>
            <Heading>Earlier</Heading>
            {past.map((t) => (
              <PastRow key={t.id} t={t} onPress={() => open(t.id)} />
            ))}
          </View>
        ) : recent.isError ? (
          <ErrorState
            title="Could not load your earlier tickets"
            error={recent.error}
            onRetry={() => recent.refetch()}
            retrying={recent.isFetching}
          />
        ) : null}
      </>
    );
  }

  return (
    <Screen
      bottomInset={false}
      refreshing={active.isRefetching || recent.isRefetching}
      onRefresh={() => {
        void active.refetch();
        void recent.refetch();
      }}
    >
      {body}
    </Screen>
  );
}

/** The empty state: a plain heading, one line, and the ways on. */
function Empty({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.empty}>
      <ThemedText type="count" accessibilityRole="header">
        {title}
      </ThemedText>
      <ThemedText type="body" themeColor="muted">
        {text}
      </ThemedText>
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  heading: { marginTop: Spacing.two },
  past: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    minHeight: 64,
    paddingVertical: Spacing.two,
    borderBottomWidth: 1,
  },
  none: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  rate: { flexDirection: "row", alignItems: "center", gap: Spacing.one },
  slip: { alignSelf: "flex-start" },
  empty: { gap: Spacing.two, paddingTop: Spacing.four },
  actions: { gap: Spacing.twoHalf, marginTop: Spacing.three },
});
