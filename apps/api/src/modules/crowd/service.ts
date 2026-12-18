import {
  businessShownWait,
  CROWD_HEARTBEAT_MS,
  CROWD_SAMPLE_MS,
  CROWD_TOKEN_PREFIX,
  type CreateCrowdCounterBody,
  type CreateCrowdCounterResponse,
  type CrowdCountersResponse,
  type CrowdCounterView,
  type CrowdInfo,
  type CrowdPostResponse,
  crowdWaitMinutes,
  freshCrowd,
  QUEUE_SETTINGS_DEFAULTS,
  type QueueWaitRow,
  summarizeQueues,
} from "@qpeer/shared";
import { eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { crowdReadings } from "../../db/schema";
import { notFound } from "../../lib/errors";
import { sha256Hex } from "../../lib/hmac";
import { newId } from "../../lib/ids";
import { istHourStart } from "../../queue/scheduler";

/*
 * Crowd counter (demo, 2026-12-09; architecture doc §12 "Crowd counter").
 * A counter is a camera box at a business that posts head counts with its
 * own bearer token. Only the token's SHA-256 is stored. One reading row per
 * business, written only when the count or the crowd wait changes, or as a
 * heartbeat at most every 2 min (D1 row writes, free plan).
 *
 * Crowd chain (2026-12-10): the count becomes a crowd wait when it is
 * posted (`crowdWaitMinutes`), so `/v1/map` only reads a number.
 */

interface CounterRow {
  id: string;
  business_id: string;
  label: string;
  group_size: number;
  service_points: number;
  created_at: number;
  revoked_at: number | null;
}

interface ReadingRow {
  count: number;
  crowd_wait_min: number;
  updated_at: number;
}

const COUNTER_COLUMNS =
  "id, business_id, label, group_size, service_points, created_at, revoked_at";

function toView(r: CounterRow): CrowdCounterView {
  return {
    id: r.id,
    businessId: r.business_id,
    label: r.label,
    groupSize: r.group_size,
    servicePoints: r.service_points,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
  };
}

export function readingOf(
  count: number | null,
  crowdWaitMin: number | null,
  updatedAt: number | null,
): CrowdInfo | null {
  if (count === null || crowdWaitMin === null || updatedAt === null) {
    return null;
  }
  return { count, crowdWaitMin, updatedAt };
}

/** A new counter token: `qpc_` + 32 random bytes, base64url (256 bits). */
export function newCounterToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `${CROWD_TOKEN_PREFIX}${b64}`;
}

/** Plausible token shape, checked before any D1 read. */
const TOKEN_RE = /^qpc_[A-Za-z0-9_-]{20,100}$/;

async function businessExists(d1: D1Database, id: string): Promise<boolean> {
  const row = await d1
    .prepare("SELECT 1 AS x FROM businesses WHERE id = ?")
    .bind(id)
    .first();
  return row !== null;
}

/** Admin (or demo seed): a new counter for a business; the token is returned once. */
export async function createCounter(
  d1: D1Database,
  businessId: string,
  body: CreateCrowdCounterBody,
  now: number,
): Promise<CreateCrowdCounterResponse> {
  if (!(await businessExists(d1, businessId))) throw notFound();
  const token = newCounterToken();
  const row: CounterRow = {
    id: newId(),
    business_id: businessId,
    label: body.label,
    group_size: body.groupSize,
    service_points: body.servicePoints,
    created_at: now,
    revoked_at: null,
  };
  await d1
    .prepare(
      `INSERT INTO crowd_counters (id, business_id, label, token_hash, group_size, service_points, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      row.id,
      row.business_id,
      row.label,
      await sha256Hex(token),
      row.group_size,
      row.service_points,
      row.created_at,
    )
    .run();
  return { counter: toView(row), token };
}

/** Admin: the business's counters (newest first) and its latest reading. */
export async function listCounters(
  d1: D1Database,
  businessId: string,
): Promise<CrowdCountersResponse> {
  const [biz, list, reading] = await d1.batch([
    d1.prepare("SELECT 1 AS x FROM businesses WHERE id = ?").bind(businessId),
    d1
      .prepare(
        `SELECT ${COUNTER_COLUMNS} FROM crowd_counters WHERE business_id = ?
         ORDER BY created_at DESC, id`,
      )
      .bind(businessId),
    d1
      .prepare(
        "SELECT count, crowd_wait_min, updated_at FROM crowd_readings WHERE business_id = ?",
      )
      .bind(businessId),
  ]);
  if ((biz.results ?? []).length === 0) throw notFound();
  const r = (reading.results?.[0] ?? null) as ReadingRow | null;
  return {
    items: ((list.results ?? []) as CounterRow[]).map(toView),
    reading: r ? readingOf(r.count, r.crowd_wait_min, r.updated_at) : null,
  };
}

/**
 * Admin: revoke a counter (its token stops working at once). Its reading,
 * if it was the last to post, goes too, so the map stops showing it.
 * Revoking twice keeps the first time.
 */
export async function revokeCounter(
  d1: D1Database,
  businessId: string,
  counterId: string,
  now: number,
): Promise<{ counter: CrowdCounterView }> {
  const [, , row] = await d1.batch([
    d1
      .prepare(
        "UPDATE crowd_counters SET revoked_at = ? WHERE id = ? AND business_id = ? AND revoked_at IS NULL",
      )
      .bind(now, counterId, businessId),
    d1
      .prepare(
        "DELETE FROM crowd_readings WHERE business_id = ? AND counter_id = ?",
      )
      .bind(businessId, counterId),
    d1
      .prepare(
        `SELECT ${COUNTER_COLUMNS} FROM crowd_counters WHERE id = ? AND business_id = ?`,
      )
      .bind(counterId, businessId),
  ]);
  const r = (row.results?.[0] ?? null) as CounterRow | null;
  if (!r) throw notFound();
  return { counter: toView(r) };
}

/** Revokes every live counter of a business (demo seed re-runs). */
export async function revokeAllCounters(
  d1: D1Database,
  businessId: string,
  now: number,
): Promise<void> {
  await d1.batch([
    d1
      .prepare(
        "UPDATE crowd_counters SET revoked_at = ? WHERE business_id = ? AND revoked_at IS NULL",
      )
      .bind(now, businessId),
    d1
      .prepare("DELETE FROM crowd_readings WHERE business_id = ?")
      .bind(businessId),
  ]);
}

/** One active queue of the counter's business, from its D1 snapshot and settings. */
export interface CounterQueue extends QueueWaitRow {
  /** `serviceMinutesHint` of the queue's settings (null: the default). */
  hintMin: number | null;
}

export interface LiveCounter {
  id: string;
  businessId: string;
  groupSize: number;
  servicePoints: number;
  /** The business's active queues (none: no queue yet). */
  queues: CounterQueue[];
}

interface CounterJoinRow {
  id: string;
  business_id: string;
  group_size: number;
  service_points: number;
  queue_id: string | null;
  is_open: number | null;
  is_paused: number | null;
  waiting: number | null;
  eta_low_ms: number | null;
  eta_high_ms: number | null;
  updated_at: number | null;
  in_service: number | null;
  hint: number | null;
}

/**
 * The live (not revoked) counter a token belongs to, or null, with its
 * business's active queues (snapshot + `serviceMinutesHint`), in one D1
 * statement: one row per queue.
 */
export async function counterByToken(
  d1: D1Database,
  token: string,
): Promise<LiveCounter | null> {
  if (!TOKEN_RE.test(token)) return null;
  const { results } = await d1
    .prepare(
      `SELECT c.id, c.business_id, c.group_size, c.service_points,
              q.id AS queue_id, s.is_open, s.is_paused, s.waiting,
              s.eta_low_ms, s.eta_high_ms, s.updated_at, s.in_service,
              json_extract(q.settings_json, '$.serviceMinutesHint') AS hint
       FROM crowd_counters c
       LEFT JOIN queues q ON q.business_id = c.business_id AND q.status = 'active'
       LEFT JOIN queue_snapshots s ON s.queue_id = q.id
       WHERE c.token_hash = ? AND c.revoked_at IS NULL`,
    )
    .bind(await sha256Hex(token))
    .all<CounterJoinRow>();
  const first = results[0];
  if (!first) return null;
  return {
    id: first.id,
    businessId: first.business_id,
    groupSize: first.group_size,
    servicePoints: first.service_points,
    queues: results
      .filter((r) => r.queue_id !== null)
      .map((r) => ({
        isOpen: r.is_open === 1,
        isPaused: r.is_paused === 1,
        waiting: r.waiting ?? 0,
        waitLowMs: r.eta_low_ms,
        waitHighMs: r.eta_high_ms,
        updatedAt: r.updated_at,
        inService: r.in_service ?? 0,
        hintMin: typeof r.hint === "number" ? r.hint : null,
      })),
  };
}

/**
 * The per-person minutes of the crowd chain: the queue's current learned
 * per-person time (§9.6), read from what D1 already holds, with no QueueDO
 * call.
 * - An open queue's snapshot carries the DO's wait range for a new joiner,
 *   which is (waiting + 1) per-person times: midpoint ÷ (waiting + 1) is
 *   the DO's blended rate (EWMA + 4-week average or `serviceMinutesHint`).
 *   While someone is at a counter the DO already took up to 75% of one
 *   per-person time off, so this is a lower bound then (the same rule as
 *   `live-text`'s per-person time).
 * - Several open queues: their average.
 * - No open queue with a range: the average `serviceMinutesHint` of the
 *   active queues (the DO's own cold-start prior); no queue at all: the
 *   default hint (5 min).
 */
export function perPersonMinutes(queues: readonly CounterQueue[]): number {
  const rates: number[] = [];
  for (const q of queues) {
    if (!q.isOpen || q.waitLowMs === null || q.waitHighMs === null) continue;
    const mid = (Math.max(0, q.waitLowMs) + Math.max(0, q.waitHighMs)) / 2;
    rates.push(mid / (Math.max(0, q.waiting) + 1) / 60_000);
  }
  if (rates.length === 0) {
    for (const q of queues) {
      rates.push(q.hintMin ?? QUEUE_SETTINGS_DEFAULTS.serviceMinutesHint);
    }
  }
  if (rates.length === 0) return QUEUE_SETTINGS_DEFAULTS.serviceMinutesHint;
  return rates.reduce((a, b) => a + b, 0) / rates.length;
}

/** `last_sample_at` at least a sample interval old: this post is a sample. */
const SAMPLE_DUE =
  "crowd_hourly.last_sample_at <= excluded.last_sample_at - ?9";

/**
 * Crowd history (migration 0017): the post's IST hour in `crowd_hourly`.
 * The first post of an hour, and then one post a minute at most
 * (`CROWD_SAMPLE_MS`), adds a sample: the count, the crowd wait, and while
 * a queue is open the people waiting in QPeer (the queues' snapshots, read
 * with the counter). A post above the hour's peak count or peak wait only
 * raises the peak. Any other post writes nothing (a counter posts every
 * ~2 s, so about 60 row writes an hour instead of ~1,800).
 */
export function crowdHourlyUpsert(
  d1: D1Database,
  counter: LiveCounter,
  count: number,
  crowdWaitMin: number,
  now: number,
): D1PreparedStatement {
  const open = counter.queues.filter((q) => q.isOpen);
  const waiting = open.reduce((s, q) => s + Math.max(0, q.waiting), 0);
  const anyOpen = open.length > 0;
  const add = (col: string) =>
    `${col} = ${col} + CASE WHEN ${SAMPLE_DUE} THEN excluded.${col} ELSE 0 END`;
  return d1
    .prepare(
      `INSERT INTO crowd_hourly (business_id, hour_start, samples, sum_count, peak_count,
         sum_wait_min, peak_wait_min, open_samples, open_sum_count, open_sum_waiting, last_sample_at)
       VALUES (?1, ?2, 1, ?3, ?3, ?4, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT (business_id, hour_start) DO UPDATE SET
         ${add("samples")},
         ${add("sum_count")},
         peak_count = MAX(crowd_hourly.peak_count, excluded.peak_count),
         ${add("sum_wait_min")},
         peak_wait_min = MAX(crowd_hourly.peak_wait_min, excluded.peak_wait_min),
         ${add("open_samples")},
         ${add("open_sum_count")},
         ${add("open_sum_waiting")},
         last_sample_at = CASE WHEN ${SAMPLE_DUE}
           THEN excluded.last_sample_at ELSE crowd_hourly.last_sample_at END
       WHERE ${SAMPLE_DUE}
          OR excluded.peak_count > crowd_hourly.peak_count
          OR excluded.peak_wait_min > crowd_hourly.peak_wait_min`,
    )
    .bind(
      counter.businessId,
      istHourStart(now),
      count,
      crowdWaitMin,
      anyOpen ? 1 : 0,
      anyOpen ? count : 0,
      anyOpen ? waiting : 0,
      now,
      CROWD_SAMPLE_MS,
    );
}

/**
 * Stores a count as the business's reading with its crowd wait: one
 * statement that writes only when the count, the crowd wait or the counter
 * changed, or when the stored row is at least 2 min old (heartbeat), and
 * the hour's crowd history (`crowdHourlyUpsert`), in one batch.
 * `stored` says whether the reading was written. The answer also carries the shown wait
 * and level the app shows for the place right now (its queues' snapshots
 * as the map reads them), so the counter's screen agrees with the phone.
 */
export async function postReading(
  d1: D1Database,
  counter: LiveCounter,
  count: number,
  now: number,
): Promise<CrowdPostResponse> {
  const crowdWaitMin = crowdWaitMinutes({
    count,
    groupSize: counter.groupSize,
    perPersonMin: perPersonMinutes(counter.queues),
    servicePoints: counter.servicePoints,
  });
  const [r] = await d1.batch([
    d1
      .prepare(
        `INSERT INTO crowd_readings (business_id, count, crowd_wait_min, counter_id, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (business_id) DO UPDATE SET
           count = excluded.count,
           crowd_wait_min = excluded.crowd_wait_min,
           counter_id = excluded.counter_id,
           updated_at = excluded.updated_at
         WHERE crowd_readings.count != excluded.count
            OR crowd_readings.crowd_wait_min != excluded.crowd_wait_min
            OR crowd_readings.counter_id != excluded.counter_id
            OR crowd_readings.updated_at <= excluded.updated_at - ?6`,
      )
      .bind(
        counter.businessId,
        count,
        crowdWaitMin,
        counter.id,
        now,
        CROWD_HEARTBEAT_MS,
      ),
    crowdHourlyUpsert(d1, counter, count, crowdWaitMin, now),
  ]);
  const shown = businessShownWait(
    {
      queues: counter.queues,
      summary: summarizeQueues(counter.queues),
      crowd: { count, crowdWaitMin, updatedAt: now },
    },
    now,
  );
  return {
    count,
    crowdWaitMin,
    ...shown,
    stored: (r?.meta.changes ?? 0) > 0,
  };
}

/** The business's crowd for its page: null without a reading or when stale. */
export async function businessCrowd(
  db: Db,
  businessId: string,
  now: number,
): Promise<CrowdInfo | null> {
  const r = await db
    .select()
    .from(crowdReadings)
    .where(eq(crowdReadings.businessId, businessId))
    .get();
  return r
    ? freshCrowd(readingOf(r.count, r.crowdWaitMin, r.updatedAt.getTime()), now)
    : null;
}
