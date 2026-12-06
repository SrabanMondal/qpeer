import {
  type BusinessCategory,
  BusinessCategory as BusinessCategorySchema,
  kindCounts,
  LIST_RADIUS_KM,
  type ListedBusiness,
  type MapSort,
  matchingKinds,
  placeNoun,
  rankByName,
  searchKind,
  searchPlaces,
  sortBusinesses,
} from "@qpeer/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  type TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ThemedText } from "@/components/themed-text";
import {
  Button,
  Chip,
  ErrorState,
  Icon,
  LoadingState,
  TimeText,
} from "@/components/ui";
import { config } from "@/config";
import {
  Elevation,
  Radius,
  RIPPLE_ALPHA,
  Spacing,
  Target,
} from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/lib/auth";
import { retryNetworkFailures } from "@/lib/network";
import { canJoin, joinHref, placeHref } from "@/lib/place-format";
import { locateMe, usePlaces, useRecentSearches } from "@/lib/places";
import { formatClock } from "@/lib/queue-format";
import { KIND_NAMES, KIND_ORDER } from "@/screens/home/kind-tiles";
import { NothingOpen } from "@/screens/search/nothing-open";
import { ResultRow } from "@/screens/search/result-row";
import {
  ResultsMap,
  type ResultsMapHandle,
} from "@/screens/search/results-map";
import { SearchBar } from "@/screens/search/search-bar";
import { Suggestions } from "@/screens/search/suggestions";

const HAS_MAP = Boolean(config.mapboxToken);
/** The map takes this share of the screen over results (design guide §4.2). */
const MAP_SHARE = 0.36;
/** …and a smaller one over the nothing-open state. */
const MAP_SHARE_NOTHING = 0.28;
const USER_ZOOM = 14;
/** How many places the typing suggestions list. */
const PLACE_SUGGESTIONS = 5;

/** What was searched: words, or one kind of place (a tile or suggestion). */
type Searched = { q: string; kind?: undefined } | { kind: BusinessCategory };

function searchedText(s: Searched): string {
  return s.kind ? KIND_NAMES[s.kind] : s.q;
}

/**
 * Search (design guide §4.2, `map.html` 2–4, 6–7). Typing shows grouped
 * suggestions; a search shows its places on a map (top ~36%) and in a list
 * sorted by shortest wait, with the pin and the row selected together.
 * Nothing open and offline say only what the data knows.
 */
export function SearchScreen() {
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{
    q?: string;
    kind?: string;
    typing?: string;
  }>();
  const startKind = BusinessCategorySchema.safeParse(params.kind);
  const start: Searched | null = startKind.success
    ? { kind: startKind.data }
    : params.q
      ? { q: params.q }
      : null;

  const [searched, setSearched] = useState<Searched | null>(start);
  const [text, setText] = useState(start ? searchedText(start) : "");
  const [editing, setEditing] = useState(start === null);
  const [sort, setSort] = useState<MapSort>("wait");
  const [openOnly, setOpenOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [locating, setLocating] = useState(false);
  const input = useRef<TextInput>(null);
  const map = useRef<ResultsMapHandle>(null);
  const list = useRef<FlatList<ListedBusiness>>(null);

  const focused = useIsFocused();
  const places = usePlaces(focused);
  const uid = useAuth().user?.uid ?? null;
  const recent = useRecentSearches(uid);

  // Every place with its distance, shortest wait first.
  const listed = useMemo(
    () => sortBusinesses(places.items, "wait", places.position, places.now),
    [places.items, places.position, places.now],
  );
  const counts = useMemo(() => kindCounts(places.items), [places.items]);

  // ----- typing -----
  const typed = text.trim();
  const kinds = typed ? matchingKinds(typed) : [...KIND_ORDER];
  const placeHits = typed
    ? rankByName(listed, typed).slice(0, PLACE_SUGGESTIONS)
    : [];
  const recentHits = recent.items.filter((r) => {
    const a = r.toLowerCase();
    const b = typed.toLowerCase();
    return a.startsWith(b) && a !== b;
  });

  // ----- results -----
  const base = useMemo(() => {
    if (!searched) return [];
    return searched.kind
      ? listed.filter((b) => b.category === searched.kind)
      : searchPlaces(listed, searched.q);
  }, [listed, searched]);
  const resultKind = searched
    ? (searched.kind ?? searchKind(searched.q))
    : null;
  const openCount = base.filter(canJoin).length;
  const nothingOpen = base.length > 0 && openCount === 0 && !showAll;
  const effectiveSort: MapSort =
    sort === "distance" && !places.position ? "wait" : sort;
  const rows = useMemo(
    () =>
      sortBusinesses(
        openOnly ? base.filter(canJoin) : base,
        effectiveSort,
        places.position,
        places.now,
      ),
    [base, openOnly, effectiveSort, places.position, places.now],
  );
  const openKinds = KIND_ORDER.filter((k) => counts[k].open > 0).map((k) => ({
    kind: k,
    open: counts[k].open,
  }));

  const run = (next: Searched) => {
    setSearched(next);
    setText(searchedText(next));
    setEditing(false);
    setShowAll(false);
    setOpenOnly(false);
    setSelectedId(null);
    input.current?.blur();
    Keyboard.dismiss();
    recent.add(searchedText(next));
  };

  const stopEditing = (): boolean => {
    if (!editing || !searched) return false;
    setEditing(false);
    setText(searchedText(searched));
    input.current?.blur();
    Keyboard.dismiss();
    return true;
  };

  const goBack = () => {
    if (stopEditing()) return;
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  // System Back while editing over results returns to the results.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (!editing || !searched) return false;
        setEditing(false);
        setText(searchedText(searched));
        input.current?.blur();
        return true;
      });
      return () => sub.remove();
    }, [editing, searched]),
  );

  const selectFromMap = (id: string) => {
    setSelectedId(id);
    const index = rows.findIndex((b) => b.id === id);
    if (index >= 0) {
      list.current?.scrollToIndex({ index, viewPosition: 0, animated: true });
    }
  };

  const showMe = async () => {
    if (locating) return;
    setLocating(true);
    try {
      const pos = await locateMe();
      if (pos) map.current?.flyTo(pos, USER_ZOOM);
    } finally {
      setLocating(false);
    }
  };

  const retry = () => {
    retryNetworkFailures(queryClient);
    places.refetch();
  };

  // ----- pieces -----
  const staleBanner =
    places.staleSince !== null ? (
      <View
        style={[styles.banner, { backgroundColor: theme.surfaceHigh }]}
        accessibilityLiveRegion="polite"
      >
        <Icon name={places.offline ? "cloud_off" : "sync_problem"} size={20} />
        <TimeText type="small" style={styles.flex}>
          {places.offline
            ? `Offline. These waits are from ${formatClock(places.staleSince)}. Joining needs internet.`
            : `Could not refresh. These waits are from ${formatClock(places.staleSince)}.`}
        </TimeText>
        <Button title="Retry" variant="link" onPress={retry} />
      </View>
    ) : null;

  const mapPlaces = nothingOpen ? base : rows;
  const showMap =
    HAS_MAP && !mapFailed && searched !== null && mapPlaces.length > 0;
  const mapView = showMap ? (
    <View
      style={[
        styles.map,
        {
          height: Math.max(
            180,
            Math.round(height * (nothingOpen ? MAP_SHARE_NOTHING : MAP_SHARE)),
          ),
          backgroundColor: theme.surfaceLow,
        },
      ]}
    >
      <ResultsMap
        ref={map}
        places={mapPlaces}
        fitKey={`${searched ? searchedText(searched) : ""}|${openOnly}|${nothingOpen}`}
        now={places.now}
        selectedId={selectedId}
        onSelect={selectFromMap}
        onMapPress={() => setSelectedId(null)}
        position={places.position}
        onLoadError={() => setMapFailed(true)}
        onLoaded={() => setMapFailed(false)}
      />
      <Pressable
        onPress={() => void showMe()}
        accessibilityRole="button"
        accessibilityLabel="Show my location"
        accessibilityState={{ busy: locating }}
        android_ripple={{
          color: theme.onSurface,
          alpha: RIPPLE_ALPHA,
          borderless: true,
          radius: 24,
        }}
        style={[
          styles.locate,
          { backgroundColor: theme.surface, boxShadow: Elevation.level3 },
        ]}
      >
        {locating ? (
          <ActivityIndicator size="small" color={theme.onSurface} />
        ) : (
          <Icon name="my_location" size={22} />
        )}
      </Pressable>
    </View>
  ) : null;

  let content: ReactNode;
  if (!searched) {
    content = null;
  } else if (places.loading) {
    content = <LoadingState label="Finding places near you…" />;
  } else if (places.offlineEmpty) {
    content = (
      <Message
        title="Search needs internet the first time"
        text="Places near you show here once you've been online. Your tickets are on the Tickets tab."
      />
    );
  } else if (places.failed) {
    content = (
      <View style={styles.pad}>
        <ErrorState
          title="Could not load places near you"
          error={places.failed}
          onRetry={retry}
        />
      </View>
    );
  } else if (base.length === 0) {
    content = (
      <ScrollView contentContainerStyle={styles.pad}>
        <Message
          title={
            searched.kind
              ? `No ${placeNoun(searched.kind, 2)} on Qpeer within ${LIST_RADIUS_KM} km yet`
              : `No place near you matches “${searched.q}”`
          }
          text={
            openKinds.length > 0
              ? "These kinds of place are open near you now:"
              : `Qpeer shows places within ${LIST_RADIUS_KM} km of you.`
          }
        />
        <View style={styles.chips}>
          {openKinds.map((o) => (
            <Chip
              key={o.kind}
              label={`${KIND_NAMES[o.kind]} · ${o.open} open`}
              onPress={() => run({ kind: o.kind })}
            />
          ))}
        </View>
      </ScrollView>
    );
  } else if (nothingOpen) {
    content = (
      <ScrollView contentContainerStyle={styles.pad}>
        <NothingOpen
          places={base}
          kind={resultKind}
          search={searchedText(searched)}
          now={places.now}
          openKinds={openKinds}
          onShowAll={() => setShowAll(true)}
          onKind={(k) => run({ kind: k })}
        />
      </ScrollView>
    );
  } else {
    content = (
      <FlatList
        ref={list}
        data={rows}
        keyExtractor={(b) => b.id}
        extraData={`${selectedId}|${places.now}|${places.offline}`}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        onScrollToIndexFailed={(info) =>
          list.current?.scrollToOffset({
            offset: info.averageItemLength * info.index,
            animated: true,
          })
        }
        ListHeaderComponent={
          <View style={styles.listHead}>
            <View style={styles.chips} accessibilityRole="radiogroup">
              <Chip
                label="Shortest wait"
                role="radio"
                selected={effectiveSort === "wait"}
                onPress={() => setSort("wait")}
              />
              {places.position ? (
                <Chip
                  label="Nearest"
                  role="radio"
                  selected={effectiveSort === "distance"}
                  onPress={() => setSort("distance")}
                />
              ) : null}
              <View style={styles.chipGap} />
              <Chip
                label="Open now"
                role="checkbox"
                selected={openOnly}
                onPress={() => setOpenOnly(!openOnly)}
              />
            </View>
            <ThemedText type="small" themeColor="muted">
              {`${base.length} ${placeNoun(resultKind, base.length)} within ${LIST_RADIUS_KM} km · ${openCount} open now`}
            </ThemedText>
          </View>
        }
        renderItem={({ item }) => (
          <ResultRow
            place={item}
            now={places.now}
            selected={item.id === selectedId}
            joinOff={places.offline}
            onPress={() => {
              setSelectedId(item.id);
              router.push(placeHref(item.id));
            }}
            onJoin={() => router.push(joinHref(item))}
          />
        )}
        ListFooterComponent={
          places.truncated ? (
            <ThemedText type="small" themeColor="muted" style={styles.footer}>
              Showing the nearest 200 places.
            </ThemedText>
          ) : null
        }
      />
    );
  }

  return (
    <View
      style={[
        styles.fill,
        { backgroundColor: theme.surface, paddingTop: insets.top },
      ]}
    >
      <View style={styles.top}>
        <SearchBar
          ref={input}
          value={text}
          onChangeText={setText}
          onSubmit={() => {
            if (typed) run({ q: typed });
          }}
          onBack={goBack}
          onClear={() => {
            setText("");
            setEditing(true);
            input.current?.focus();
          }}
          onFocus={() => setEditing(true)}
          editing={editing}
          autoFocus={start === null}
        />
      </View>
      {editing ? (
        <ScrollView
          style={styles.fill}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <Suggestions
            text={text}
            kinds={kinds}
            places={placeHits}
            recent={typed ? recentHits : recent.items}
            counts={counts}
            now={places.now}
            onKind={(k) => run({ kind: k })}
            onPlace={(b) => {
              recent.add(b.name);
              Keyboard.dismiss();
              router.push(placeHref(b.id));
            }}
            onRecent={(q) => run({ q })}
          />
        </ScrollView>
      ) : (
        <>
          {staleBanner}
          {mapView}
          <View style={styles.fill}>{content}</View>
        </>
      )}
    </View>
  );
}

/** A plain heading and line for the empty and offline states. */
function Message({ title, text }: { title: string; text: string }) {
  return (
    <View style={styles.message}>
      <ThemedText type="count" accessibilityRole="header">
        {title}
      </ThemedText>
      <ThemedText type="body" themeColor="muted">
        {text}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1 },
  top: {
    paddingHorizontal: Spacing.twoHalf,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.two,
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    paddingLeft: Spacing.three,
    paddingRight: Spacing.one,
    paddingVertical: Spacing.one,
  },
  map: { overflow: "hidden" },
  locate: {
    position: "absolute",
    right: Spacing.twoHalf,
    bottom: Spacing.twoHalf,
    width: Target.min,
    height: Target.min,
    borderRadius: Radius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  list: {
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.four,
  },
  listHead: { gap: Spacing.one, paddingTop: Spacing.one },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: Spacing.two,
  },
  chipGap: { width: Spacing.one },
  footer: { paddingTop: Spacing.three, textAlign: "center" },
  pad: { paddingHorizontal: Spacing.side, paddingBottom: Spacing.four },
  message: { gap: Spacing.two, paddingTop: Spacing.side },
});
