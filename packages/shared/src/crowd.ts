import { z } from "zod";

/*
 * Crowd counter (demo, 2026-12-09): a camera counter at a business counts
 * the people in its room (frames stay in the counter's memory; only the
 * count is sent) and posts the count with its own token. The server turns
 * the count into a level with that counter's two thresholds and shows it on
 * the map and the business page while it is fresh.
 */

export const CrowdLevel = z.enum(["quiet", "busy", "packed"]);
export type CrowdLevel = z.infer<typeof CrowdLevel>;

/** A reading older than this means the counter is offline: no crowd shown. */
export const CROWD_STALE_MS = 5 * 60_000;
/** An unchanged reading is written again at most this often (heartbeat). */
export const CROWD_HEARTBEAT_MS = 2 * 60_000;
/** Most people a counter may report (anything above is a broken counter). */
export const CROWD_MAX_COUNT = 10_000;

/**
 * The level of `count` for a counter: up to `quietMax` is Quiet, up to
 * `busyMax` is Busy, anything above is Packed.
 */
export function crowdLevel(
  count: number,
  quietMax: number,
  busyMax: number,
): CrowdLevel {
  if (count <= quietMax) return "quiet";
  if (count <= busyMax) return "busy";
  return "packed";
}

/** The crowd of a business on the map and its page; null when unknown or stale. */
export const CrowdInfo = z.object({
  level: CrowdLevel,
  count: z.number().int().min(0),
  /** When the counter last confirmed this reading (epoch ms). */
  updatedAt: z.number().int(),
});
export type CrowdInfo = z.infer<typeof CrowdInfo>;

/** A stored reading as the server shows it: null once older than 5 min. */
export function freshCrowd(
  reading: CrowdInfo | null | undefined,
  now: number,
): CrowdInfo | null {
  if (!reading) return null;
  return now - reading.updatedAt > CROWD_STALE_MS ? null : reading;
}

// ---------- POST /v1/crowd (the counter) ----------

/** POST /v1/crowd body (`Authorization: Bearer <counter token>`). */
export const CrowdPostBody = z
  .object({ count: z.number().int().min(0).max(CROWD_MAX_COUNT) })
  .strict();
export type CrowdPostBody = z.infer<typeof CrowdPostBody>;

export const CrowdPostResponse = z.object({
  level: CrowdLevel,
  count: z.number().int(),
  /** False when the reading was unchanged and its heartbeat not due (no write). */
  stored: z.boolean(),
  /** The counter's thresholds, so it can show the level of later counts at once. */
  quietMax: z.number().int(),
  busyMax: z.number().int(),
});
export type CrowdPostResponse = z.infer<typeof CrowdPostResponse>;

// ---------- Admin: crowd counters of a business ----------

export const CROWD_LABEL_MAX = 60;
/** Counter tokens start with this, so a leaked one is easy to recognise. */
export const CROWD_TOKEN_PREFIX = "qpc_";

/** POST /admin/api/businesses/:id/crowd-counters. */
export const CreateCrowdCounterBody = z
  .object({
    label: z.string().trim().min(1).max(CROWD_LABEL_MAX),
    quietMax: z.number().int().min(0).max(CROWD_MAX_COUNT),
    busyMax: z.number().int().min(0).max(CROWD_MAX_COUNT),
  })
  .strict()
  .refine((b) => b.busyMax > b.quietMax, {
    message: "busyMax must be greater than quietMax",
    path: ["busyMax"],
  });
export type CreateCrowdCounterBody = z.infer<typeof CreateCrowdCounterBody>;

export const CrowdCounterView = z.object({
  id: z.string(),
  businessId: z.string(),
  label: z.string(),
  quietMax: z.number().int(),
  busyMax: z.number().int(),
  createdAt: z.number().int(),
  revokedAt: z.number().int().nullable(),
});
export type CrowdCounterView = z.infer<typeof CrowdCounterView>;

/** The token is in this answer only: the server keeps its hash. */
export const CreateCrowdCounterResponse = z.object({
  counter: CrowdCounterView,
  token: z.string(),
});
export type CreateCrowdCounterResponse = z.infer<
  typeof CreateCrowdCounterResponse
>;

/** GET /admin/api/businesses/:id/crowd-counters: newest first, and the reading. */
export const CrowdCountersResponse = z.object({
  items: z.array(CrowdCounterView),
  /** The business's latest reading, even when stale (the admin sees its age). */
  reading: CrowdInfo.nullable(),
});
export type CrowdCountersResponse = z.infer<typeof CrowdCountersResponse>;

// ---------- Words (app) ----------

const WORD: Record<CrowdLevel, string> = {
  quiet: "Quiet",
  busy: "Busy",
  packed: "Packed",
};

/** "Quiet", "Busy", "Packed". */
export function crowdWord(level: CrowdLevel): string {
  return WORD[level];
}

/** The chip on map rows: "Busy · ~12 here". */
export function crowdChipText(c: Pick<CrowdInfo, "level" | "count">): string {
  return `${WORD[c.level]} · ~${c.count} here`;
}

/** "just now", "1 min ago", "4 min ago" (readings are at most 5 min old). */
export function crowdAge(updatedAt: number, now: number): string {
  const min = Math.floor(Math.max(0, now - updatedAt) / 60_000);
  return min < 1 ? "just now" : `${min} min ago`;
}

/** The business page line: "Packed · ~24 here · updated 1 min ago". */
export function crowdLine(c: CrowdInfo, now: number): string {
  return `${crowdChipText(c)} · updated ${crowdAge(c.updatedAt, now)}`;
}

/** For screen readers: "Packed, about 24 people here, updated 1 min ago". */
export function crowdSpoken(c: CrowdInfo, now?: number): string {
  const people = c.count === 1 ? "person" : "people";
  const base = `${WORD[c.level]}, about ${c.count} ${people} here`;
  return now === undefined
    ? base
    : `${base}, updated ${crowdAge(c.updatedAt, now)}`;
}
