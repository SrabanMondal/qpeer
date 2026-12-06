import {
  type BusinessNote,
  type BusinessNoteResponse,
  type BusinessRatings,
  type LaneRating,
  laneRating,
  type OwnerRatingsResponse,
  RATING_WINDOW_DAYS,
  type RatingBody,
  type RatingItem,
  type RatingLane,
  type RatingResponse,
  rateUntilOf,
  ratingLaneOf,
  type TokenRating,
} from "@qpeer/shared";
import { type AnyColumn, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import {
  businessNotes,
  type Rating,
  ratingSummary,
  ratings,
  tokens,
  type User,
} from "../../db/schema";
import type { Bindings } from "../../env";
import { AppError, notFound } from "../../lib/errors";
import { toMs } from "../../lib/time";
import { queueStub } from "../queue/do-client";

/**
 * Verified ratings (Step 6, HLD §6.7, RAT-01…05). Only the owner of a SERVED
 * ticket rates, once (unique token id), within 3 days of being served; the
 * ticket's lane is stored. Public numbers come from `rating_summary` (one
 * row per business and lane: +1 per rating, rebuilt daily over the last 90
 * days) so the map never aggregates `ratings`. A lane's averages show from
 * 5 ratings. The business can't delete a rating; instead of replying to
 * ratings it keeps one public note (owner only, decided 2026-12-06).
 */

export const WINDOW_MS = RATING_WINDOW_DAYS * 24 * 3_600_000;
/** Ratings the business sees in Insights (newest first). */
const RECENT_LIMIT = 20;

export interface RatingsCtx {
  db: Db;
  env: Pick<Bindings, "QUEUE">;
  now: number;
}

/** The rating side of a SERVED ticket for its owner (TokenView.rating). */
export async function tokenRating(
  db: Db,
  tokenId: string,
  servedAt: number | null,
  now: number,
): Promise<TokenRating> {
  const r = await db
    .select({ experience: ratings.experience, service: ratings.service })
    .from(ratings)
    .where(eq(ratings.tokenId, tokenId))
    .get();
  if (r) return { given: r, rateUntil: null };
  const until = servedAt === null ? null : rateUntilOf(servedAt);
  return {
    given: null,
    rateUntil: until !== null && now < until ? until : null,
  };
}

/**
 * POST /v1/tokens/:id/rating. 404 unless the caller owns the ticket;
 * 409 `invalid_state` unless it is SERVED and within 3 days of serving;
 * 409 `already_rated` the second time.
 */
export async function rateToken(
  { db, env, now }: RatingsCtx,
  user: User,
  tokenId: string,
  body: RatingBody,
): Promise<RatingResponse> {
  const row = await db
    .select()
    .from(tokens)
    .where(eq(tokens.id, tokenId))
    .get();
  if (!row || row.userId !== user.id) throw notFound();

  let state = row.state;
  let cls: string = row.class;
  let servedAt = row.servedAt ? toMs(row.servedAt) : null;
  if (state !== "SERVED") {
    // D1 follows the QueueDO through its outbox: a rating right after the
    // call can get here first. The DO has the truth.
    const live = await queueStub(env, row.queueId).getToken(tokenId);
    if (live.ok && live.value.userId === user.id) {
      state = live.value.token.state;
      cls = live.value.token.cls ?? cls;
      servedAt = live.value.token.endedAt;
    }
  }
  if (state !== "SERVED") {
    throw new AppError(
      409,
      "invalid_state",
      "Only a ticket that has been served can be rated",
    );
  }
  const already = await db
    .select({ id: ratings.id })
    .from(ratings)
    .where(eq(ratings.tokenId, tokenId))
    .get();
  if (already) throw alreadyRated();
  if (servedAt === null || now > rateUntilOf(servedAt)) {
    throw new AppError(
      409,
      "invalid_state",
      "Ratings close 3 days after the visit",
    );
  }

  const lane = ratingLaneOf(cls);
  try {
    // One transaction: the rating and its summary row move together.
    await db.batch([
      db.insert(ratings).values({
        id: crypto.randomUUID(),
        tokenId,
        queueId: row.queueId,
        businessId: row.businessId,
        userId: user.id,
        lane,
        experience: body.experience,
        service: body.service,
        createdAt: new Date(now),
      }),
      db
        .insert(ratingSummary)
        .values({
          businessId: row.businessId,
          lane,
          count: 1,
          experienceSum: body.experience,
          serviceSum: body.service,
          updatedAt: new Date(now),
        })
        .onConflictDoUpdate({
          target: [ratingSummary.businessId, ratingSummary.lane],
          set: {
            count: sqlAdd(ratingSummary.count, 1),
            experienceSum: sqlAdd(ratingSummary.experienceSum, body.experience),
            serviceSum: sqlAdd(ratingSummary.serviceSum, body.service),
            updatedAt: new Date(now),
          },
        }),
    ]);
  } catch (e) {
    // Two taps racing: the unique token id lets one through.
    if (String(e).includes("UNIQUE")) throw alreadyRated();
    throw e;
  }
  return {
    rating: {
      given: { experience: body.experience, service: body.service },
      rateUntil: null,
    },
  };
}

const alreadyRated = () =>
  new AppError(409, "already_rated", "This visit has already been rated");

function sqlAdd(col: AnyColumn, n: number) {
  return sql`${col} + ${n}`;
}

/** Count and star sums per lane from the summary table. */
async function lanes(
  db: Db,
  businessId: string,
): Promise<Record<RatingLane, LaneRating>> {
  const rows = await db
    .select()
    .from(ratingSummary)
    .where(eq(ratingSummary.businessId, businessId))
    .all();
  const out: Record<RatingLane, LaneRating> = {
    regular: laneRating(0, 0, 0),
    priority: laneRating(0, 0, 0),
  };
  for (const r of rows) {
    out[r.lane] = laneRating(r.count, r.experienceSum, r.serviceSum);
  }
  return out;
}

function itemOf(r: Rating): RatingItem {
  return {
    id: r.id,
    lane: r.lane,
    experience: r.experience,
    service: r.service,
    createdAt: toMs(r.createdAt),
  };
}

/** Public ratings for the business page: lanes under 5 ratings are null (RT2). */
export async function publicRatings(
  db: Db,
  businessId: string,
): Promise<BusinessRatings> {
  const l = await lanes(db, businessId);
  const shown = (x: LaneRating) => (x.experienceAvg === null ? null : x);
  return {
    windowDays: RATING_WINDOW_DAYS,
    regular: shown(l.regular),
    priority: shown(l.priority),
  };
}

/**
 * GET /v1/businesses/:id/ratings (owner and staff): counts per lane (the
 * averages still need 5) and the newest ratings.
 */
export async function ownerRatings(
  db: Db,
  businessId: string,
): Promise<OwnerRatingsResponse> {
  const [l, recent] = await Promise.all([
    lanes(db, businessId),
    db
      .select()
      .from(ratings)
      .where(eq(ratings.businessId, businessId))
      .orderBy(desc(ratings.createdAt))
      .limit(RECENT_LIMIT)
      .all(),
  ]);
  return {
    windowDays: RATING_WINDOW_DAYS,
    regular: l.regular,
    priority: l.priority,
    recent: recent.map(itemOf),
  };
}

// ---------- the business note (owner decision 2026-12-06) ----------

/** The business's public note, or null (`BusinessView.note`). */
export async function businessNote(
  db: Db,
  businessId: string,
): Promise<BusinessNote | null> {
  const n = await db
    .select({ text: businessNotes.text, updatedAt: businessNotes.updatedAt })
    .from(businessNotes)
    .where(eq(businessNotes.businessId, businessId))
    .get();
  return n ? { text: n.text, updatedAt: toMs(n.updatedAt) } : null;
}

/**
 * PUT /v1/businesses/:id/note (owner; the route checks the role): writes
 * or replaces the one public note; empty text deletes it.
 */
export async function setBusinessNote(
  db: Db,
  businessId: string,
  user: User,
  text: string,
  now: number,
): Promise<BusinessNoteResponse> {
  if (text === "") {
    await db
      .delete(businessNotes)
      .where(eq(businessNotes.businessId, businessId));
    return { note: null };
  }
  const at = new Date(now);
  await db
    .insert(businessNotes)
    .values({ businessId, text, updatedAt: at, updatedBy: user.id })
    .onConflictDoUpdate({
      target: businessNotes.businessId,
      set: { text, updatedAt: at, updatedBy: user.id },
    });
  return { note: { text, updatedAt: now } };
}

/** Rated flags for a user's tickets (the Tickets list). */
export async function ratedTokenIds(
  db: Db,
  tokenIds: string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < tokenIds.length; i += 90) {
    const rows = await db
      .select({ tokenId: ratings.tokenId })
      .from(ratings)
      .where(inArray(ratings.tokenId, tokenIds.slice(i, i + 90)))
      .all();
    for (const r of rows) out.add(r.tokenId);
  }
  return out;
}

/**
 * Daily (cron): rebuild `rating_summary` from the ratings of the last 90
 * days, so old ratings drop out. One batch (one transaction); about two
 * writes per business and lane with ratings.
 */
export async function rebuildRatingSummary(
  d1: D1Database,
  now: number,
): Promise<{ rows: number }> {
  const [, inserted] = await d1.batch([
    d1.prepare("DELETE FROM rating_summary"),
    d1
      .prepare(
        `INSERT INTO rating_summary (business_id, lane, count, experience_sum, service_sum, updated_at)
         SELECT business_id, lane, COUNT(*), SUM(experience), SUM(service), ?
         FROM ratings WHERE created_at >= ?
         GROUP BY business_id, lane`,
      )
      .bind(now, now - WINDOW_MS),
  ]);
  return { rows: inserted?.meta.changes ?? 0 };
}
