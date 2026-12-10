import type { BusinessCategory, QueueView } from "./business";
import {
  type CrowdInfo,
  crowdWord,
  freshCrowd,
  type ShownWait,
  shownWait,
  waitWithLevel,
} from "./crowd";
import { distanceMeters, type LatLng } from "./geo";
import {
  approxDuration,
  compareWaitKeys,
  type WaitInputs,
  waitMinutes,
  waitSortKey,
  waitText,
} from "./live-text";
import { MAP_MAX_BOX_DEG, type MapBusiness, type MapQueue } from "./map";

/**
 * Pure helpers for the app's map and list (MAP-01…05). No React Native
 * imports, so they are unit-tested here with Vitest.
 */

/** A lat/lng bounding box, as `GET /v1/map` takes it. */
export type MapBox = {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
};

/** Grid the box edges snap outwards to (≈ 110 m), so small pans reuse the same query key. */
const SNAP_DEG = 0.001;

const floorTo = (v: number) => Math.floor(v / SNAP_DEG) * SNAP_DEG;
const ceilTo = (v: number) => Math.ceil(v / SNAP_DEG) * SNAP_DEG;
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

/**
 * Box from two opposite corners given as Mapbox positions `[lng, lat]` (e.g.
 * the camera's `ne` / `sw`), in any order.
 */
export function boxFromCorners(
  a: readonly number[],
  b: readonly number[],
): MapBox {
  return {
    minLat: Math.min(a[1], b[1]),
    minLng: Math.min(a[0], b[0]),
    maxLat: Math.max(a[1], b[1]),
    maxLng: Math.max(a[0], b[0]),
  };
}

/**
 * The box to ask the API for: edges snapped outwards to a ~110 m grid and
 * kept inside the world; each side at most `MAP_MAX_BOX_DEG` around the
 * visible centre. `clamped` = the visible area was larger (show "Zoom in").
 */
export function clampMapBox(
  box: MapBox,
  maxDeg: number = MAP_MAX_BOX_DEG,
): { box: MapBox; clamped: boolean } {
  let { minLat, minLng, maxLat, maxLng } = box;
  let clamped = false;
  // Room for the outward snap plus float error, so the server's ≤ check passes.
  const half = maxDeg / 2 - 2 * SNAP_DEG;
  if (maxLat - minLat > maxDeg) {
    const c = (minLat + maxLat) / 2;
    minLat = c - half;
    maxLat = c + half;
    clamped = true;
  }
  if (maxLng - minLng > maxDeg) {
    const c = (minLng + maxLng) / 2;
    minLng = c - half;
    maxLng = c + half;
    clamped = true;
  }
  return {
    box: {
      minLat: round6(clamp(floorTo(minLat), -90, 90)),
      minLng: round6(clamp(floorTo(minLng), -180, 180)),
      maxLat: round6(clamp(ceilTo(maxLat), -90, 90)),
      maxLng: round6(clamp(ceilTo(maxLng), -180, 180)),
    },
    clamped,
  };
}

// ---------- list area ----------

/** The List view's reach around the user (or the map centre), in km. */
export const LIST_RADIUS_KM = 25;
/** The list centre snaps to this grid (≈ 1 km), so small pans reuse the query. */
const LIST_CENTRE_SNAP_DEG = 0.01;
const KM_PER_DEG_LAT = 111.32;

/**
 * The List view's own box: a square of about `radiusKm` around
 * `centre`, whatever the map's zoom, so a business 10 km away is listed even
 * when the map shows only the city centre. The centre snaps to a ~1 km grid;
 * each side stays within the API's `MAP_MAX_BOX_DEG`.
 */
export function listBox(
  centre: LatLng,
  radiusKm: number = LIST_RADIUS_KM,
  maxDeg: number = MAP_MAX_BOX_DEG,
): MapBox {
  const snap = (v: number) =>
    Math.round(v / LIST_CENTRE_SNAP_DEG) * LIST_CENTRE_SNAP_DEG;
  const lat = clamp(snap(centre.lat), -89, 89);
  const lng = snap(centre.lng);
  const halfLat = radiusKm / KM_PER_DEG_LAT;
  const halfLng =
    radiusKm /
    (KM_PER_DEG_LAT * Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
  return clampMapBox(
    {
      minLat: lat - halfLat,
      minLng: lng - halfLng,
      maxLat: lat + halfLat,
      maxLng: lng + halfLng,
    },
    maxDeg,
  ).box;
}

/** The businesses within `radiusKm` of `centre` (the box's corners reach further). */
export function withinRadius<T extends Pick<MapBusiness, "location">>(
  items: readonly T[],
  centre: LatLng,
  radiusKm: number = LIST_RADIUS_KM,
): T[] {
  return items.filter(
    (b) => distanceMeters(centre, b.location) <= radiusKm * 1000,
  );
}

/** Query string for `GET /v1/map` (no leading `?`). */
export function mapQueryString(
  box: MapBox,
  filters: { category?: BusinessCategory | null; openNow?: boolean } = {},
): string {
  const parts = [
    `minLat=${box.minLat}`,
    `minLng=${box.minLng}`,
    `maxLat=${box.maxLat}`,
    `maxLng=${box.maxLng}`,
  ];
  if (filters.category) parts.push(`category=${filters.category}`);
  if (filters.openNow) parts.push("openNow=1");
  return parts.join("&");
}

// ---------- marker look ----------

/** `open`: someone can join now; `paused`: open but every open queue is paused; `closed`: no open queue. */
export type MarkerStatus = "open" | "paused" | "closed";

/** What the marker rules read of a place: its queues' states and its summary. */
export type PlaceQueues = {
  queues: readonly Pick<MapQueue, "isOpen" | "isPaused">[];
  summary: MapBusiness["summary"];
};

/** … and, for the crowd chain, its crowd reading. */
export type PlaceWait = PlaceQueues & Partial<Pick<MapBusiness, "crowd">>;

export function markerStatus(b: PlaceQueues): MarkerStatus {
  if (!b.summary.anyOpen) return "closed";
  const open = b.queues.filter((q) => q.isOpen);
  if (open.length > 0 && open.every((q) => q.isPaused)) return "paused";
  return "open";
}

/** A short wait for pills and rows: "~25 min", "~1 h 10 min", "< 1 min"; null when unknown. */
export function shortWait(
  lowMs: number | null,
  highMs: number | null,
): string | null {
  if (lowMs === null || highMs === null) return null;
  return approxDuration(lowMs, highMs);
}

/** The business summary as `WaitInputs` (B19: one helper for every surface). */
export function summaryWait(b: Pick<MapBusiness, "summary">): WaitInputs {
  return {
    waiting: b.summary.waiting,
    inService: b.summary.inService,
    waitLowMs: b.summary.waitLowMs,
    waitHighMs: b.summary.waitHighMs,
    updatedAt: b.summary.updatedAt,
  };
}

// ---------- the crowd chain (2026-12-10) ----------

/** One queue's numbers as the map summary needs them (a `MapQueue`). */
export type QueueWaitRow = Pick<
  MapQueue,
  | "isOpen"
  | "isPaused"
  | "waiting"
  | "waitLowMs"
  | "waitHighMs"
  | "updatedAt"
  | "inService"
>;

/**
 * A business's summary from its queues (the map's rule, B19): people
 * waiting over all queues, and the wait of the open, not paused queue with
 * the shortest wait. The map, the business page and the crowd counter's
 * answer all use it, so they agree on "the queue's own wait".
 */
export function summarizeQueues(
  queues: readonly QueueWaitRow[],
): MapBusiness["summary"] {
  let best: QueueWaitRow | null = null;
  for (const q of queues) {
    if (!q.isOpen || q.isPaused || q.waitLowMs === null) continue;
    if (best === null || q.waitLowMs < (best.waitLowMs ?? Infinity)) best = q;
  }
  return {
    waiting: queues.reduce((n, q) => n + q.waiting, 0),
    waitLowMs: best?.waitLowMs ?? null,
    waitHighMs: best?.waitHighMs ?? null,
    anyOpen: queues.some((q) => q.isOpen),
    // B19: "No wait" vs "Next in ~N min" for the queue whose wait is shown.
    inService: best?.inService ?? 0,
    updatedAt: best?.updatedAt ?? null,
  };
}

/** A business page's active queues (live summaries) as summary rows. */
export function liveQueueRows(queues: readonly QueueView[]): QueueWaitRow[] {
  return queues
    .filter((q) => q.status === "active")
    .map((q) => ({
      isOpen: q.live != null && q.live.status !== "closed",
      isPaused: q.live?.status === "paused",
      waiting: q.live?.waiting ?? 0,
      waitLowMs: q.live?.waitLowMs ?? null,
      waitHighMs: q.live?.waitHighMs ?? null,
      updatedAt: q.live?.updatedAt ?? null,
      inService: q.live?.inService ?? 0,
    }));
}

/**
 * The place's own queue wait in minutes (`waitMinutes` of its summary):
 * 0 for "No wait"; null when nobody can join now (paused, closed) or the
 * wait is unknown.
 */
export function businessQueueWaitMin(
  b: PlaceQueues,
  now: number,
): number | null {
  if (markerStatus(b) !== "open") return null;
  return waitMinutes(summaryWait(b), now);
}

/**
 * What a place shows (crowd chain): max(its queue wait, its fresh crowd
 * wait), the level of that, and the source. The server fills the map item
 * and the business page with it at `serverTime`; the app calls it at its
 * own `now` so every surface says the same.
 */
export function businessShownWait(b: PlaceWait, now: number): ShownWait {
  return shownWait(
    businessQueueWaitMin(b, now),
    freshCrowd(b.crowd, now)?.crowdWaitMin,
  );
}

/** One queue's shown wait with the place's crowd (business page queue lines). */
export function queueShownWait(
  s: WaitInputs,
  crowd: CrowdInfo | null | undefined,
  now: number,
): ShownWait {
  return shownWait(waitMinutes(s, now), freshCrowd(crowd, now)?.crowdWaitMin);
}

/**
 * A `waitSortKey` with the crowd: when the crowd drives the wait, it sorts
 * by the crowd wait (an unknown queue wait becomes a known one).
 */
export function shownSortKey(
  key: readonly [number, number],
  shown: ShownWait,
): readonly [number, number] {
  if (shown.waitSource !== "crowd" || shown.shownWaitMin === null) return key;
  return [key[0] === 2 ? 0 : key[0], shown.shownWaitMin * 60_000];
}

/**
 * Marker pill text (design guide `MapPill`): the wait alone, "No wait",
 * "Next in ~5 min", "~25 min" (owner 2026-12-06: no unlabelled count),
 * "12 waiting" while the wait is unknown; "Paused", "Closed". With a fresh
 * crowd the level follows the wait (2026-12-10): "~32 min wait · Packed",
 * "No wait · Quiet", "Paused · Busy".
 */
export function markerLabel(b: PlaceWait, now: number): string {
  const status = markerStatus(b);
  const shown = businessShownWait(b, now);
  const level = shown.level ? ` · ${crowdWord(shown.level)}` : "";
  if (status === "closed") return `Closed${level}`;
  if (status === "paused") return `Paused${level}`;
  const s = summaryWait(b);
  return waitWithLevel(waitText(s, now) ?? `${s.waiting} waiting`, shown);
}

// ---------- GeoJSON ----------

export type MarkerProperties = {
  id: string;
  label: string;
  status: MarkerStatus;
};

export type MarkerFeature = {
  type: "Feature";
  id: string;
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: MarkerProperties;
};

export type MarkerFeatureCollection = {
  type: "FeatureCollection";
  features: MarkerFeature[];
};

/** One point feature per business, `[lng, lat]`, for a clustered Mapbox `ShapeSource`. */
export function markerFeatures(
  items: readonly MapBusiness[],
  now: number,
): MarkerFeatureCollection {
  return {
    type: "FeatureCollection",
    features: items.map((b) => ({
      type: "Feature",
      id: b.id,
      geometry: {
        type: "Point",
        coordinates: [b.location.lng, b.location.lat],
      },
      properties: {
        id: b.id,
        label: markerLabel(b, now),
        status: markerStatus(b),
      },
    })),
  };
}

// ---------- list ----------

export type MapSort = "distance" | "wait" | "name";

export type ListedBusiness = MapBusiness & {
  /** Metres from the user; null when the user's location is unknown. */
  distanceM: number | null;
};

const STATUS_RANK: Record<MarkerStatus, number> = {
  open: 0,
  paused: 1,
  closed: 2,
};

const byName = (a: MapBusiness, b: MapBusiness) =>
  a.name.localeCompare(b.name, "en", { sensitivity: "base" });

/**
 * List rows (MAP-04) with their distance, sorted by:
 * - `distance`: nearest first (falls back to name without a location);
 * - `wait`: open businesses with a fresh known wait first, shortest first
 *   (as of `now`; the shown wait when a crowd drives it); then open with
 *   a stale wait (`waitIsStale`), open without a known wait, paused,
 *   closed;
 * - `name`: A–Z.
 */
export function sortBusinesses(
  items: readonly MapBusiness[],
  sort: MapSort,
  origin: LatLng | null,
  now: number = Date.now(),
): ListedBusiness[] {
  const rows: ListedBusiness[] = items.map((b) => ({
    ...b,
    distanceM: origin ? distanceMeters(origin, b.location) : null,
  }));
  // Open: tiers 0 (fresh) / 1 (stale) / 2 (unknown) of `waitSortKey`.
  const waitKey = (b: ListedBusiness): readonly [number, number] => {
    const status = markerStatus(b);
    if (status === "open") {
      // Crowd chain: a crowd-driven wait sorts by that wait.
      return shownSortKey(
        waitSortKey(summaryWait(b), now),
        businessShownWait(b, now),
      );
    }
    return [3 + STATUS_RANK[status], 0];
  };
  rows.sort((a, b) => {
    if (sort === "distance" && a.distanceM !== null && b.distanceM !== null) {
      return a.distanceM - b.distanceM || byName(a, b);
    }
    if (sort === "wait") {
      return compareWaitKeys(waitKey(a), waitKey(b)) || byName(a, b);
    }
    return byName(a, b);
  });
  return rows;
}
