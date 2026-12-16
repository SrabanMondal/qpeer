import type { Context } from "hono";
import type { AppEnv } from "../env";
import { AppError } from "./errors";
import { DAY_MS, HOUR_MS, MINUTE_MS, SECOND_MS } from "./time";

/**
 * NFR-11 rate limits (pilot, 2026-12-07).
 *
 * Why D1 and not the Workers Rate Limiting binding: the binding only counts
 * over 10 s or 60 s, per Cloudflare location and only roughly, and its
 * free-plan availability is not documented; our limits run over an hour
 * or a day (business create, waitlist), so they need a stored counter
 * anyway. One fixed-window counter per key, one `INSERT … ON CONFLICT …
 * RETURNING` statement per check (one D1 row write). The join check runs
 * in parallel with the join's own reads, so it adds no round trip.
 */
export interface Limit {
  max: number;
  windowMs: number;
}

export const RATE_LIMITS = {
  /** Join, claim and "I'm here" per user per queue (rejoin: per ticket). */
  joinUser: { max: 10, windowMs: MINUTE_MS },
  /** Join, claim and "I'm here" per IP address. */
  joinIp: { max: 30, windowMs: MINUTE_MS },
  /** New businesses per user. */
  businessCreate: { max: 3, windowMs: DAY_MS },
  /** New queues per business. */
  queueCreate: { max: 10, windowMs: DAY_MS },
  /** Push device registrations per user. */
  deviceRegister: { max: 20, windowMs: HOUR_MS },
  /** Waitlist sign-ups per IP address. */
  waitlistIp: { max: 5, windowMs: HOUR_MS },
  /** Failed /admin/api sign-ins per IP address (admin-auth.ts). */
  adminAuthIp: { max: 30, windowMs: 10 * MINUTE_MS },
  /** Crowd readings (`POST /v1/crowd`) per counter. */
  crowdCounter: { max: 1, windowMs: 1 * SECOND_MS },
  /**
   * Bluetooth gate events (`POST /v1/ble/events`) per receiver. All phones
   * change their id at the same moment, on a minute boundary, and each one the
   * receiver hears then costs two events in that minute: `seen` or `arrived`
   * for the new id, `left` for the old one. Phones of neighbouring queues
   * count too. 120 = 50 phones (an estimate of a full hall) + 20 spare.
   */
  bleReceiver: { max: 120, windowMs: MINUTE_MS },
  /** Bluetooth gate screen polls (`GET /v1/ble/state`) per receiver. */
  bleState: { max: 60, windowMs: MINUTE_MS },
} satisfies Record<string, Limit>;

export type RateLimits = Record<keyof typeof RATE_LIMITS, Limit>;
export type LimitName = keyof RateLimits;

export interface LimitHit {
  allowed: boolean;
  /** When the current window ends (epoch ms). */
  retryAt: number;
}

/**
 * Counts one hit on `key` in the fixed window that contains `now`. A row
 * from an older window restarts at 1. Refused hits count too.
 */
export async function hit(
  d1: D1Database,
  key: string,
  limit: Limit,
  now: number,
): Promise<LimitHit> {
  const windowStart = Math.floor(now / limit.windowMs) * limit.windowMs;
  const expiresAt = windowStart + limit.windowMs;
  const row = await d1
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count, expires_at)
       VALUES (?1, ?2, 1, ?3)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start = excluded.window_start
                      THEN rate_limits.count + 1 ELSE 1 END,
         window_start = excluded.window_start,
         expires_at = excluded.expires_at
       RETURNING count`,
    )
    .bind(key, windowStart, expiresAt)
    .first<{ count: number }>();
  return { allowed: (row?.count ?? 1) <= limit.max, retryAt: expiresAt };
}

/**
 * Reads the count of `key` in the window that contains `now` without
 * counting a hit (no write). Over the limit → `allowed: false`.
 */
export async function peek(
  d1: D1Database,
  key: string,
  limit: Limit,
  now: number,
): Promise<LimitHit> {
  const windowStart = Math.floor(now / limit.windowMs) * limit.windowMs;
  const row = await d1
    .prepare(
      "SELECT count FROM rate_limits WHERE key = ?1 AND window_start = ?2",
    )
    .bind(key, windowStart)
    .first<{ count: number }>();
  return {
    allowed: (row?.count ?? 0) < limit.max,
    retryAt: windowStart + limit.windowMs,
  };
}

export function rateLimited(retryAt: number): AppError {
  return new AppError(
    429,
    "rate_limited",
    "Too many tries. Wait a moment and try again.",
    { retryAt },
  );
}

/** One check: a named limit and the key it counts. */
export interface LimitCheck {
  name: LimitName;
  key: string;
}

/**
 * Counts every check (in parallel) and throws 429 `rate_limited` with
 * the latest `retryAt` when any is over its limit. Test-only callers (load
 * test and demo simulator tokens) are never limited: they are meant to be
 * many users behind one machine.
 */
export async function enforce(
  c: Context<AppEnv>,
  checks: (LimitCheck | null)[],
): Promise<void> {
  const source = c.get("authSource");
  if (source === "loadtest" || source === "demo") return;
  const list = checks.filter((x): x is LimitCheck => x !== null);
  if (list.length === 0) return;
  const limits = c.get("rateLimits");
  const now = c.get("clock").now();
  const hits = await Promise.all(
    list.map((x) => hit(c.env.DB, `${x.name}:${x.key}`, limits[x.name], now)),
  );
  const refused = hits.filter((h) => !h.allowed);
  if (refused.length > 0) {
    throw rateLimited(Math.max(...refused.map((h) => h.retryAt)));
  }
}

/**
 * The caller's IP address as Cloudflare saw it. Null off Cloudflare (local
 * tools, tests without the header): then per-IP limits are skipped.
 */
export function clientIp(c: Context<AppEnv>): string | null {
  return c.req.header("CF-Connecting-IP")?.trim() || null;
}

/** The per-IP check, or null when the IP is unknown. */
export function ipCheck(
  c: Context<AppEnv>,
  name: LimitName,
): LimitCheck | null {
  const ip = clientIp(c);
  return ip ? { name, key: `ip:${ip}` } : null;
}

/** Cron: drop counters whose window ended. */
export async function pruneRateLimits(
  d1: D1Database,
  now: number,
): Promise<{ deleted: number }> {
  const r = await d1
    .prepare("DELETE FROM rate_limits WHERE expires_at <= ?")
    .bind(now)
    .run();
  return { deleted: r.meta.changes ?? 0 };
}
