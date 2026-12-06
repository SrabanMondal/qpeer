import { z } from "zod";

/*
 * Verified ratings (HLD §6.7, RAT-01…05; decided 2026-10-18, ask flow and
 * stars-only 2026-12-06). Only the owner of a SERVED ticket rates, once per
 * ticket: two ratings of 1–5 stars, experience and service quality. The
 * ticket's lane is stored with the rating. Shown only once a lane has at
 * least 5 ratings (RT2), split by lane (RT1). The business can't delete a
 * rating. Instead of replying to ratings it keeps one public note (owner
 * decision 2026-12-06), shown under the ratings on its page.
 */

/** A lane's averages stay hidden until it has this many ratings (RT2). */
export const RATING_MIN_COUNT = 5;
/** Ratings older than this stop counting (honest and current; Step 6 call). */
export const RATING_WINDOW_DAYS = 90;
/** A served ticket can be rated for this long (the "Rate your visit" card). */
export const RATE_WITHIN_MS = 3 * 24 * 3_600_000;
/** Longest public note a business can write (one note per business). */
export const BUSINESS_NOTE_MAX = 280;
/** Wrong claim codes allowed per person per queue in `CLAIM_WINDOW_MS`. */
export const CLAIM_MAX_FAILS = 5;
export const CLAIM_WINDOW_MS = 10 * 60_000;

export const RatingLane = z.enum(["regular", "priority"]);
export type RatingLane = z.infer<typeof RatingLane>;

/** The lane a ticket is rated in: Priority Pass and upgraded tickets are `priority`. */
export function ratingLaneOf(cls: string | undefined | null): RatingLane {
  return cls === "priority" ? "priority" : "regular";
}

const Stars = z.number().int().min(1).max(5);

/**
 * POST /v1/tokens/:id/rating. 1–5 stars each (a rating needs at least one
 * star; 0 is rejected). Owner of a SERVED ticket, within 3 days of being
 * served, once.
 */
export const RatingBody = z
  .object({ experience: Stars, service: Stars })
  .strict();
export type RatingBody = z.infer<typeof RatingBody>;

/**
 * PUT /v1/businesses/:id/note (owner only, decided 2026-12-06): the
 * business's one public note, up to 280 characters after trimming. Empty
 * text clears it.
 */
export const BusinessNoteBody = z
  .object({ text: z.string().trim().max(BUSINESS_NOTE_MAX) })
  .strict();
export type BusinessNoteBody = z.infer<typeof BusinessNoteBody>;

/** The note as everyone sees it: "Note from <business> · 3 Dec". */
export const BusinessNote = z.object({
  text: z.string(),
  updatedAt: z.number().int(),
});
export type BusinessNote = z.infer<typeof BusinessNote>;

/** PUT /v1/businesses/:id/note answer: the note now (null once cleared). */
export const BusinessNoteResponse = z.object({
  note: BusinessNote.nullable(),
});
export type BusinessNoteResponse = z.infer<typeof BusinessNoteResponse>;

/** One lane's numbers; the averages are null until it has 5 ratings. */
export const LaneRating = z.object({
  count: z.number().int(),
  experienceAvg: z.number().nullable(),
  serviceAvg: z.number().nullable(),
});
export type LaneRating = z.infer<typeof LaneRating>;

/** One rating as the business and the public see it (no rater). */
export const RatingItem = z.object({
  id: z.string(),
  lane: RatingLane,
  experience: z.number().int(),
  service: z.number().int(),
  createdAt: z.number().int(),
});
export type RatingItem = z.infer<typeof RatingItem>;

/**
 * Ratings on `GET /v1/businesses/:id` (public): a lane is null until it has
 * 5 ratings in the window.
 */
export const BusinessRatings = z.object({
  windowDays: z.number().int(),
  regular: LaneRating.nullable(),
  priority: LaneRating.nullable(),
});
export type BusinessRatings = z.infer<typeof BusinessRatings>;

/**
 * GET /v1/businesses/:id/ratings (members): every lane's count (averages
 * still need 5) and the newest ratings. The business note is on
 * `BusinessView.note`; only the owner edits it.
 */
export const OwnerRatingsResponse = z.object({
  windowDays: z.number().int(),
  regular: LaneRating,
  priority: LaneRating,
  recent: z.array(RatingItem),
});
export type OwnerRatingsResponse = z.infer<typeof OwnerRatingsResponse>;

/** The one number on map items and rows: regular customers' experience. */
export const MapRating = z.object({
  experienceAvg: z.number(),
  count: z.number().int(),
});
export type MapRating = z.infer<typeof MapRating>;

/**
 * The rating side of the owner's SERVED ticket (`GET /v1/tokens/:id`):
 * `given` once rated; `rateUntil` while it can still be rated (else null).
 */
export const TokenRating = z.object({
  given: z
    .object({ experience: z.number().int(), service: z.number().int() })
    .nullable(),
  rateUntil: z.number().int().nullable(),
});
export type TokenRating = z.infer<typeof TokenRating>;

/** POST /v1/tokens/:id/rating answer. */
export const RatingResponse = z.object({
  rating: TokenRating,
});
export type RatingResponse = z.infer<typeof RatingResponse>;

/**
 * POST /v1/queues/:id/claim (EXT-01, decided 2026-12-06): put a ticket staff
 * added ("Add a person") on this phone with the slip's check code alone (the
 * person scanned the queue's QR, so the queue is known; codes are unique
 * among a queue's active tickets). Signed-in (non-guest) users only. The
 * code stays the ticket's check code at the counter; it can't claim the
 * ticket a second time.
 */
export const ClaimBody = z
  .object({
    checkCode: z.string().trim().min(4).max(8),
    /**
     * Sent by builds before the code-only screen (2026-12-06). Accepted and
     * ignored for one release; remove after.
     */
    number: z.string().max(16).optional(),
  })
  .strict();
export type ClaimBody = z.infer<typeof ClaimBody>;
export type ClaimInput = z.input<typeof ClaimBody>;

/** A lane's numbers from its count and star sums (averages null under 5). */
export function laneRating(
  count: number,
  experienceSum: number,
  serviceSum: number,
): LaneRating {
  const shown = count >= RATING_MIN_COUNT;
  return {
    count,
    experienceAvg: shown ? round1(experienceSum / count) : null,
    serviceAvg: shown ? round1(serviceSum / count) : null,
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** "4.2" (always one decimal; "4.0", never "4"). */
export function formatStars(avg: number): string {
  return (Math.round(avg * 10) / 10).toFixed(1);
}

/** Screen-reader words for a star count: "3 of 5 stars". */
export function starsLabel(n: number): string {
  return `${n} of 5 star${n === 1 ? "" : "s"}`;
}

/** "from 38 visits" / "from 1 visit". */
export function visitsText(count: number): string {
  return `from ${count} visit${count === 1 ? "" : "s"}`;
}

export interface RatingLine {
  lane: RatingLane;
  /** "Regular customers", "Priority customers" or "Customers". */
  label: string;
  experience: string;
  service: string;
  count: number;
}

/**
 * The business page's rating lines (RT1): split by lane when the business
 * has a Priority Pass; a lane shows only with 5 ratings; with no pass (and
 * no priority ratings to show) a single "Customers" line.
 */
export function ratingLines(
  r: Pick<BusinessRatings, "regular" | "priority"> | null | undefined,
  hasPriorityPass: boolean,
): RatingLine[] {
  if (!r) return [];
  const lines: RatingLine[] = [];
  const add = (lane: RatingLane, l: LaneRating | null, label: string) => {
    if (!l || l.experienceAvg === null || l.serviceAvg === null) return;
    lines.push({
      lane,
      label,
      experience: formatStars(l.experienceAvg),
      service: formatStars(l.serviceAvg),
      count: l.count,
    });
  };
  const priorityShown = r.priority?.experienceAvg != null;
  const split = hasPriorityPass || priorityShown;
  add("regular", r.regular, split ? "Regular customers" : "Customers");
  add("priority", r.priority, "Priority customers");
  return lines;
}

/** Until when a ticket served at `servedAt` can be rated. */
export function rateUntilOf(servedAt: number): number {
  return servedAt + RATE_WITHIN_MS;
}
