/**
 * Wait-estimate math (backend architecture doc §9.6). Pure functions: the
 * QueueDO is the source of the numbers it sends, and the app can use the same
 * functions (e.g. leave-home-by, which needs the phone's own distance).
 */

import { STATS_MIN_SAMPLES } from "./business";

const MINUTE_MS = 60_000;

/** EWMA smoothing factor. */
export const ETA_ALPHA = 0.3;
/** Intervals are capped at this multiple of the median of recent intervals. */
export const ETA_OUTLIER_FACTOR = 5;
/** How many recent intervals the median is taken over. */
export const ETA_INTERVAL_WINDOW = 50;
/** Below this many recorded intervals the queue's `serviceMinutesHint` is used. */
export const ETA_MIN_INTERVALS = 3;
/** z-value for an ~80% two-sided range. */
export const ETA_Z = 1.28;
/** Cold start: σ is assumed to be this share of the hinted service time. */
export const ETA_COLD_SIGMA_SHARE = 0.5;
/** The range is never narrower than ±max(1 min, 10% of the expected wait). */
export const ETA_MIN_HALF_WIDTH_MS = MINUTE_MS;
export const ETA_MIN_HALF_WIDTH_SHARE = 0.1;
/**
 * The configured service time counts as this many intervals when it is blended
 * with the measured EWMA, so a few quick calls in a row (a no-show, a mis-tap,
 * a test) can't drag the estimate to seconds.
 */
export const ETA_HINT_WEIGHT = 5;
/** The per-person time is never below this share of the configured time … */
export const ETA_FLOOR_HINT_SHARE = 0.25;
/** … nor below one minute. */
export const ETA_FLOOR_MS = MINUTE_MS;
/**
 * The person with staff is always assumed to need at least this share of a
 * per-person time more, however long they have been there.
 */
export const ETA_MIN_REMAINING_SHARE = 0.25;
/**
 * σ of one interval is never above this share of the per-person time (a
 * coefficient of variation of 1, as for exponential service times). The
 * per-person time is blended with the prior and floored, but the EWMA
 * variance is not: one long gap followed by quick calls left σ at hours
 * while the per-person time sat at its 1-minute floor, and the range read
 * "0 min – 10 h" with 5 ahead (Oppo test, 2026-12-18).
 */
export const ETA_MAX_SIGMA_SHARE = 1;
/** Be-back-by = expected call − this buffer. */
export const BE_BACK_BUFFER_MS = 5 * MINUTE_MS;
/** Leave-home-by = expected call − travel time − this buffer. */
export const LEAVE_HOME_BUFFER_MS = 10 * MINUTE_MS;
/** Assumed travel speed for leave-home-by (straight-line distance). */
export const ASSUMED_SPEED_KMH = 20;

/** Running EWMA state of Next-to-Next intervals (ms). */
export interface EwmaState {
  mean: number;
  variance: number;
  /** Number of intervals folded in so far. */
  count: number;
}

export const EMPTY_EWMA: EwmaState = { mean: 0, variance: 0, count: 0 };

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Caps an interval at 5× the median of the recent ones. With fewer than
 * ETA_MIN_INTERVALS recent ones the median means little (with none there
 * is no median at all), so the cap is 5× the prior (`priorMs`, the
 * per-person time the queue starts from) instead. Before 2026-12-18 the
 * first interval of a queue was never capped: the demo room's first one was
 * 8.5 h (opened in the morning, first Next in the evening) and kept the
 * wait range hours wide for days (see `ETA_MAX_SIGMA_SHARE`). No cap only
 * without history and without a prior.
 */
export function capInterval(
  intervalMs: number,
  recentMs: readonly number[],
  priorMs = 0,
): number {
  const clean = Math.max(0, intervalMs);
  const recent = recentMs.slice(-ETA_INTERVAL_WINDOW);
  const m =
    recent.length >= ETA_MIN_INTERVALS || !(priorMs > 0)
      ? median(recent)
      : priorMs;
  if (m === null || m <= 0) return clean;
  return Math.min(clean, ETA_OUTLIER_FACTOR * m);
}

/**
 * Folds one interval into the EWMA with matching exponentially weighted
 * variance: `diff = x − mean; mean += α·diff; var = (1−α)(var + α·diff²)`.
 */
export function ewmaUpdate(state: EwmaState, intervalMs: number): EwmaState {
  if (state.count === 0) {
    return { mean: intervalMs, variance: 0, count: 1 };
  }
  const diff = intervalMs - state.mean;
  const incr = ETA_ALPHA * diff;
  return {
    mean: state.mean + incr,
    variance: (1 - ETA_ALPHA) * (state.variance + diff * incr),
    count: state.count + 1,
  };
}

export interface ServiceRate {
  /** Expected time between two calls (ms). */
  meanMs: number;
  /** Standard deviation of that time (ms). */
  sigmaMs: number;
  /** True while fewer than ETA_MIN_INTERVALS intervals exist. */
  coldStart: boolean;
}

/**
 * The queue's average time per person over the last 28 days (`analytics_hourly`
 * intervals, the "Avg service" of the business page), sent to the QueueDO by
 * the Worker when the queue opens.
 */
export interface ServiceAverage {
  avgMs: number;
  /** Next-to-Next intervals the average is taken over. */
  samples: number;
}

/**
 * Fewest intervals in 28 days before the average replaces the configured
 * service time as the prior (the same bar as the public stats).
 */
export const ETA_AVG_MIN_SAMPLES = STATS_MIN_SAMPLES;

/**
 * The prior of the wait estimate, in minutes (owner 2026-12-06): the queue's
 * 4-week average service time when it has at least ETA_AVG_MIN_SAMPLES
 * intervals, else the configured `serviceMinutesHint`.
 */
export function etaPriorMinutes(
  serviceMinutesHint: number,
  avg: ServiceAverage | null | undefined,
): number {
  if (avg && avg.samples >= ETA_AVG_MIN_SAMPLES && avg.avgMs > 0) {
    return avg.avgMs / MINUTE_MS;
  }
  return serviceMinutesHint;
}

/**
 * The interval estimate to use. Before ETA_MIN_INTERVALS: the prior (the
 * 4-week average or the configured time, `etaPriorMinutes`). After: the EWMA
 * blended with the prior (the prior weighs ETA_HINT_WEIGHT intervals), never
 * below max(1 min, 25% of the prior); σ from the EWMA variance, never above
 * ETA_MAX_SIGMA_SHARE × that per-person time.
 */
export function serviceRate(
  state: EwmaState,
  priorMinutes: number,
): ServiceRate {
  const hintMs = Math.max(0, priorMinutes) * MINUTE_MS;
  if (state.count < ETA_MIN_INTERVALS) {
    return {
      meanMs: hintMs,
      sigmaMs: hintMs * ETA_COLD_SIGMA_SHARE,
      coldStart: true,
    };
  }
  const blended =
    (state.count * Math.max(0, state.mean) + ETA_HINT_WEIGHT * hintMs) /
    (state.count + ETA_HINT_WEIGHT);
  const floor = Math.max(ETA_FLOOR_MS, ETA_FLOOR_HINT_SHARE * hintMs);
  const meanMs = Math.max(floor, blended);
  return {
    meanMs,
    sigmaMs: Math.min(
      Math.sqrt(Math.max(0, state.variance)),
      ETA_MAX_SIGMA_SHARE * meanMs,
    ),
    coldStart: false,
  };
}

export interface WaitInput {
  now: number;
  /** Waiting tokens before this one. */
  peopleAhead: number;
  rate: ServiceRate;
  /**
   * When the person now with staff was called. Null when nobody is with staff
   * (nothing to subtract: the next call waits on staff, not on a service).
   */
  intervalStartedAt: number | null;
  /** Paused time inside the current interval (ms), excluded from "elapsed". */
  pausedInIntervalMs: number;
}

export interface WaitEstimate {
  /** Expected call time (epoch ms), never before `now`. */
  expectedMs: number;
  lowMs: number;
  highMs: number;
  /** Expected call − 5 min, never before `now`. */
  beBackByMs: number;
}

/**
 * For `k = peopleAhead + 1`: expected = now + k·mean − elapsed (elapsed = active
 * time of the current interval, at most 75% of one mean, so a long service or
 * an idle counter never makes the people waiting "due now"), range = expected
 * ± 1.28·σ·√k (at least ±max(1 min, 10% of k·mean)), low clamped to now.
 */
export function estimateWait(input: WaitInput): WaitEstimate {
  const { now, rate } = input;
  const k = Math.max(0, input.peopleAhead) + 1;
  const elapsed =
    input.intervalStartedAt === null
      ? 0
      : Math.min(
          (1 - ETA_MIN_REMAINING_SHARE) * rate.meanMs,
          Math.max(
            0,
            now -
              input.intervalStartedAt -
              Math.max(0, input.pausedInIntervalMs),
          ),
        );
  const expectedMs = Math.max(now, Math.round(now + k * rate.meanMs - elapsed));
  const halfWidth = Math.max(
    ETA_Z * rate.sigmaMs * Math.sqrt(k),
    ETA_MIN_HALF_WIDTH_MS,
    ETA_MIN_HALF_WIDTH_SHARE * k * rate.meanMs,
  );
  const lowMs = Math.max(now, Math.round(expectedMs - halfWidth));
  const highMs = Math.max(lowMs + 1, Math.round(expectedMs + halfWidth));
  return {
    expectedMs,
    lowMs,
    highMs,
    beBackByMs: Math.max(now, expectedMs - BE_BACK_BUFFER_MS),
  };
}

/** Leave-home-by = expected − straight-line distance ÷ 20 km/h − 10 min. */
export function leaveHomeBy(expectedMs: number, distanceM: number): number {
  const travelMs =
    (Math.max(0, distanceM) / (ASSUMED_SPEED_KMH * 1000)) * 3_600_000;
  return Math.round(expectedMs - travelMs - LEAVE_HOME_BUFFER_MS);
}

/** ETA accuracy: did the call fall inside the range shown at join? */
export function etaHit(calledAt: number, lowMs: number, highMs: number) {
  return calledAt >= lowMs && calledAt <= highMs;
}
