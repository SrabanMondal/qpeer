import { kindCounts, sortBusinesses } from "@qpeer/shared";
import { useFocusEffect, useIsFocused, useRouter } from "expo-router";
import { type ReactNode, useCallback, useMemo } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ThemedText } from "@/components/themed-text";
import { Button, Icon, Screen } from "@/components/ui";
import { Radius, RIPPLE_ALPHA, Spacing, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useLatestTicket } from "@/lib/active-ticket";
import {
  canJoin,
  placeHref,
  SEARCH_PLACEHOLDER,
  searchHref,
  shortestWaits,
} from "@/lib/place-format";
import { refreshQuietPosition, usePlaces } from "@/lib/places";
import { KindTiles } from "@/screens/home/kind-tiles";
import { RateCard, usePendingRating } from "@/screens/home/rate-card";
import { TicketBanner } from "@/screens/home/ticket-banner";
import { WaitRow } from "@/screens/home/wait-row";

/** How many "Shortest waits near you now" rows Home shows. */
const SHORTEST = 3;
/**
 * The question shrinks to at most this share of its 30 sp to stay on one
 * line (about 26 sp on a 360 dp phone at the default text size).
 */
const TITLE_MIN_SCALE = 0.7;

/**
 * Customer Home, search first (design guide §4.2, `map.html` 1): the
 * ticket the person already has, one question with one field, the
 * shortest waits near them (per queue), then kinds of place with live
 * counts, open kinds first. No map until there is something to place on it.
 */
export function HomeScreen() {
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const places = usePlaces(focused);
  const ticket = useLatestTicket();
  const rating = usePendingRating();

  // Permission may have been given elsewhere (join screen) since last time.
  useFocusEffect(useCallback(() => refreshQuietPosition(), []));

  const counts = useMemo(
    () =>
      places.loading || places.offlineEmpty ? null : kindCounts(places.items),
    [places.items, places.loading, places.offlineEmpty],
  );
  const shortest = useMemo(
    () =>
      shortestWaits(
        sortBusinesses(
          places.items.filter(canJoin),
          "wait",
          places.position,
          places.now,
        ),
        places.now,
        SHORTEST,
      ),
    [places.items, places.position, places.now],
  );

  let waits: ReactNode;
  if (places.loading) {
    waits = (
      <View style={styles.note} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={theme.action} />
        <ThemedText type="small" themeColor="muted">
          Checking waits near you…
        </ThemedText>
      </View>
    );
  } else if (places.offlineEmpty) {
    waits = (
      <ThemedText type="small" themeColor="muted">
        Waits show here when you're online.
      </ThemedText>
    );
  } else if (places.failed) {
    waits = (
      <View style={styles.failed}>
        <ThemedText type="small" themeColor="muted" style={styles.flex}>
          Could not load the waits near you.
        </ThemedText>
        <Button title="Try again" variant="link" onPress={places.refetch} />
      </View>
    );
  } else if (shortest.length === 0) {
    waits = (
      <ThemedText type="small" themeColor="muted">
        {places.items.length === 0
          ? "No places on QPeer near you yet."
          : "Nothing near you is taking people right now."}
      </ThemedText>
    );
  } else {
    waits = shortest.map((row) => (
      <WaitRow
        key={row.place.id}
        row={row}
        now={places.now}
        onPress={() => router.push(placeHref(row.place.id))}
      />
    ));
  }

  return (
    <View style={styles.fill}>
      <Screen
        bottomInset={false}
        refreshing={places.refreshing}
        onRefresh={places.refetch}
        contentStyle={[
          styles.content,
          { paddingTop: insets.top + Spacing.two },
        ]}
      >
        {ticket ? <TicketBanner ticket={ticket} /> : null}
        {/* Step 6: a visit not rated yet (3 days), until closed. */}
        {rating.ticket ? (
          <RateCard
            ticket={rating.ticket}
            onDismiss={() => {
              if (rating.ticket) rating.dismiss(rating.ticket);
            }}
          />
        ) : null}

        <View style={styles.group}>
          {/* One line on a 360 dp phone: shrinks to fit rather than wrap. */}
          <ThemedText
            type="question"
            accessibilityRole="header"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={TITLE_MIN_SCALE}
          >
            Where do you want to go?
          </ThemedText>
          <Pressable
            onPress={() => router.push(searchHref({ typing: true }))}
            accessibilityRole="search"
            accessibilityLabel="Search for a place"
            accessibilityHint="Opens search with the keyboard"
            android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
            style={[styles.field, { borderColor: theme.onSurface }]}
          >
            <Icon name="search" size={24} />
            <Text
              style={[Type.label, styles.placeholder, { color: theme.muted }]}
              numberOfLines={1}
            >
              {SEARCH_PLACEHOLDER}
            </Text>
          </Pressable>
        </View>

        {/* The answer first: where the wait is short right now. */}
        <View>
          <ThemedText
            type="title"
            accessibilityRole="header"
            style={styles.head}
          >
            Shortest waits near you now
          </ThemedText>
          {waits}
        </View>

        <View style={styles.group}>
          <ThemedText type="small" themeColor="muted">
            Or pick a kind of place
          </ThemedText>
          <KindTiles
            counts={counts}
            onKind={(kind) => router.push(searchHref({ kind }))}
            onScan={() => router.push("/scan")}
          />
        </View>
      </Screen>
      {/* Edge to edge: content scrolls under the status bar, so the bar
          area keeps the screen colour. */}
      <View
        pointerEvents="none"
        style={[
          styles.statusBar,
          { height: insets.top, backgroundColor: theme.surface },
        ]}
      />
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
  group: { gap: Spacing.two },
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    minHeight: 64,
    borderWidth: 2,
    borderRadius: Radius.full,
    overflow: "hidden",
    paddingHorizontal: Spacing.side,
  },
  placeholder: { flex: 1 },
  head: { marginBottom: Spacing.one },
  note: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    minHeight: 48,
  },
  failed: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  flex: { flex: 1 },
  fill: { flex: 1 },
  statusBar: { position: "absolute", top: 0, left: 0, right: 0 },
});
