import {
  type LatLng,
  listBox,
  type MapBusiness,
  type MapResponse,
  mapQueryString,
  withinRadius,
} from "@qpeer/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Linking } from "react-native";

import { queryKeys, useMapBusinesses } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { turnOnLocation } from "@/lib/join-location";
import { useOffline } from "@/lib/network";
import { useNow } from "@/lib/queue-format";
import {
  RECENT_SEARCHES_MAX,
  type SavedPlaces,
  useStored,
  writeStored,
} from "@/lib/storage";
import { showToast } from "@/lib/toast";
import {
  locateProblemText,
  locateUser,
  quietUserLocation,
} from "@/lib/user-location";

/**
 * The places behind Home and search (design guide §4.2): one 25 km list
 * (`GET /v1/map` around the user, or Jammu without location permission),
 * filtered on the phone. The last list is kept on the phone so Home and
 * search open offline with it.
 */

/** Jammu city centre: where the list looks without the user's location (MAP-01). */
export const JAMMU: LatLng = { lat: 32.7266, lng: 74.857 };

// ---------- the user's position (memory only, never stored or sent) ----------

let position: LatLng | null = null;
let looking = false;
const listeners = new Set<() => void>();

function setPosition(next: LatLng) {
  position = next;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/**
 * Reads the position without asking anything (MAP-01: no prompt on open),
 * only when permission was already given. Safe to call often.
 */
export function refreshQuietPosition() {
  if (looking) return;
  looking = true;
  void quietUserLocation()
    .then((p) => {
      if (p) setPosition(p);
    })
    .finally(() => {
      looking = false;
    });
}

/** The user's position, or null while unknown (no permission yet). */
export function useUserPosition(): LatLng | null {
  const p = useSyncExternalStore(
    subscribe,
    () => position,
    () => position,
  );
  useEffect(() => {
    if (position === null) refreshQuietPosition();
  }, []);
  return p;
}

/**
 * "Show my location": asks for permission, then reads the position. On a
 * problem a toast says what is wrong and, where it can, offers the fix.
 * Returns the position, or null.
 */
export async function locateMe(): Promise<LatLng | null> {
  const r = await locateUser();
  if (r.ok) {
    setPosition(r.position);
    return r.position;
  }
  const text = locateProblemText(r.problem);
  const p = r.problem;
  const settings = p.kind === "denied" && !p.canAskAgain;
  showToast({
    title: text.title,
    message:
      p.kind === "services_off"
        ? `${text.message} Tap here to turn it on.`
        : settings
          ? `${text.message} Tap here to open Settings.`
          : text.message,
    tone: "warning",
    durationMs: 7000,
    onPress:
      p.kind === "services_off"
        ? () => {
            void turnOnLocation().then((on) => {
              if (on) void locateMe();
            });
          }
        : settings
          ? () => void Linking.openSettings()
          : undefined,
  });
  return null;
}

// ---------- the 25 km list ----------

/** The saved list is rewritten at most this often while it refreshes. */
const SAVE_EVERY_MS = 60_000;
let lastSaveAt = 0;

export type Places = {
  /** Places within 25 km of the user (or Jammu). */
  items: MapBusiness[];
  /** The user's position, or null (distances and "Nearest" need it). */
  position: LatLng | null;
  /** Nothing to show yet: the first answer is on its way. */
  loading: boolean;
  /** Nothing to show and the request failed (not offline). */
  failed: unknown;
  /** No list at all, and offline. */
  offlineEmpty: boolean;
  /**
   * Phone time of the list on screen when it is not live (offline, or the
   * refresh failed): "These waits are from 10:38 AM". Null while live.
   */
  staleSince: number | null;
  /** Offline: joining is not possible. */
  offline: boolean;
  /** The time waits are shown at: now while live, the answer's time when stale. */
  now: number;
  /** More places matched than the server sends (200). */
  truncated: boolean;
  refreshing: boolean;
  refetch: () => void;
};

/**
 * The 25 km list. `live` refreshes it every 30 s while the screen is on top.
 */
export function usePlaces(live: boolean): Places {
  const pos = useUserPosition();
  const centre = pos ?? JAMMU;
  const query = mapQueryString(listBox(centre));
  const q = useMapBusinesses(query, live);
  const saved = useStored("places");
  const offline = useOffline();
  const ticking = useNow(live, 30_000);

  const fresh = q.data !== undefined && !q.isPlaceholderData;
  useEffect(() => {
    if (!q.data || q.isPlaceholderData) return;
    const at = Date.now();
    if (at - lastSaveAt < SAVE_EVERY_MS) return;
    lastSaveAt = at;
    void writeStored("places", {
      items: q.data.items,
      savedAt: q.dataUpdatedAt,
      serverTime: q.data.serverTime,
    });
  }, [q.data, q.isPlaceholderData, q.dataUpdatedAt]);

  const source: SavedPlaces | null = q.data
    ? {
        items: q.data.items,
        savedAt: q.dataUpdatedAt,
        serverTime: q.data.serverTime,
      }
    : (saved.value ?? null);
  const sourceItems = source?.items;
  const items = useMemo(
    () => (sourceItems ? withinRadius(sourceItems, centre) : []),
    // `centre` is a new object when it changes only.
    [sourceItems, centre],
  );
  // The saved list shown while the first answer loads is not called stale:
  // only offline or a failed request is.
  const stale = source !== null && (offline || q.isError);

  return {
    items,
    position: pos,
    loading: source === null && q.isPending && !offline,
    failed: source === null && q.isError && !offline ? q.error : null,
    offlineEmpty: source === null && offline,
    staleSince: stale && source ? source.savedAt : null,
    offline,
    now: stale && source ? source.serverTime : ticking,
    truncated: fresh && q.data ? q.data.truncated : false,
    refreshing: q.isRefetching,
    refetch: () => void q.refetch(),
  };
}

/**
 * One place from the last list (cached answers, else the saved list), for
 * what only the map payload carries: the walk-in radius, the paid ways
 * with their prices, and the next opening. Undefined when this phone has
 * not seen it (opened from a link) or the server is older.
 */
export function usePlace(id: string): MapBusiness | undefined {
  const queryClient = useQueryClient();
  const uid = useAuth().user?.uid ?? null;
  const saved = useStored("places");
  for (const [, data] of queryClient.getQueriesData<MapResponse>({
    queryKey: queryKeys.mapAll(uid),
  })) {
    const hit = data?.items.find((b) => b.id === id);
    if (hit) return hit;
  }
  return saved.value?.items.find((b) => b.id === id);
}

// ---------- recent searches ----------

/** The user's recent searches, newest first, and a way to add one. */
export function useRecentSearches(uid: string | null): {
  items: string[];
  add: (text: string) => void;
  remove: (text: string) => void;
} {
  const { value } = useStored("recentSearches");
  const items = uid ? (value?.[uid] ?? []) : [];
  const save = (next: string[]) => {
    if (!uid) return;
    void writeStored("recentSearches", {
      ...(value ?? {}),
      [uid]: next.slice(0, RECENT_SEARCHES_MAX),
    });
  };
  const same = (a: string, b: string) =>
    a.trim().toLowerCase() === b.trim().toLowerCase();
  return {
    items,
    add: (text) => {
      const t = text.trim();
      if (t.length === 0) return;
      save([t, ...items.filter((i) => !same(i, t))]);
    },
    remove: (text) => save(items.filter((i) => !same(i, text))),
  };
}
