/**
 * One rule and one text for "is it open?" (B16, INC-043) and "how long is the
 * wait?" (B19, INC-046) on every surface: map pill, map card, list row,
 * business page, join screen, ticket and console. Pure functions, no React.
 */

import { ETA_MIN_REMAINING_SHARE } from "./eta";

const MINUTE_MS = 60_000;

// ---------- open ----------

export type OpenKind =
  | "open"
  | "open_after_hours"
  | "paused"
  | "queue_not_open"
  | "closed";

export type OpenLook = {
  kind: OpenKind;
  label: string;
  tone: "success" | "warning" | "neutral";
};

/**
 * The queue state decides whether a customer can join; the hours are only
 * information. `status` is a queue's live status or a business's marker
 * status (`open` = some queue open and not paused). `withinHours` = inside
 * today's hours (IST), when known.
 */
export function openLook(
  status: "open" | "paused" | "closed",
  withinHours: boolean | undefined,
): OpenLook {
  if (status === "open") {
    return withinHours === false
      ? {
          kind: "open_after_hours",
          label: "Open (after usual hours)",
          tone: "success",
        }
      : { kind: "open", label: "Open now", tone: "success" };
  }
  if (status === "paused") {
    return { kind: "paused", label: "Paused", tone: "warning" };
  }
  return withinHours
    ? { kind: "queue_not_open", label: "Queue not open", tone: "neutral" }
    : { kind: "closed", label: "Closed now", tone: "neutral" };
}

// ---------- wait ----------

/** What every wait text is computed from: a live summary or a map snapshot. */
export type WaitInputs = {
  waiting: number;
  /** Tokens at a counter; unknown (older server) counts as 0. */
  inService?: number;
  /** Wait range (durations) for someone joining, measured at `updatedAt`. */
  waitLowMs: number | null;
  waitHighMs: number | null;
  /** When the durations were measured; null/undefined = now. */
  updatedAt?: number | null;
};

/**
 * With people waiting (or someone at a counter) and no change for this long,
 * the numbers are stale: staff stopped calling, or the phone is offline.
 */
export const WAIT_STALE_MIN_MS = 30 * MINUTE_MS;
/** … or for this many per-person times, when that is longer. */
export const WAIT_STALE_PER_PERSON = 2;

/** The snapshot's age; 0 for a live summary. */
const ageOf = (s: WaitInputs, now: number) =>
  s.updatedAt == null ? 0 : Math.max(0, now - s.updatedAt);

/**
 * The per-person time behind a summary's wait: a new joiner waits for
 * `waiting + 1` people (k), so the midpoint ÷ k. A lower bound of the DO's
 * mean (its elapsed time only shortens the midpoint); null when unknown.
 */
function perPersonMs(s: WaitInputs): number | null {
  if (s.waitLowMs === null || s.waitHighMs === null) return null;
  const mid = (Math.max(0, s.waitLowMs) + Math.max(0, s.waitHighMs)) / 2;
  return mid / (Math.max(0, s.waiting) + 1);
}

/**
 * The wait range as durations from `now`, aged the way the QueueDO's own
 * estimate ages (§9.6): while someone is at a counter the wait falls with
 * that service's elapsed time, but by at most 75% of one per-person time;
 * with nobody at a counter it doesn't fall at all. So a 30 s old snapshot
 * and a live summary agree (coordinator report 2026-10-16), and a queue
 * where staff stopped calling never counts down to "under a minute" while
 * 86 people wait (phone review 4, 2026-12-06: the snapshot was subtracted
 * without a floor).
 */
export function waitRangeAt(
  s: WaitInputs,
  now: number,
): { lowMs: number; highMs: number } | null {
  if (s.waitLowMs === null || s.waitHighMs === null) return null;
  const per = perPersonMs(s) ?? 0;
  const maxAge =
    (s.inService ?? 0) > 0 ? (1 - ETA_MIN_REMAINING_SHARE) * per : 0;
  const age = Math.min(ageOf(s, now), maxAge);
  return {
    lowMs: Math.max(0, s.waitLowMs - age),
    highMs: Math.max(0, s.waitHighMs - age),
  };
}

/**
 * True when a summary with people waiting (or someone at a counter) has not
 * changed for max(30 min, 2 per-person times): nobody was called or joined,
 * so its wait can't be trusted to be short. Such queues rank after fresh
 * ones ("Shortest waits near you", sort by wait).
 */
export function waitIsStale(s: WaitInputs, now: number): boolean {
  if (s.waiting <= 0 && (s.inService ?? 0) <= 0) return false;
  const per = perPersonMs(s) ?? 0;
  return (
    ageOf(s, now) > Math.max(WAIT_STALE_MIN_MS, WAIT_STALE_PER_PERSON * per)
  );
}

/**
 * Sort key for "shortest wait first": fresh known waits by their midpoint
 * ("No wait" = 0), then stale ones (`waitIsStale`), then unknown waits.
 */
export function waitSortKey(
  s: WaitInputs,
  now: number,
): readonly [tier: number, ms: number] {
  if (s.waiting <= 0 && (s.inService ?? 0) <= 0) return [0, 0];
  const r = waitRangeAt(s, now);
  if (!r) return [2, 0];
  return [waitIsStale(s, now) ? 1 : 0, (r.lowMs + r.highMs) / 2];
}

/** Compares two sort keys from `waitSortKey`. */
export function compareWaitKeys(
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  return a[0] - b[0] || a[1] - b[1];
}

/** A duration as "~25 min", "~1 h 10 min", "< 1 min" (midpoint of a range). */
export function approxDuration(lowMs: number, highMs: number): string {
  const mid = Math.round(
    (Math.max(0, lowMs) + Math.max(0, highMs)) / 2 / MINUTE_MS,
  );
  if (mid <= 0) return "< 1 min";
  if (mid < 60) return `~${mid} min`;
  const h = Math.floor(mid / 60);
  const m = mid % 60;
  return m === 0 ? `~${h} h` : `~${h} h ${m} min`;
}

/**
 * The wait for someone joining now:
 * - nobody waiting and nobody at a counter → "No wait";
 * - nobody waiting, someone at a counter → "Next in ~5 min";
 * - people waiting → "~25 min";
 * - null when the estimate is unknown (closed queue).
 */
export function waitText(s: WaitInputs, now: number): string | null {
  const inService = s.inService ?? 0;
  if (s.waiting <= 0 && inService <= 0) return "No wait";
  const r = waitRangeAt(s, now);
  if (s.waiting <= 0) {
    return r ? `Next in ${approxDuration(r.lowMs, r.highMs)}` : "You'd be next";
  }
  return r ? approxDuration(r.lowMs, r.highMs) : null;
}

/**
 * The wait `waitText` shows, in minutes and unrounded (crowd chain,
 * 2026-12-10: the queue side of max(queue wait, crowd wait)): 0 for "No
 * wait", the aged range's midpoint otherwise, null when it is unknown
 * ("You'd be next" without a range, a closed queue).
 */
export function waitMinutes(s: WaitInputs, now: number): number | null {
  if (s.waiting <= 0 && (s.inService ?? 0) <= 0) return 0;
  const r = waitRangeAt(s, now);
  if (!r) return null;
  return (Math.max(0, r.lowMs) + Math.max(0, r.highMs)) / 2 / MINUTE_MS;
}

/**
 * Waiting count plus wait, the same words everywhere: "No wait",
 * "Next in ~5 min", "3 waiting · ~25 min" (compact for map pills:
 * "3 · ~25 min").
 */
export function waitSummary(
  s: WaitInputs,
  now: number,
  compact = false,
): string {
  const wait = waitText(s, now);
  if (s.waiting <= 0) return wait ?? "No wait";
  if (!wait) return `${s.waiting} waiting`;
  return compact ? `${s.waiting} · ${wait}` : `${s.waiting} waiting · ${wait}`;
}
