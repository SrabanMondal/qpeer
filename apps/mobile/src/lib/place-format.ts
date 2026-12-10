import {
  approxDuration,
  type BusinessCategory,
  businessShownWait,
  type CrowdInfo,
  compareWaitKeys,
  crowdWord,
  formatStars,
  type LatLng,
  type ListedBusiness,
  type MapBusiness,
  type MapQueue,
  markerLabel,
  markerStatus,
  minutesText,
  type QueueLiveSummary,
  queueShownWait,
  type ShownWait,
  shownSortKey,
  summaryWait,
  type WaitInputs,
  waitRangeAt,
  waitSortKey,
} from "@qpeer/shared";
import type { Href } from "expo-router";

import { categoryLabel } from "@/lib/format";
import { formatClock, formatDistance } from "@/lib/queue-format";

/**
 * Words for places in Home, search and results (design guide §3 result
 * row and map pin, §6 words). Waits come from the map snapshot, shown as
 * of `now` (B19: the same numbers as the business page and join screen).
 */

const MINUTE_MS = 60_000;

/** The search field's placeholder (design guide §3). */
export const SEARCH_PLACEHOLDER = "A clinic, a salon, or a name";

/** "about 15 min", "about 1 h 10 min", "under a minute". */
export function aboutWait(lowMs: number, highMs: number): string {
  const w = approxDuration(lowMs, highMs);
  return w.startsWith("~") ? `about ${w.slice(1)}` : "under a minute";
}

/** One run of a status line; `muted` runs are drawn in the muted colour. */
export type LinePart = { text: string; muted?: boolean };

/**
 * The status line of a result row: "Open · no wait", "Open · next in about
 * 5 min", "Open · 3 waiting · about 15 min", "Paused · walk-ins can't join
 * now", "Queue not open yet", "Closed · opens 4:00 PM", "Closed now".
 */
export function placeStatusParts(b: MapBusiness, now: number): LinePart[] {
  const status = markerStatus(b);
  if (status === "paused") {
    return [{ text: "Paused · walk-ins can't join now" }];
  }
  if (status === "closed") {
    if (b.isOpenNow) return [{ text: "Queue not open yet" }];
    return [
      {
        text: b.opensAt
          ? `Closed · opens ${formatOpening(b.opensAt, now)}`
          : "Closed now",
      },
    ];
  }
  return openParts(summaryWait(b), now, businessShownWait(b, now));
}

/**
 * The same line for one queue (business page): its live summary, whether
 * today's hours are on, and the place's crowd (crowd chain: a longer crowd
 * wait is the wait this line says).
 */
export function queueStatusParts(
  live: QueueLiveSummary | null | undefined,
  withinHours: boolean | undefined,
  now: number,
  crowd?: CrowdInfo | null,
): LinePart[] {
  if (!live || live.status === "closed") {
    return [{ text: withinHours ? "Queue not open yet" : "Closed now" }];
  }
  if (live.status === "paused") {
    return [{ text: "Paused · walk-ins can't join now" }];
  }
  return openParts(live, now, queueShownWait(live, crowd, now));
}

/**
 * A queue's state for the owner's lists (business page rows, Switch queue):
 * "Open · 14 waiting", "Open · nobody waiting", "Paused", "Closed".
 */
export function queueStateText(
  live: QueueLiveSummary | null | undefined,
): string {
  if (!live || live.status === "closed") return "Closed";
  if (live.status === "paused") return "Paused";
  return live.waiting > 0
    ? `Open · ${live.waiting} waiting`
    : "Open · nobody waiting";
}

/**
 * "Open · no wait", "Open · next in about 5 min", "Open · 3 waiting ·
 * about 15 min"; when the crowd drives the wait (`shown`), its wait:
 * "Open · about 32 min", "Open · 3 waiting · about 32 min".
 */
function openParts(s: WaitInputs, now: number, shown?: ShownWait): LinePart[] {
  if (shown?.waitSource === "crowd" && shown.shownWaitMin !== null) {
    const ms = shown.shownWaitMin * MINUTE_MS;
    const wait = aboutWait(ms, ms);
    if (s.waiting <= 0) return [{ text: `Open · ${wait}` }];
    return [
      { text: "Open · " },
      { text: `${s.waiting} waiting · `, muted: true },
      { text: wait },
    ];
  }
  const inService = s.inService ?? 0;
  const range = waitRangeAt(s, now);
  if (s.waiting <= 0) {
    if (inService <= 0) return [{ text: "Open · no wait" }];
    return [
      {
        text: range
          ? `Open · next in ${aboutWait(range.lowMs, range.highMs)}`
          : "Open · you'd be next",
      },
    ];
  }
  const parts: LinePart[] = [
    { text: "Open · " },
    { text: `${s.waiting} waiting`, muted: true },
  ];
  if (range) {
    parts[1].text += " · ";
    parts.push({ text: aboutWait(range.lowMs, range.highMs) });
  }
  return parts;
}

/** The status line as one string (screen readers, suggestions). */
export function placeStatusText(b: MapBusiness, now: number): string {
  return placeStatusParts(b, now)
    .map((p) => p.text)
    .join("");
}

/**
 * "4:00 PM" today, "tomorrow 9:00 AM", or "Mon 9:00 AM" further out (by the
 * phone's clock; the server gives IST epoch ms).
 */
export function formatOpening(at: number, now: number): string {
  const day = (ms: number) => {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days <= 0) return formatClock(at);
  if (days === 1) return `tomorrow ${formatClock(at)}`;
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return `${names[new Date(at).getDay()]} ${formatClock(at)}`;
}

/**
 * The map pin text (design guide §3): "3 · ~15 min", "No wait", "Next in
 * ~5 min", "Paused", "Not open yet" (inside its hours), "Closed".
 */
export function pinLabel(b: MapBusiness, now: number): string {
  const status = markerStatus(b);
  if (status === "closed" && b.isOpenNow) {
    // Crowd chain: "Not open yet · Busy" while a counter sees the room.
    const level = businessShownWait(b, now).level;
    return level ? `Not open yet · ${crowdWord(level)}` : "Not open yet";
  }
  return markerLabel(b, now);
}

/** One queue's numbers from the map payload, as `WaitInputs`. */
function queueWait(q: MapQueue): WaitInputs {
  return {
    waiting: q.waiting,
    inService: q.inService,
    waitLowMs: q.waitLowMs,
    waitHighMs: q.waitHighMs,
    updatedAt: q.updatedAt,
  };
}

/** A "Shortest waits near you" row: one queue of a place, with its own numbers. */
export type QueueWait = {
  place: ListedBusiness;
  queue: MapQueue;
  /** The place has several queues: the row names this one. */
  named: boolean;
  wait: WaitInputs;
  /** `waitSortKey`: fresh waits by midpoint, then stale, then unknown. */
  key: readonly [number, number];
};

/**
 * The shortest waits near you (design guide §4.2, phone review 2026-12-06):
 * per queue, never a business's numbers mixed across its queues. A place
 * with several open queues shows its best one, named. Shortest fresh wait
 * first; queues whose numbers have not changed for a long time while
 * people wait (staff stopped calling, phone review 4) after them, unknown
 * waits last; nearer first on a tie.
 */
export function shortestWaits(
  places: readonly ListedBusiness[],
  now: number,
  count: number,
): QueueWait[] {
  const rows: QueueWait[] = [];
  for (const place of places) {
    let best: QueueWait | null = null;
    for (const queue of place.queues) {
      if (!queue.isOpen || queue.isPaused) continue;
      const wait = queueWait(queue);
      // Crowd chain: a crowd-driven wait sorts by that wait.
      const key = shownSortKey(
        waitSortKey(wait, now),
        queueShownWait(wait, place.crowd, now),
      );
      if (!best || compareWaitKeys(key, best.key) < 0) {
        best = { place, queue, named: place.queues.length > 1, wait, key };
      }
    }
    if (best) rows.push(best);
  }
  rows.sort(
    (a, b) =>
      compareWaitKeys(a.key, b.key) ||
      (a.place.distanceM ?? 0) - (b.place.distanceM ?? 0) ||
      a.place.name.localeCompare(b.place.name),
  );
  return rows.slice(0, count);
}

/**
 * The wait column of a "Shortest waits near you" row, for one queue: big
 * "No wait" / "~15 min", small "open now" / "3 waiting" / "nobody waiting".
 * When the place's crowd drives the wait (`shown`), big is that wait.
 */
export function waitColumn(
  s: WaitInputs,
  now: number,
  shown?: ShownWait,
): { big: string; small: string } {
  if (shown?.waitSource === "crowd" && shown.shownWaitMin !== null) {
    return {
      big: minutesText(shown.shownWaitMin),
      small: s.waiting > 0 ? `${s.waiting} waiting` : "open now",
    };
  }
  const range = waitRangeAt(s, now);
  const wait = range ? approxDuration(range.lowMs, range.highMs) : null;
  if (s.waiting <= 0) {
    if ((s.inService ?? 0) <= 0 || !wait) {
      return { big: "No wait", small: "open now" };
    }
    return { big: wait, small: "nobody waiting" };
  }
  return { big: wait ?? `${s.waiting} waiting`, small: `${s.waiting} waiting` };
}

/** "0.8 km · Gandhi Nagar, Jammu" (distance only with a position). */
export function placeWhere(
  b: MapBusiness & { distanceM?: number | null },
  opts: { kind?: boolean } = {},
): string {
  return [
    opts.kind ? categoryLabel(b.category) : null,
    b.distanceM != null ? formatDistance(b.distanceM) : null,
    opts.kind && b.distanceM != null ? null : b.address || null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Step 6: the one rating number on rows and cards, regular customers'
 * experience ("4.2★"), only from 5 ratings (the server sends null before);
 * no "New" badge. `spoken` is for screen readers.
 */
export function placeRating(
  b: Pick<MapBusiness, "rating">,
): { text: string; spoken: string } | null {
  const r = b.rating;
  if (!r) return null;
  const stars = formatStars(r.experienceAvg);
  return {
    text: `${stars}★`,
    spoken: `Rated ${stars} of 5 by ${r.count} visits`,
  };
}

/** True when someone can join this place now (open, not paused). */
export function canJoin(b: MapBusiness): boolean {
  return markerStatus(b) === "open";
}

/**
 * Where "Join" goes: a place with one queue straight to its join screen,
 * a place with several to its page to pick one (design guide §4.2).
 */
export function joinHref(b: MapBusiness): Href {
  const only = b.queues.length === 1 ? b.queues[0] : null;
  return only
    ? { pathname: "/q/[id]", params: { id: only.id } }
    : { pathname: "/business/[id]/public", params: { id: b.id } };
}

/**
 * The search screen (Home tab): `typing` opens it with the keyboard up,
 * `q` with results for some words, `kind` with one kind of place.
 */
export function searchHref(p: {
  q?: string;
  kind?: BusinessCategory;
  typing?: boolean;
}): Href {
  const params = new URLSearchParams();
  if (p.q) params.set("q", p.q);
  if (p.kind) params.set("kind", p.kind);
  if (p.typing) params.set("typing", "1");
  const query = params.toString();
  // A plain string: the typed-routes file may not list this route yet (INC-050).
  return (query ? `/search?${query}` : "/search") as Href;
}

/** The business page of a place. */
export function placeHref(id: string): Href {
  return { pathname: "/business/[id]/public", params: { id } };
}

/** Bounds of some places (and the user), for fitting the map: [ne, sw] as [lng, lat]. */
export function boundsOf(
  places: readonly Pick<MapBusiness, "location">[],
  extra: LatLng | null,
): { ne: [number, number]; sw: [number, number] } | null {
  const pts = places.map((p) => p.location);
  if (extra) pts.push(extra);
  if (pts.length === 0) return null;
  let minLat = pts[0].lat;
  let maxLat = pts[0].lat;
  let minLng = pts[0].lng;
  let maxLng = pts[0].lng;
  for (const p of pts) {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLng = Math.min(minLng, p.lng);
    maxLng = Math.max(maxLng, p.lng);
  }
  // A single point still needs an area around it (~500 m).
  const pad = 0.005;
  if (maxLat - minLat < pad) {
    minLat -= pad;
    maxLat += pad;
  }
  if (maxLng - minLng < pad) {
    minLng -= pad;
    maxLng += pad;
  }
  return { ne: [maxLng, maxLat], sw: [minLng, minLat] };
}
