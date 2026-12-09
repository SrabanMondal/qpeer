import {
  CROWD_HEARTBEAT_MS,
  CROWD_TOKEN_PREFIX,
  type CreateCrowdCounterBody,
  type CreateCrowdCounterResponse,
  type CrowdCountersResponse,
  type CrowdCounterView,
  type CrowdInfo,
  type CrowdLevel,
  type CrowdPostResponse,
  crowdLevel,
  freshCrowd,
} from "@qpeer/shared";
import { eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { crowdReadings } from "../../db/schema";
import { notFound } from "../../lib/errors";
import { sha256Hex } from "../../lib/hmac";
import { newId } from "../../lib/ids";

/*
 * Crowd counter (demo, 2026-12-09; architecture doc §12 "Crowd counter").
 * A counter is a camera box at a business that posts head counts with its
 * own bearer token. Only the token's SHA-256 is stored. One reading row per
 * business, written only when the count or level changes, or as a
 * heartbeat at most every 2 min (D1 row writes, free plan).
 */

interface CounterRow {
  id: string;
  business_id: string;
  label: string;
  quiet_max: number;
  busy_max: number;
  created_at: number;
  revoked_at: number | null;
}

interface ReadingRow {
  count: number;
  level: CrowdLevel;
  updated_at: number;
}

const COUNTER_COLUMNS =
  "id, business_id, label, quiet_max, busy_max, created_at, revoked_at";

function toView(r: CounterRow): CrowdCounterView {
  return {
    id: r.id,
    businessId: r.business_id,
    label: r.label,
    quietMax: r.quiet_max,
    busyMax: r.busy_max,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
  };
}

export function readingOf(
  count: number | null,
  level: string | null,
  updatedAt: number | null,
): CrowdInfo | null {
  if (count === null || level === null || updatedAt === null) return null;
  return { count, level: level as CrowdLevel, updatedAt };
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
    quiet_max: body.quietMax,
    busy_max: body.busyMax,
    created_at: now,
    revoked_at: null,
  };
  await d1
    .prepare(
      `INSERT INTO crowd_counters (id, business_id, label, token_hash, quiet_max, busy_max, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      row.id,
      row.business_id,
      row.label,
      await sha256Hex(token),
      row.quiet_max,
      row.busy_max,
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
        "SELECT count, level, updated_at FROM crowd_readings WHERE business_id = ?",
      )
      .bind(businessId),
  ]);
  if ((biz.results ?? []).length === 0) throw notFound();
  const r = (reading.results?.[0] ?? null) as ReadingRow | null;
  return {
    items: ((list.results ?? []) as CounterRow[]).map(toView),
    reading: r ? readingOf(r.count, r.level, r.updated_at) : null,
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

export interface LiveCounter {
  id: string;
  businessId: string;
  quietMax: number;
  busyMax: number;
}

/** The live (not revoked) counter a token belongs to, or null. */
export async function counterByToken(
  d1: D1Database,
  token: string,
): Promise<LiveCounter | null> {
  if (!TOKEN_RE.test(token)) return null;
  const r = await d1
    .prepare(
      `SELECT id, business_id, quiet_max, busy_max FROM crowd_counters
       WHERE token_hash = ? AND revoked_at IS NULL`,
    )
    .bind(await sha256Hex(token))
    .first<{
      id: string;
      business_id: string;
      quiet_max: number;
      busy_max: number;
    }>();
  return r
    ? {
        id: r.id,
        businessId: r.business_id,
        quietMax: r.quiet_max,
        busyMax: r.busy_max,
      }
    : null;
}

/**
 * Stores a count as the business's reading: one statement that writes only
 * when the count, the level or the counter changed, or when the stored row
 * is at least 2 min old (heartbeat). `stored` says whether it wrote.
 */
export async function postReading(
  d1: D1Database,
  counter: LiveCounter,
  count: number,
  now: number,
): Promise<CrowdPostResponse> {
  const level = crowdLevel(count, counter.quietMax, counter.busyMax);
  const r = await d1
    .prepare(
      `INSERT INTO crowd_readings (business_id, count, level, counter_id, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (business_id) DO UPDATE SET
         count = excluded.count,
         level = excluded.level,
         counter_id = excluded.counter_id,
         updated_at = excluded.updated_at
       WHERE crowd_readings.count != excluded.count
          OR crowd_readings.level != excluded.level
          OR crowd_readings.counter_id != excluded.counter_id
          OR crowd_readings.updated_at <= excluded.updated_at - ?6`,
    )
    .bind(counter.businessId, count, level, counter.id, now, CROWD_HEARTBEAT_MS)
    .run();
  return {
    level,
    count,
    stored: (r.meta.changes ?? 0) > 0,
    quietMax: counter.quietMax,
    busyMax: counter.busyMax,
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
    ? freshCrowd(readingOf(r.count, r.level, r.updatedAt.getTime()), now)
    : null;
}
