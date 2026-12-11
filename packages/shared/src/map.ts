import { z } from "zod";
import { BusinessCategory } from "./business";
import { CrowdInfo, shownWaitFields } from "./crowd";
import { LatLng } from "./geo";
import { MapRating } from "./ratings";

/** Largest bounding box side `GET /v1/map` accepts, in degrees (~165 km). */
export const MAP_MAX_BOX_DEG = 1.5;
export const MAP_DEFAULT_LIMIT = 200;
export const MAP_MAX_LIMIT = 300;

const Lat = z.coerce.number().finite().min(-90).max(90);
const Lng = z.coerce.number().finite().min(-180).max(180);

/**
 * GET /v1/map query (MAP-01…04). Values arrive as strings. `openNow=1` keeps
 * only businesses where someone can join now: at least one queue open and
 * not paused, whatever the hours say (B16: the same rule as the badge).
 */
export const MapQuery = z
  .object({
    minLat: Lat,
    minLng: Lng,
    maxLat: Lat,
    maxLng: Lng,
    category: BusinessCategory.optional(),
    openNow: z
      .enum(["1", "0", "true", "false"])
      .optional()
      .transform((v) => v === "1" || v === "true"),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAP_MAX_LIMIT)
      .default(MAP_DEFAULT_LIMIT),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (q.minLat > q.maxLat) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "minLat must not be greater than maxLat",
        path: ["maxLat"],
      });
    } else if (q.maxLat - q.minLat > MAP_MAX_BOX_DEG) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Box is larger than ${MAP_MAX_BOX_DEG}° of latitude`,
        path: ["maxLat"],
      });
    }
    if (q.minLng > q.maxLng) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "minLng must not be greater than maxLng",
        path: ["maxLng"],
      });
    } else if (q.maxLng - q.minLng > MAP_MAX_BOX_DEG) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Box is larger than ${MAP_MAX_BOX_DEG}° of longitude`,
        path: ["maxLng"],
      });
    }
  });

export type MapQuery = z.infer<typeof MapQuery>;
export type MapQueryInput = z.input<typeof MapQuery>;

/** One active queue of a map business, from its D1 snapshot (≤ ~30 s old). */
export const MapQueue = z.object({
  id: z.string(),
  name: z.string(),
  /** False when the queue has never been opened (no snapshot yet). */
  isOpen: z.boolean(),
  isPaused: z.boolean(),
  waiting: z.number().int(),
  /** Wait range (duration) for someone joining now; null while closed. */
  waitLowMs: z.number().int().nullable(),
  waitHighMs: z.number().int().nullable(),
  /** Snapshot time; null when there is no snapshot yet. */
  updatedAt: z.number().int().nullable(),
  /** Tokens at a counter at snapshot time (B19). */
  inService: z.number().int().optional(),
  // ----- 2026-12-01 (map redesign). Optional: older servers don't send them. -----
  /** Walk-in join radius around the pin, metres. */
  joinRadiusM: z.number().int().optional(),
  /**
   * "Reserve from home" price in paise; null when reservations are off for
   * this queue (switched off, or a fee below ₹1).
   */
  reserveFeePaise: z.number().int().nullable().optional(),
  /** Priority Pass price in paise; null when the priority lane is off. */
  priorityFeePaise: z.number().int().nullable().optional(),
});

export type MapQueue = z.infer<typeof MapQueue>;

export const MapBusiness = z.object({
  id: z.string(),
  name: z.string(),
  category: BusinessCategory,
  address: z.string(),
  location: LatLng,
  /** From the business hours, in Asia/Kolkata, at response time. */
  isOpenNow: z.boolean(),
  /**
   * 2026-12-01: when the hours next open (epoch ms, IST) while `isOpenNow`
   * is false; null while open by the hours, or with no hours on any day.
   */
  opensAt: z.number().int().nullable().optional(),
  queues: z.array(MapQueue),
  summary: z.object({
    /** People waiting, over all queues. */
    waiting: z.number().int(),
    /** Wait range of the open, not paused queue with the shortest wait; null if none. */
    waitLowMs: z.number().int().nullable(),
    waitHighMs: z.number().int().nullable(),
    /** At least one queue has an open session. */
    anyOpen: z.boolean(),
    /** In service at the queue whose wait is shown (B19). */
    inService: z.number().int().optional(),
    /** Snapshot time of that queue: waits are durations from this instant. */
    updatedAt: z.number().int().nullable().optional(),
  }),
  /**
   * Step 6: regular customers' experience average and count, once that lane
   * has 5 ratings in the window (RT2); null before. Optional: older servers.
   */
  rating: MapRating.nullable().optional(),
  /**
   * Crowd counter (demo, 2026-12-09): the room's head count and the crowd
   * wait computed when the counter posted (2026-12-10); null without a
   * counter or when its last reading is older than 5 min. Optional: older
   * servers.
   */
  crowd: CrowdInfo.nullable().optional(),
  /**
   * The crowd chain (2026-12-10), as of `serverTime`: the wait to show
   * (max of the summary's queue wait and the crowd wait), its level (null
   * without a fresh crowd) and which side it came from. The app computes
   * the same with `businessShownWait` at its own `now`. Optional: older
   * servers.
   */
  ...shownWaitFields,
});

export type MapBusiness = z.infer<typeof MapBusiness>;

/** GET /v1/map. `truncated` = more listed businesses match than `limit`; zoom in. */
export const MapResponse = z.object({
  items: z.array(MapBusiness),
  truncated: z.boolean(),
  serverTime: z.number().int(),
});

export type MapResponse = z.infer<typeof MapResponse>;

/** POST /v1/dev/seed-map (local only): demo businesses around Jammu. */
export const DevSeedMapResponse = z.object({
  businesses: z.number().int(),
  queues: z.number().int(),
  /** Businesses inserted by this call (0 when they already existed). */
  created: z.number().int(),
});

export type DevSeedMapResponse = z.infer<typeof DevSeedMapResponse>;

/** POST /v1/dev/unseed-map (local only). */
export const DevUnseedMapResponse = z.object({
  businesses: z.number().int(),
});

export type DevUnseedMapResponse = z.infer<typeof DevUnseedMapResponse>;
