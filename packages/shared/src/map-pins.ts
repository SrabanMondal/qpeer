import type { MarkerStatus } from "./map-view";

/**
 * Map pins: which pill wins when two collide, and what a tap on the map hit.
 * Pure helpers for the results map (`results-map.tsx`), which draws one
 * wait pill per place on Mapbox.
 */

/**
 * Placement priority of a pill (Mapbox `symbol-sort-key`): when two pills
 * would overlap, the lower key is placed and the other one hides (its place
 * keeps a small dot, so it can still be tapped). The selected pill first,
 * then open places by shortest wait, then open places with no known wait,
 * then paused, then closed.
 */
export function pillSortKey(
  status: MarkerStatus,
  shownWaitMin: number | null,
  selected = false,
): number {
  if (selected) return -1;
  if (status === "closed") return 3000;
  if (status === "paused") return 2000;
  if (shownWaitMin === null || !Number.isFinite(shownWaitMin)) return 1000;
  return Math.min(Math.max(0, Math.round(shownWaitMin)), 999);
}

/** The smallest tap target on the map, in dp (design guide: 44 dp or more). */
export const MAP_MIN_TAP = 44;

/**
 * A screen box around a tap, in dp, as Mapbox's rect query takes it:
 * `[top, left, bottom, right]`.
 */
export function tapRect(
  x: number,
  y: number,
  halfWidth: number,
  halfHeight: number,
): [number, number, number, number] {
  return [y - halfHeight, x - halfWidth, y + halfHeight, x + halfWidth];
}

/** The part of a map feature the tap pick reads. */
export type TapFeature = {
  properties?: { [key: string]: unknown } | null;
};

/** What a tap on the results map hit. */
export type MapTap<F extends TapFeature> =
  | { kind: "cluster"; feature: F }
  | { kind: "place"; id: string };

/**
 * What a tap hit, from three rendered-feature queries (Mapbox draws each
 * target, so it knows each one's real shape):
 * - `exact`: features under the tap point on the selected pill, cluster and
 *   pill layers. The one drawn on top wins: the selected pill, then a
 *   cluster (drawn above the pills), then a pill. So a tap inside a cluster
 *   bubble opens the cluster even right under a pill.
 * - `nearPills`: pills a little above or below the tap, which brings a
 *   30 dp pill up to the 44 dp minimum (clusters already are 44 dp across).
 * - `nearDots`: the small dots of places whose pill is hidden under another
 *   one, within a 44 dp box.
 * Returns null for a tap on the empty map.
 */
export function pickMapTap<F extends TapFeature>(hits: {
  exact: readonly F[];
  nearPills: readonly F[];
  nearDots: readonly F[];
  /**
   * Dots right under the finger (a small box). A hidden place's dot often
   * sits inside a neighbour's pill box; a tap on the dot means that place,
   * so these beat a pill hit (phone check, 2026-12-12). Optional for callers
   * that do not query it.
   */
  tightDots?: readonly F[];
}): MapTap<F> | null {
  const isCluster = (f: F) => Boolean(f.properties?.cluster);
  const isSelected = (f: F) => f.properties?.selected === true;
  const place = (f: F | undefined): MapTap<F> | null => {
    const id = f?.properties?.id;
    return typeof id === "string" ? { kind: "place", id } : null;
  };

  const selected = hits.exact.find((f) => isSelected(f) && !isCluster(f));
  if (selected) return place(selected);
  const cluster = hits.exact.find(isCluster);
  if (cluster) return { kind: "cluster", feature: cluster };
  const dot = place((hits.tightDots ?? []).find((f) => !isCluster(f)));
  if (dot) return dot;
  const pill = place(hits.exact.find((f) => !isCluster(f)));
  if (pill) return pill;

  const near =
    hits.nearPills.find((f) => isSelected(f) && !isCluster(f)) ??
    hits.nearPills.find((f) => !isCluster(f));
  return place(near) ?? place(hits.nearDots.find((f) => !isCluster(f)));
}
