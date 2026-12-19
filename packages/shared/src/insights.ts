import { z } from "zod";
import { STATS_MIN_SAMPLES } from "./business";
import { CROWD_SAMPLE_MS } from "./crowd";
import {
  istDayStart,
  istLocalTime,
  WEEKDAYS,
  type Weekday,
  WeekdaySchema,
} from "./hours";
import { PaymentKind, PaymentStatus } from "./payments";

/**
 * Business Insights (Step 5, INS-01…08; HLD §5.1, architecture doc §13).
 * Analytics come from `analytics_hourly` and are computed when requested
 * (no rollup tables); earnings come from the append-only `ledger_entries`.
 * Days are IST days; times are epoch ms; money is integer paise.
 *
 * Everything here is pure: the Worker runs one SQL aggregate and hands the
 * rows to `buildAnalytics`, so the math and the plain-language insights are
 * unit-tested without a database.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const IST_OFFSET_MS = 5.5 * HOUR_MS;

// ---------- query ----------

/** INS-01: the two ranges the app offers. */
export const INSIGHTS_RANGES = [7, 28] as const;
export type InsightsRangeDays = (typeof INSIGHTS_RANGES)[number];

/** `?range=7|28` (days, default 7). */
export const InsightsRange = z
  .enum(["7", "28"])
  .default("7")
  .transform((v) => Number(v) as InsightsRangeDays);

/** GET /v1/businesses/:id/analytics query. */
export const AnalyticsQuery = z
  .object({
    range: InsightsRange,
    /** Only this queue (must belong to the business). */
    queueId: z.string().min(1).max(64).optional(),
  })
  .strict();
export type AnalyticsQuery = z.infer<typeof AnalyticsQuery>;

/** GET /v1/businesses/:id/earnings query (the event list is paginated). */
export const EarningsQuery = z
  .object({
    range: InsightsRange,
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().max(200).optional(),
  })
  .strict();
export type EarningsQuery = z.infer<typeof EarningsQuery>;

const RangeDays = z.union([z.literal(7), z.literal(28)]);
const int = () => z.number().int();

// ---------- shared averages (MAP-05 public stats use the same math) ----------

/** Sums of one or more `analytics_hourly` rows. */
export interface AnalyticsSums {
  joins: number;
  leaves: number;
  served: number;
  noShows: number;
  cancels: number;
  sumWaitMs: number;
  waits: number;
  sumIntervalMs: number;
  intervals: number;
  etaHits: number;
  etaTotal: number;
}

/** One `analytics_hourly` aggregate row: the sums of every queue for one IST hour. */
export interface AnalyticsHourRow extends AnalyticsSums {
  /** Start of the IST hour, epoch ms. */
  hourStart: number;
  /**
   * Time the queues were open and not paused in this hour, summed over the
   * queues (migration 0017). Null or absent: unknown (rows written before
   * it existed), never read as zero.
   */
  openMs?: number | null;
}

/**
 * One `crowd_hourly` row (migration 0017): the business's crowd camera in one
 * IST hour, sampled at most once a minute (`CROWD_SAMPLE_MS`). Counts only.
 */
export interface CrowdHourRow {
  hourStart: number;
  /** Minute samples taken. */
  samples: number;
  /** Sum of the people counted at those samples (÷ samples = average present). */
  sumCount: number;
  /** Most people counted in any post of the hour (not only the samples). */
  peakCount: number;
  /** Sum of the crowd wait (minutes) at the samples. */
  sumWaitMin: number;
  peakWaitMin: number;
  /** Samples taken while at least one of the business's queues was open. */
  openSamples: number;
  /** People counted at those samples. */
  openSumCount: number;
  /** People waiting in QPeer (all open queues) at those samples. */
  openSumWaiting: number;
}

export function emptySums(): AnalyticsSums {
  return {
    joins: 0,
    leaves: 0,
    served: 0,
    noShows: 0,
    cancels: 0,
    sumWaitMs: 0,
    waits: 0,
    sumIntervalMs: 0,
    intervals: 0,
    etaHits: 0,
    etaTotal: 0,
  };
}

function addSums(into: AnalyticsSums, r: AnalyticsSums): void {
  into.joins += r.joins;
  into.leaves += r.leaves;
  into.served += r.served;
  into.noShows += r.noShows;
  into.cancels += r.cancels;
  into.sumWaitMs += r.sumWaitMs;
  into.waits += r.waits;
  into.sumIntervalMs += r.sumIntervalMs;
  into.intervals += r.intervals;
  into.etaHits += r.etaHits;
  into.etaTotal += r.etaTotal;
}

/** Rounded average, or null below `min` samples (never a number from noise). */
export function avgOrNull(sum: number, n: number, min = STATS_MIN_SAMPLES) {
  return n >= min && n > 0 ? Math.round(sum / n) : null;
}

/** Whole percent of `part / whole`, or null below `min` in `whole`. */
export function pctOrNull(
  part: number,
  whole: number,
  min = STATS_MIN_SAMPLES,
) {
  return whole >= min && whole > 0 ? Math.round((part * 100) / whole) : null;
}

/**
 * Average wait, average service time and wait-estimate accuracy (% of
 * actual waits inside the shown range, INS-05) from summed hourly rows.
 * MAP-05's public stats and the owner's analytics both use this.
 */
export function statAverages(
  s: Pick<
    AnalyticsSums,
    | "sumWaitMs"
    | "waits"
    | "sumIntervalMs"
    | "intervals"
    | "etaHits"
    | "etaTotal"
  >,
  min = STATS_MIN_SAMPLES,
): {
  avgWaitMs: number | null;
  avgServiceMs: number | null;
  etaAccuracyPct: number | null;
} {
  return {
    avgWaitMs: avgOrNull(s.sumWaitMs, s.waits, min),
    avgServiceMs: avgOrNull(s.sumIntervalMs, s.intervals, min),
    etaAccuracyPct: pctOrNull(s.etaHits, s.etaTotal, min),
  };
}

// ---------- analytics response ----------

export const AnalyticsTotals = z.object({
  joins: int(),
  served: int(),
  noShows: int(),
  /** People who left the line themselves (LEFT). */
  left: int(),
  /** Paid reservations cancelled by the customer. */
  cancelled: int(),
  avgWaitMs: int().nullable(),
  avgServiceMs: int().nullable(),
  /** INS-05: % of actual waits inside the range the app showed. */
  etaAccuracyPct: int().nullable(),
  /** No-shows ÷ (served + no-shows). */
  noShowPct: int().nullable(),
  /** INS-04: (left + cancelled) ÷ joins — people who gave up waiting. */
  abandonmentPct: int().nullable(),
});
export type AnalyticsTotals = z.infer<typeof AnalyticsTotals>;

/** One IST day of the trend (INS-03). Averages are null below 3 samples. */
export const AnalyticsDay = z.object({
  dayStart: int(),
  /** IST date, `YYYY-MM-DD`. */
  date: z.string(),
  weekday: WeekdaySchema,
  joins: int(),
  served: int(),
  noShows: int(),
  left: int(),
  avgWaitMs: int().nullable(),
  avgServiceMs: int().nullable(),
});
export type AnalyticsDay = z.infer<typeof AnalyticsDay>;

/**
 * INS-02: average joins per weekday × IST hour over the range (each weekday
 * divided by how often it occurs in the range). `fromHour`/`toHour` (end
 * exclusive) frame the hours that had any joins, so the heat strip stays
 * compact; null when nothing happened.
 */
export const PeakHours = z.object({
  days: z.array(
    z.object({
      weekday: WeekdaySchema,
      /** 24 values, index = IST hour; one decimal. */
      avgJoins: z.array(z.number()).length(24),
    }),
  ),
  max: z.number(),
  fromHour: int().nullable(),
  toHour: int().nullable(),
});
export type PeakHours = z.infer<typeof PeakHours>;

export const InsightKind = z.enum(["busiest", "waits", "no_shows", "volume"]);
export type InsightKind = z.infer<typeof InsightKind>;

/** INS-06: one plain-language insight. `tone` colours the card. */
export const Insight = z.object({
  kind: InsightKind,
  tone: z.enum(["good", "bad", "neutral"]),
  text: z.string(),
});
export type Insight = z.infer<typeof Insight>;

/**
 * Crowd heat strip: average people present per weekday × IST hour, over the
 * minutes the camera was on (null: no camera data in that hour).
 */
export const CrowdStrip = z.object({
  days: z.array(
    z.object({
      weekday: WeekdaySchema,
      /** 24 values, index = IST hour; one decimal. */
      avgPresent: z.array(z.number().nullable()).length(24),
    }),
  ),
  max: z.number(),
  fromHour: int().nullable(),
  toHour: int().nullable(),
});
export type CrowdStrip = z.infer<typeof CrowdStrip>;

/**
 * The crowd camera in the range (migration 0017). The camera counts people
 * present at a moment, never unique visitors: every number here is "people
 * present" except `visitorsPerDay`, an estimate.
 */
export const CrowdInsights = z.object({
  /** Average people present while the camera was on (one decimal). */
  avgPresent: z.number(),
  peakPresent: int(),
  /** Start of the IST hour of the peak. */
  peakAt: int(),
  /** Average crowd wait in minutes (one decimal) while the camera was on. */
  avgWaitMin: z.number(),
  peakWaitMin: z.number(),
  /** Hours of camera data (minute samples ÷ 60, one decimal). */
  cameraHours: z.number(),
  strip: CrowdStrip,
  /**
   * People waiting in QPeer ÷ people present, at the same minute samples,
   * only while a queue was open; null below 30 such samples.
   */
  queueSharePct: int().nullable(),
  /**
   * Estimate: person-minutes counted ÷ the average stay (average wait + time
   * per person), per day with camera data. Null when the stay is unknown.
   */
  visitorsPerDay: int().nullable(),
  /** At most one "What stands out" sentence from the camera. */
  insight: z
    .object({ tone: z.enum(["good", "bad", "neutral"]), text: z.string() })
    .nullable(),
});
export type CrowdInsights = z.infer<typeof CrowdInsights>;

/** One 7-day block of the range, oldest first (the earnings "By week" blocks). */
export const AnalyticsWeek = z.object({
  weekStart: int(),
  /** IST date of the first day, `YYYY-MM-DD`. */
  date: z.string(),
  served: int(),
  avgWaitMs: int().nullable(),
  /** Average people present (crowd camera), null without camera data. */
  avgPresent: z.number().nullable(),
});
export type AnalyticsWeek = z.infer<typeof AnalyticsWeek>;

/** A weekday × hour that was open but served nobody, `idle` of `open` times. */
export const IdleSlot = z.object({
  weekday: WeekdaySchema,
  hour: int(),
  idle: int(),
  open: int(),
});
export type IdleSlot = z.infer<typeof IdleSlot>;

/**
 * Counter usage (service utilisation). Only hours whose open time is known
 * (written since migration 0017) count.
 */
export const Utilisation = z.object({
  /**
   * served × time per person ÷ open time, capped at 100; null below one
   * open hour or without a time per person.
   */
  busyPct: int().nullable(),
  /** Known open (not paused) time, summed over queues. */
  openMs: int(),
  /** Hours open at least 30 min, and those of them that served nobody. */
  openHours: int(),
  idleHours: int(),
  /**
   * The weekday × hours most often open with nobody served (up to 3): only
   * those idle at least twice and at least half of the times open.
   */
  quietest: z.array(IdleSlot).max(3),
});
export type Utilisation = z.infer<typeof Utilisation>;

export const InsightsQueue = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(["active", "archived"]),
});
export type InsightsQueue = z.infer<typeof InsightsQueue>;

/** GET /v1/businesses/:id/analytics (owner and staff). */
export const AnalyticsResponse = z.object({
  businessId: z.string(),
  /** The queue filter, or null for the whole business. */
  queueId: z.string().nullable(),
  rangeDays: RangeDays,
  /** IST midnight that starts the range (the range ends at `to` = now). */
  from: int(),
  to: int(),
  /**
   * INS-08: false until the business has any analytics at all ("Insights
   * appear after your first day of queues"). `firstDataAt` = first hour.
   */
  hasData: z.boolean(),
  firstDataAt: int().nullable(),
  /** The business's queues, for the filter. */
  queues: z.array(InsightsQueue),
  totals: AnalyticsTotals,
  /**
   * The same length of time just before `from`, up to the same time of day.
   * All zero and null when the business's data does not cover that whole
   * period (`previousCovered`), so no app shows a change against it.
   */
  previous: AnalyticsTotals,
  days: z.array(AnalyticsDay),
  peak: PeakHours,
  /** INS-06: 0–3 insights; none when the data is too thin to say anything. */
  insights: z.array(Insight).max(3),
  // Added 2026-12-18; optional so app 1.0.0 and saved answers still parse.
  /** 7-day blocks of the range, oldest first. */
  weeks: z.array(AnalyticsWeek).optional(),
  /** Null when no hour of the range has a known open time. */
  utilisation: Utilisation.nullable().optional(),
  /** The business's crowd camera; null without camera data in the range. */
  crowd: CrowdInsights.nullable().optional(),
});
export type AnalyticsResponse = z.infer<typeof AnalyticsResponse>;

// ---------- analytics math ----------

/** Daily averages need at least this many samples (else null, a gap in the chart). */
export const DAY_MIN_SAMPLES = 3;
/** Busiest-hours insight: joins in the range needed before saying anything. */
export const INSIGHT_MIN_JOINS = 30;
/** No-show insight: served + no-shows needed in both periods. */
export const INSIGHT_MIN_OUTCOMES = 30;
/** Volume insight: people served needed in both periods. */
export const INSIGHT_MIN_SERVED = 30;
/** The busiest 2-hour window must be this many times the average busy hour. */
export const BUSIEST_FACTOR = 1.5;

/** IST `YYYY-MM-DD` of an IST day start. */
export function istDate(dayStart: number): string {
  return new Date(dayStart + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The range: IST midnight `rangeDays - 1` days before today, up to now. */
export function insightsWindow(
  now: number,
  rangeDays: number,
): { from: number; to: number; previousFrom: number; previousTo: number } {
  const from = istDayStart(now) - (rangeDays - 1) * DAY_MS;
  return {
    from,
    to: now,
    previousFrom: from - rangeDays * DAY_MS,
    // Same time of day: a half-finished today is compared with a
    // half-finished day, never with a whole one.
    previousTo: now - rangeDays * DAY_MS,
  };
}

/**
 * True when the business has data for the whole period before the range,
 * so changes against it mean something. A business whose history starts
 * inside that period (new, or a demo seeded 6 weeks ago with a 28-day range)
 * would show a false jump. The first day counts whole: data that starts at
 * 9 AM on the day the period starts still covers it.
 */
export function previousCovered(
  firstDataAt: number | null,
  from: number,
  rangeDays: number,
): boolean {
  if (firstDataAt === null) return false;
  return istDayStart(firstDataAt) <= from - rangeDays * DAY_MS;
}

/** A weekday × hour is listed as idle from this many idle times… */
export const IDLE_SLOT_MIN_TIMES = 2;
/** …and only when idle at least half of the times it was open. */
export const IDLE_SLOT_MIN_SHARE = 0.5;

/** A weekday × hour that is idle as a pattern, never a one-off. */
export function isIdlePattern(s: IdleSlot): boolean {
  return (
    s.idle >= IDLE_SLOT_MIN_TIMES && s.idle >= IDLE_SLOT_MIN_SHARE * s.open
  );
}

/**
 * Indices of a chart's x-axis labels: every `step`-th point from the first,
 * with `step` the smallest that keeps the count at `maxLabels` or under, so
 * the labels are evenly spaced and never crowd.
 */
export function axisLabelIndices(n: number, maxLabels: number): number[] {
  if (n <= 0) return [];
  const step = Math.max(1, Math.ceil(n / Math.max(1, maxLabels)));
  const out: number[] = [];
  for (let i = 0; i < n; i += step) out.push(i);
  return out;
}

function totalsOf(s: AnalyticsSums): AnalyticsTotals {
  return {
    joins: s.joins,
    served: s.served,
    noShows: s.noShows,
    left: s.leaves,
    cancelled: s.cancels,
    ...statAverages(s),
    noShowPct: pctOrNull(s.noShows, s.served + s.noShows),
    abandonmentPct: pctOrNull(s.leaves + s.cancels, s.joins),
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** "12 AM", "9 AM", "12 PM", "5 PM" for an hour 0–24. */
export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const suffix = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${suffix}`;
}

/** "10 AM–12 PM" for the hours [from, to). */
export function hourRangeLabel(from: number, to: number): string {
  return `${hourLabel(from)}–${hourLabel(to)}`;
}

export const WEEKDAY_NAMES: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

export const WEEKDAY_SHORT: Record<Weekday, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

function periodLabel(rangeDays: number): string {
  return rangeDays === 7 ? "last week" : `the ${rangeDays / 7} weeks before`;
}

function busiestInsight(
  peak: PeakHours,
  occurrences: Record<Weekday, number>,
  joins: number,
): Insight | null {
  if (joins < INSIGHT_MIN_JOINS) return null;
  let best: { weekday: Weekday; hour: number; value: number } | null = null;
  let busySum = 0;
  let busyCells = 0;
  for (const d of peak.days) {
    for (let h = 0; h < 24; h++) {
      const v = d.avgJoins[h] ?? 0;
      if (v > 0) {
        busySum += v;
        busyCells++;
      }
      if (h === 23) continue;
      const pair = v + (d.avgJoins[h + 1] ?? 0);
      // Strictly greater: ties keep the earlier weekday and hour.
      if (!best || pair > best.value) {
        best = { weekday: d.weekday, hour: h, value: pair };
      }
    }
  }
  if (!best || busyCells === 0) return null;
  const meanBusy = busySum / busyCells;
  if (best.value / 2 < BUSIEST_FACTOR * meanBusy) return null;
  const range = hourRangeLabel(best.hour, best.hour + 2);
  const name = WEEKDAY_NAMES[best.weekday];
  const text =
    occurrences[best.weekday] >= 2
      ? `${name}s ${range} are your busiest hours`
      : `${name} ${range} was your busiest time`;
  return { kind: "busiest", tone: "neutral", text };
}

function waitsInsight(
  cur: AnalyticsSums,
  prev: AnalyticsSums,
  rangeDays: number,
): Insight | null {
  const a = avgOrNull(cur.sumWaitMs, cur.waits);
  const b = avgOrNull(prev.sumWaitMs, prev.waits);
  if (a === null || b === null || b === 0) return null;
  const minutes = Math.round(Math.abs(a - b) / 60_000);
  if (minutes < 1 || Math.abs(a - b) / b < 0.1) return null;
  const shorter = a < b;
  return {
    kind: "waits",
    tone: shorter ? "good" : "bad",
    text: `Your waits got ${minutes} min ${shorter ? "shorter" : "longer"} than ${periodLabel(rangeDays)}`,
  };
}

function noShowInsight(
  cur: AnalyticsSums,
  prev: AnalyticsSums,
  rangeDays: number,
): Insight | null {
  const nc = cur.served + cur.noShows;
  const np = prev.served + prev.noShows;
  if (nc < INSIGHT_MIN_OUTCOMES || np < INSIGHT_MIN_OUTCOMES) return null;
  const rc = cur.noShows / nc;
  const rp = prev.noShows / np;
  if (rp === 0) return null;
  const rel = (rc - rp) / rp;
  if (Math.abs(rel) < 0.2 || Math.abs(rc - rp) < 0.02) return null;
  const up = rel > 0;
  return {
    kind: "no_shows",
    tone: up ? "bad" : "good",
    text: `No-shows are ${up ? "up" : "down"} ${Math.round(Math.abs(rel) * 100)}% vs ${periodLabel(rangeDays)}`,
  };
}

function volumeInsight(
  cur: AnalyticsSums,
  prev: AnalyticsSums,
  rangeDays: number,
): Insight | null {
  if (cur.served < INSIGHT_MIN_SERVED || prev.served < INSIGHT_MIN_SERVED) {
    return null;
  }
  const rel = (cur.served - prev.served) / prev.served;
  if (Math.abs(rel) < 0.15) return null;
  const more = rel > 0;
  return {
    kind: "volume",
    tone: more ? "good" : "neutral",
    text: `You served ${Math.round(Math.abs(rel) * 100)}% ${more ? "more" : "fewer"} people than ${periodLabel(rangeDays)}`,
  };
}

// ---------- counter usage and crowd math (2026-12-18) ----------

/** An hour counts as open when its queues were open at least this long. */
export const OPEN_HOUR_MIN_MS = 30 * 60_000;
/** Busy share needs at least this much known open time. */
export const BUSY_MIN_OPEN_MS = HOUR_MS;
/** "About N in 10 use QPeer" needs this many samples with a queue open. */
export const CROWD_SHARE_MIN_SAMPLES = 30;
/** The visitors estimate needs this many camera samples (3 hours). */
export const VISITORS_MIN_SAMPLES = 180;
/** The crowd sentence needs this many camera samples (10 hours). */
export const CROWD_INSIGHT_MIN_SAMPLES = 600;

/**
 * Busy share of the counter, whole percent: served × time per person ÷ open
 * time, capped at 100. "Time per person" is the queue's average gap between
 * calls while people were waiting (`avgServiceMs`), so with 2 counters it is
 * about half a service and the share is per counter. Null below one open
 * hour or without a time per person.
 */
export function busyShare(
  served: number,
  avgServiceMs: number | null,
  openMs: number,
): number | null {
  if (avgServiceMs === null || openMs < BUSY_MIN_OPEN_MS) return null;
  return Math.min(100, Math.round((served * avgServiceMs * 100) / openMs));
}

/**
 * Share of the people present who were waiting in QPeer, whole percent, at
 * the same minute samples (only samples with a queue open). Null below
 * `CROWD_SHARE_MIN_SAMPLES` samples or when nobody was counted; capped at 100
 * (the camera may miss people the queue has).
 */
export function crowdQueueShare(
  openSumWaiting: number,
  openSumCount: number,
  openSamples: number,
): number | null {
  if (openSamples < CROWD_SHARE_MIN_SAMPLES || openSumCount <= 0) return null;
  return Math.min(100, Math.round((openSumWaiting * 100) / openSumCount));
}

/**
 * Estimated different people a day (Little's law): the person-minutes the
 * camera counted ÷ how long one person stays (average wait + time per
 * person), per day with camera data. Null when the stay is unknown, there
 * are under `VISITORS_MIN_SAMPLES` samples, or no day had data.
 */
export function visitorsPerDay(
  sumCount: number,
  samples: number,
  stayMs: number | null,
  days: number,
): number | null {
  if (stayMs === null || stayMs <= 0 || days <= 0) return null;
  if (samples < VISITORS_MIN_SAMPLES) return null;
  return Math.round((sumCount * CROWD_SAMPLE_MS) / stayMs / days);
}

/** "about 4 in 10" from a whole percent (at least "1 in 10" above 0). */
export function inTenText(pct: number): string {
  const n = pct > 0 ? Math.max(1, Math.round(pct / 10)) : 0;
  return `about ${n} in 10`;
}

function crowdInsight(
  strip: CrowdStrip,
  occurrences: Record<Weekday, number>,
  samples: number,
): CrowdInsights["insight"] {
  if (samples < CROWD_INSIGHT_MIN_SAMPLES) return null;
  let best: { weekday: Weekday; hour: number; value: number } | null = null;
  let sum = 0;
  let cells = 0;
  for (const d of strip.days) {
    for (let h = 0; h < 24; h++) {
      const v = d.avgPresent[h];
      if (v === null || v === undefined) continue;
      sum += v;
      cells++;
      const next = d.avgPresent[h + 1];
      if (h === 23 || next === null || next === undefined) continue;
      const pair = (v + next) / 2;
      if (!best || pair > best.value) {
        best = { weekday: d.weekday, hour: h, value: pair };
      }
    }
  }
  if (!best || cells === 0) return null;
  if (best.value < BUSIEST_FACTOR * (sum / cells)) return null;
  const range = hourRangeLabel(best.hour, best.hour + 2);
  const name = WEEKDAY_NAMES[best.weekday];
  const people = Math.round(best.value);
  const text =
    occurrences[best.weekday] >= 2
      ? `${name}s ${range} are your most crowded hours, about ${people} people here`
      : `${name} ${range} was your most crowded time, about ${people} people here`;
  return { tone: "neutral", text };
}

interface CrowdSums {
  samples: number;
  sumCount: number;
  sumWaitMin: number;
  openSamples: number;
  openSumCount: number;
  openSumWaiting: number;
}

const emptyCrowd = (): CrowdSums => ({
  samples: 0,
  sumCount: 0,
  sumWaitMin: 0,
  openSamples: 0,
  openSumCount: 0,
  openSumWaiting: 0,
});

function buildCrowd(
  rows: readonly CrowdHourRow[],
  w: { from: number; to: number },
  rangeDays: number,
  dayWeekday: readonly Weekday[],
  occurrences: Record<Weekday, number>,
  stayMs: number | null,
): { crowd: CrowdInsights | null; weekPresent: (number | null)[] } {
  const total = emptyCrowd();
  const weeks = Array.from({ length: Math.ceil(rangeDays / 7) }, emptyCrowd);
  const cellCount = Object.fromEntries(
    WEEKDAYS.map((d) => [d, new Array<number>(24).fill(0)]),
  ) as Record<Weekday, number[]>;
  const cellSamples = Object.fromEntries(
    WEEKDAYS.map((d) => [d, new Array<number>(24).fill(0)]),
  ) as Record<Weekday, number[]>;
  const daysWithData = new Set<number>();
  let peakPresent = 0;
  let peakAt: number | null = null;
  let peakWaitMin = 0;

  for (const r of rows) {
    if (r.hourStart < w.from || r.hourStart > w.to) continue;
    if (r.samples <= 0 && r.peakCount <= 0) continue;
    const i = Math.floor((r.hourStart - w.from) / DAY_MS);
    const wd = dayWeekday[i];
    if (!wd) continue;
    total.samples += r.samples;
    total.sumCount += r.sumCount;
    total.sumWaitMin += r.sumWaitMin;
    total.openSamples += r.openSamples;
    total.openSumCount += r.openSumCount;
    total.openSumWaiting += r.openSumWaiting;
    const week = weeks[Math.floor(i / 7)];
    if (week) {
      week.samples += r.samples;
      week.sumCount += r.sumCount;
    }
    if (r.samples > 0) daysWithData.add(i);
    const hour = Math.floor((r.hourStart - (w.from + i * DAY_MS)) / HOUR_MS);
    cellCount[wd][hour] = (cellCount[wd][hour] ?? 0) + r.sumCount;
    cellSamples[wd][hour] = (cellSamples[wd][hour] ?? 0) + r.samples;
    // Ties keep the earlier hour.
    if (peakAt === null || r.peakCount > peakPresent) {
      peakPresent = r.peakCount;
      peakAt = r.hourStart;
    }
    peakWaitMin = Math.max(peakWaitMin, r.peakWaitMin);
  }
  const weekPresent = weeks.map((s) =>
    s.samples > 0 ? round1(s.sumCount / s.samples) : null,
  );
  if (total.samples <= 0 || peakAt === null) {
    return { crowd: null, weekPresent };
  }

  let max = 0;
  let fromHour: number | null = null;
  let toHour: number | null = null;
  const days = WEEKDAYS.map((weekday) => {
    const avgPresent = cellSamples[weekday].map((n, h) =>
      n > 0 ? round1((cellCount[weekday][h] ?? 0) / n) : null,
    );
    avgPresent.forEach((v, h) => {
      if (v === null) return;
      max = Math.max(max, v);
      fromHour = fromHour === null ? h : Math.min(fromHour, h);
      toHour = toHour === null ? h + 1 : Math.max(toHour, h + 1);
    });
    return { weekday, avgPresent };
  });
  const strip: CrowdStrip = { days, max, fromHour, toHour };

  return {
    weekPresent,
    crowd: {
      avgPresent: round1(total.sumCount / total.samples),
      peakPresent,
      peakAt,
      avgWaitMin: round1(total.sumWaitMin / total.samples),
      peakWaitMin: round1(peakWaitMin),
      cameraHours: round1(total.samples / (HOUR_MS / CROWD_SAMPLE_MS)),
      strip,
      queueSharePct: crowdQueueShare(
        total.openSumWaiting,
        total.openSumCount,
        total.openSamples,
      ),
      visitorsPerDay: visitorsPerDay(
        total.sumCount,
        total.samples,
        stayMs,
        daysWithData.size,
      ),
      insight: crowdInsight(strip, occurrences, total.samples),
    },
  };
}

/**
 * Builds the analytics answer from the hourly rows of the range and of the
 * period before it (rows outside both are ignored), and the crowd camera's
 * hourly rows of the range. Deterministic: the same rows and `now` always
 * give the same answer.
 */
export function buildAnalytics(
  rows: readonly AnalyticsHourRow[],
  opts: {
    now: number;
    rangeDays: InsightsRangeDays;
    crowd?: readonly CrowdHourRow[];
    /**
     * The business's first analytics hour. Changes against the period
     * before (the `previous` totals and the comparing insights) are given
     * only when it covers that whole period (`previousCovered`).
     */
    firstDataAt: number | null;
  },
): Pick<
  AnalyticsResponse,
  | "from"
  | "to"
  | "totals"
  | "previous"
  | "days"
  | "peak"
  | "insights"
  | "weeks"
  | "utilisation"
  | "crowd"
> {
  const { now, rangeDays } = opts;
  const w = insightsWindow(now, rangeDays);
  const cur = emptySums();
  const prev = emptySums();
  const daySums = Array.from({ length: rangeDays }, () => emptySums());
  const occurrences = Object.fromEntries(WEEKDAYS.map((d) => [d, 0])) as Record<
    Weekday,
    number
  >;
  const dayWeekday: Weekday[] = [];
  for (let i = 0; i < rangeDays; i++) {
    const wd = istLocalTime(w.from + i * DAY_MS).day;
    dayWeekday.push(wd);
    occurrences[wd]++;
  }
  const grid = Object.fromEntries(
    WEEKDAYS.map((d) => [d, new Array<number>(24).fill(0)]),
  ) as Record<Weekday, number[]>;
  // Counter usage: only hours whose open time is known.
  let openMs = 0;
  let servedOpenKnown = 0;
  let openHours = 0;
  let idleHours = 0;
  const idleCells = new Map<string, IdleSlot>();

  for (const r of rows) {
    if (r.hourStart >= w.from && r.hourStart <= w.to) {
      addSums(cur, r);
      const i = Math.floor((r.hourStart - w.from) / DAY_MS);
      const day = daySums[i];
      const wd = dayWeekday[i];
      if (!day || !wd) continue;
      addSums(day, r);
      const hour = Math.floor((r.hourStart - (w.from + i * DAY_MS)) / HOUR_MS);
      const cells = grid[wd];
      cells[hour] = (cells[hour] ?? 0) + r.joins;
      if (typeof r.openMs === "number") {
        openMs += r.openMs;
        servedOpenKnown += r.served;
        if (r.openMs >= OPEN_HOUR_MIN_MS) {
          openHours++;
          const key = `${wd}|${hour}`;
          const slot = idleCells.get(key) ?? {
            weekday: wd,
            hour,
            idle: 0,
            open: 0,
          };
          slot.open++;
          if (r.served === 0) {
            idleHours++;
            slot.idle++;
          }
          idleCells.set(key, slot);
        }
      }
    } else if (r.hourStart >= w.previousFrom && r.hourStart <= w.previousTo) {
      addSums(prev, r);
    }
  }

  let max = 0;
  let fromHour: number | null = null;
  let toHour: number | null = null;
  const peakDays = WEEKDAYS.map((weekday) => {
    const n = occurrences[weekday];
    const avgJoins = grid[weekday].map((v) => (n > 0 ? round1(v / n) : 0));
    avgJoins.forEach((v, h) => {
      if (v <= 0) return;
      max = Math.max(max, v);
      fromHour = fromHour === null ? h : Math.min(fromHour, h);
      toHour = toHour === null ? h + 1 : Math.max(toHour, h + 1);
    });
    return { weekday, avgJoins };
  });
  const peak: PeakHours = { days: peakDays, max, fromHour, toHour };

  const days: AnalyticsDay[] = daySums.map((s, i) => {
    const dayStart = w.from + i * DAY_MS;
    const avg = statAverages(s, DAY_MIN_SAMPLES);
    return {
      dayStart,
      date: istDate(dayStart),
      weekday: dayWeekday[i] ?? "mon",
      joins: s.joins,
      served: s.served,
      noShows: s.noShows,
      left: s.leaves,
      avgWaitMs: avg.avgWaitMs,
      avgServiceMs: avg.avgServiceMs,
    };
  });

  // Without data for the whole period before, there is nothing to compare.
  const covered = previousCovered(opts.firstDataAt, w.from, rangeDays);
  const before = covered ? prev : emptySums();
  const insights = [
    busiestInsight(peak, occurrences, cur.joins),
    covered ? waitsInsight(cur, prev, rangeDays) : null,
    covered ? noShowInsight(cur, prev, rangeDays) : null,
    covered ? volumeInsight(cur, prev, rangeDays) : null,
  ]
    .filter((x): x is Insight => x !== null)
    .slice(0, 3);

  const totals = totalsOf(cur);
  const stayMs =
    totals.avgWaitMs !== null && totals.avgServiceMs !== null
      ? totals.avgWaitMs + totals.avgServiceMs
      : null;
  const { crowd, weekPresent } = buildCrowd(
    opts.crowd ?? [],
    w,
    rangeDays,
    dayWeekday,
    occurrences,
    stayMs,
  );

  const weeks: AnalyticsWeek[] = [];
  for (let i = 0; i < rangeDays; i += 7) {
    const s = emptySums();
    for (const d of daySums.slice(i, i + 7)) addSums(s, d);
    const weekStart = w.from + i * DAY_MS;
    weeks.push({
      weekStart,
      date: istDate(weekStart),
      served: s.served,
      avgWaitMs: avgOrNull(s.sumWaitMs, s.waits),
      avgPresent: weekPresent[i / 7] ?? null,
    });
  }

  const utilisation: Utilisation | null =
    openMs > 0
      ? {
          busyPct: busyShare(servedOpenKnown, totals.avgServiceMs, openMs),
          openMs,
          openHours,
          idleHours,
          // Only a pattern, never a one-off: idle at least twice and at
          // least half of the times open. Most often idle first, then the
          // larger share, then calendar order.
          quietest: [...idleCells.values()]
            .filter(isIdlePattern)
            .sort(
              (a, b) =>
                b.idle - a.idle ||
                b.idle / b.open - a.idle / a.open ||
                WEEKDAYS.indexOf(a.weekday) - WEEKDAYS.indexOf(b.weekday) ||
                a.hour - b.hour,
            )
            .slice(0, 3),
        }
      : null;

  return {
    from: w.from,
    to: w.to,
    totals,
    previous: totalsOf(before),
    days,
    peak,
    insights,
    weeks,
    utilisation,
    crowd,
  };
}

// ---------- earnings (INS-07) ----------

export const EarningsTotals = z.object({
  /** Fees captured (reservations, passes, upgrades). */
  capturedPaise: int(),
  /** Refunded to customers (a positive number). */
  refundedPaise: int(),
  /** Fees kept from no-shows (the capture split stands; information only). */
  forfeitedPaise: int(),
  /** Net business share after refunds (ledger `business_share`). */
  businessSharePaise: int(),
  /** Net Qpeer share after refunds (ledger `platform_share`). */
  platformSharePaise: int(),
  /** captured − refunded = business share + Qpeer share. */
  netPaise: int(),
  captures: int(),
  refunds: int(),
  forfeits: int(),
});
export type EarningsTotals = z.infer<typeof EarningsTotals>;

export const EarningsDay = EarningsTotals.extend({
  dayStart: int(),
  date: z.string(),
});
export type EarningsDay = z.infer<typeof EarningsDay>;

export const EarningsEventKind = z.enum(["capture", "refund", "forfeit"]);
export type EarningsEventKind = z.infer<typeof EarningsEventKind>;

/**
 * One money event of one payment, built from its ledger rows: a capture (fee
 * + split), a refund (negative amount + reversed split) or a forfeit (marker,
 * amount 0: the business keeps its share). The list over the whole range adds
 * up exactly to `totals`.
 */
export const EarningsEvent = z.object({
  /** `<kind>:<paymentId>` (one event of each kind per payment at most). */
  id: z.string(),
  kind: EarningsEventKind,
  at: int(),
  paymentId: z.string(),
  paymentKind: PaymentKind,
  paymentStatus: PaymentStatus,
  /** The fee the customer paid. */
  paymentAmountPaise: int(),
  /** Money that moved: + for a capture, − for a refund, 0 for a forfeit. */
  amountPaise: int(),
  businessSharePaise: int(),
  platformSharePaise: int(),
  queueId: z.string(),
  queueName: z.string(),
  tokenId: z.string().nullable(),
});
export type EarningsEvent = z.infer<typeof EarningsEvent>;

/** GET /v1/businesses/:id/earnings (owner). */
export const EarningsResponse = z.object({
  businessId: z.string(),
  rangeDays: RangeDays,
  from: int(),
  to: int(),
  /** INS-08: false until the business has any ledger entry. */
  hasData: z.boolean(),
  firstDataAt: int().nullable(),
  /** The demo split (business keeps this %). */
  businessSharePct: int(),
  totals: EarningsTotals,
  /** Every IST day of the range, oldest first (zero-filled). */
  days: z.array(EarningsDay),
  /** Newest first; `nextCursor` gives the next page of the same range. */
  items: z.array(EarningsEvent),
  nextCursor: z.string().nullable(),
});
export type EarningsResponse = z.infer<typeof EarningsResponse>;

export function emptyEarningsTotals(): EarningsTotals {
  return {
    capturedPaise: 0,
    refundedPaise: 0,
    forfeitedPaise: 0,
    businessSharePaise: 0,
    platformSharePaise: 0,
    netPaise: 0,
    captures: 0,
    refunds: 0,
    forfeits: 0,
  };
}

export function sumEarnings(list: readonly EarningsTotals[]): EarningsTotals {
  const t = emptyEarningsTotals();
  for (const d of list) {
    t.capturedPaise += d.capturedPaise;
    t.refundedPaise += d.refundedPaise;
    t.forfeitedPaise += d.forfeitedPaise;
    t.businessSharePaise += d.businessSharePaise;
    t.platformSharePaise += d.platformSharePaise;
    t.netPaise += d.netPaise;
    t.captures += d.captures;
    t.refunds += d.refunds;
    t.forfeits += d.forfeits;
  }
  return t;
}

/**
 * Zero-filled IST days of the range from per-day sums keyed by IST day start
 * (rows outside the range are ignored).
 */
export function earningsDays(
  byDay: ReadonlyMap<number, EarningsTotals>,
  from: number,
  rangeDays: number,
): EarningsDay[] {
  return Array.from({ length: rangeDays }, (_, i) => {
    const dayStart = from + i * DAY_MS;
    return {
      ...(byDay.get(dayStart) ?? emptyEarningsTotals()),
      dayStart,
      date: istDate(dayStart),
    };
  });
}

/** INS-07 "by week": 7-day blocks of the range, oldest first. */
export function earningsWeeks(
  days: readonly EarningsDay[],
): { weekStart: number; totals: EarningsTotals }[] {
  const out: { weekStart: number; totals: EarningsTotals }[] = [];
  for (let i = 0; i < days.length; i += 7) {
    const block = days.slice(i, i + 7);
    const first = block[0];
    if (!first) continue;
    out.push({ weekStart: first.dayStart, totals: sumEarnings(block) });
  }
  return out;
}
