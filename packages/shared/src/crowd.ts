import { z } from "zod";

/*
 * Crowd counter (demo, 2026-12-09; one chain since 2026-12-10): a camera
 * counter at a business counts the people in its room (frames stay in the
 * counter's memory; only the count is sent) and posts the count with its
 * own token. The server turns the count into a wait, at write time:
 *
 *   people ahead ≈ ceil(count ÷ groupSize)
 *   crowd wait   ≈ people ahead × per-person minutes ÷ servicePoints
 *   shown wait   = max(the app queue's own wait, the crowd wait)
 *   level        = from the shown wait: Quiet < 10 min ≤ Busy ≤ 30 min < Packed
 *
 * So the level and the wait always come from one number, and a place can
 * never read "Packed · No wait".
 */

export const CrowdLevel = z.enum(["quiet", "busy", "packed"]);
export type CrowdLevel = z.infer<typeof CrowdLevel>;

/** A reading older than this means the counter is offline: no crowd shown. */
export const CROWD_STALE_MS = 5 * 60_000;
/** An unchanged reading is written again at most this often (heartbeat). */
export const CROWD_HEARTBEAT_MS = 2 * 60_000;
/**
 * Crowd history (migration 0017): a post adds a sample to its IST hour at
 * most this often per business (a counter posts every ~2 s; one row write a
 * minute keeps D1 writes small). A higher count than the hour's peak is
 * written at once, without a sample.
 */
export const CROWD_SAMPLE_MS = 60_000;
/** Most people a counter may report (anything above is a broken counter). */
export const CROWD_MAX_COUNT = 10_000;

// ---------- the chain ----------

/** A shown wait under this many minutes is Quiet. */
export const LEVEL_QUIET_BELOW_MIN = 10;
/** A shown wait over this many minutes is Packed (10 up to and with 30 is Busy). */
export const LEVEL_PACKED_ABOVE_MIN = 30;

/**
 * The level of a shown wait in minutes. Boundary rule: Quiet when
 * `min < 10`, Busy when `10 ≤ min ≤ 30`, Packed when `min > 30`
 * (9.9 → Quiet, 10 → Busy, 30 → Busy, 30.1 → Packed).
 */
export function waitLevel(min: number): CrowdLevel {
  if (!(min >= LEVEL_QUIET_BELOW_MIN)) return "quiet"; // also NaN, negative
  if (min <= LEVEL_PACKED_ABOVE_MIN) return "busy";
  return "packed";
}

/** People per customer (companions at a clinic, a family at a bus stand). */
export const CROWD_GROUP_SIZE_MIN = 1;
export const CROWD_GROUP_SIZE_MAX = 3;
export const CROWD_GROUP_SIZE_DEFAULT = 1;
/** Counters serving the room at once. */
export const CROWD_SERVICE_POINTS_MIN = 1;
export const CROWD_SERVICE_POINTS_MAX = 20;
export const CROWD_SERVICE_POINTS_DEFAULT = 1;
/** Per-person minutes are clamped to this range (the queue setting's own). */
export const CROWD_PER_PERSON_MIN = 0;
export const CROWD_PER_PERSON_MAX = 120;

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

/**
 * Customers ahead in the room: `ceil(count ÷ groupSize)`, with the group
 * size clamped to 1–3 and the count to 0 and up (a whole number).
 */
export function crowdPeopleAhead(count: number, groupSize: number): number {
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  const g = clamp(groupSize, CROWD_GROUP_SIZE_MIN, CROWD_GROUP_SIZE_MAX);
  // A tiny epsilon keeps 3 ÷ 1.5 = 2.0000000000000004 from becoming 3.
  return Math.max(0, Math.ceil(n / g - 1e-9));
}

export type CrowdWaitInput = {
  count: number;
  /** People per customer, 1–3. */
  groupSize: number;
  /** The queue's learned per-person time, minutes (0–120). */
  perPersonMin: number;
  /** Counters serving the room at once, 1–20 (a whole number). */
  servicePoints: number;
};

/**
 * The crowd wait in minutes, rounded to 0.1: people ahead × per-person
 * minutes ÷ service points. Each input is clamped first (group size 1–3,
 * per-person 0–120 min, service points a whole number 1–20), so a bad
 * setting can never divide by zero or go negative.
 */
export function crowdWaitMinutes(i: CrowdWaitInput): number {
  const ahead = crowdPeopleAhead(i.count, i.groupSize);
  const per = clamp(i.perPersonMin, CROWD_PER_PERSON_MIN, CROWD_PER_PERSON_MAX);
  const points = Math.floor(
    clamp(i.servicePoints, CROWD_SERVICE_POINTS_MIN, CROWD_SERVICE_POINTS_MAX),
  );
  return Math.round(((ahead * per) / points) * 10) / 10;
}

/** Where the shown wait comes from. */
export const WaitSource = z.enum(["queue", "crowd"]);
export type WaitSource = z.infer<typeof WaitSource>;

/**
 * What every surface shows for a place (map item, business page, the
 * counter's own answer): the shown wait, its level and its source. `level`
 * is null without a fresh crowd reading (a place without a counter shows
 * its queue wait alone, as before).
 */
export const ShownWait = z.object({
  /** max(queue wait, crowd wait) in minutes; null when neither is known. */
  shownWaitMin: z.number().nullable(),
  level: CrowdLevel.nullable(),
  /** "crowd" only when the crowd wait is longer than the queue's own. */
  waitSource: WaitSource.nullable(),
});
export type ShownWait = z.infer<typeof ShownWait>;

/** The same three fields, optional, for map items and the business page. */
export const shownWaitFields = {
  shownWaitMin: ShownWait.shape.shownWaitMin.optional(),
  level: ShownWait.shape.level.optional(),
  waitSource: ShownWait.shape.waitSource.optional(),
};

/**
 * The chain's last two steps. `queueWaitMin` is the app queue's own wait
 * (`waitMinutes`: 0 for "No wait", null when unknown or nobody can join);
 * `crowdWaitMin` null or undefined means no fresh crowd reading. On a tie
 * the queue wins (its words are the more exact ones).
 */
export function shownWait(
  queueWaitMin: number | null,
  crowdWaitMin: number | null | undefined,
): ShownWait {
  if (crowdWaitMin == null || !Number.isFinite(crowdWaitMin)) {
    return {
      shownWaitMin: queueWaitMin,
      level: null,
      waitSource: queueWaitMin === null ? null : "queue",
    };
  }
  if (queueWaitMin !== null && queueWaitMin >= crowdWaitMin) {
    return {
      shownWaitMin: queueWaitMin,
      level: waitLevel(queueWaitMin),
      waitSource: "queue",
    };
  }
  return {
    shownWaitMin: crowdWaitMin,
    level: waitLevel(crowdWaitMin),
    waitSource: "crowd",
  };
}

/**
 * The crowd of a business on the map and its page; null when unknown or
 * stale. `crowdWaitMin` was computed when the counter posted.
 */
export const CrowdInfo = z.object({
  count: z.number().int().min(0),
  /** The crowd wait in minutes (0.1 steps), from the chain above. */
  crowdWaitMin: z.number().min(0),
  /** When the counter last confirmed this reading (epoch ms). */
  updatedAt: z.number().int(),
});
export type CrowdInfo = z.infer<typeof CrowdInfo>;

/** A stored reading as the server shows it: null once older than 5 min. */
export function freshCrowd<T extends Pick<CrowdInfo, "updatedAt">>(
  reading: T | null | undefined,
  now: number,
): T | null {
  if (!reading) return null;
  return now - reading.updatedAt > CROWD_STALE_MS ? null : reading;
}

// ---------- POST /v1/crowd (the counter) ----------

/** POST /v1/crowd body (`Authorization: Bearer <counter token>`). */
export const CrowdPostBody = z
  .object({ count: z.number().int().min(0).max(CROWD_MAX_COUNT) })
  .strict();
export type CrowdPostBody = z.infer<typeof CrowdPostBody>;

/**
 * The counter's answer: its count, the crowd wait the server computed, and
 * the shown wait and level the app shows for the place right now, so the
 * counter's screen says the same thing as the phone.
 */
export const CrowdPostResponse = ShownWait.extend({
  count: z.number().int(),
  crowdWaitMin: z.number(),
  /** False when the reading was unchanged and its heartbeat not due (no write). */
  stored: z.boolean(),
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
    /** People per customer, 1–3 (one decimal is enough: 1.5). */
    groupSize: z
      .number()
      .min(CROWD_GROUP_SIZE_MIN)
      .max(CROWD_GROUP_SIZE_MAX)
      .default(CROWD_GROUP_SIZE_DEFAULT),
    /** Counters serving the room at once. */
    servicePoints: z
      .number()
      .int()
      .min(CROWD_SERVICE_POINTS_MIN)
      .max(CROWD_SERVICE_POINTS_MAX)
      .default(CROWD_SERVICE_POINTS_DEFAULT),
  })
  .strict();
export type CreateCrowdCounterBody = z.infer<typeof CreateCrowdCounterBody>;
export type CreateCrowdCounterInput = z.input<typeof CreateCrowdCounterBody>;

export const CrowdCounterView = z.object({
  id: z.string(),
  businessId: z.string(),
  label: z.string(),
  groupSize: z.number(),
  servicePoints: z.number().int(),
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

/**
 * A wait in minutes as "~32 min", "~1 h 5 min", "< 1 min": the words of
 * `approxDuration` (live-text.ts; a test keeps them equal). Not imported
 * from there: live-text → eta → business → crowd would be an import cycle.
 */
export function minutesText(min: number): string {
  const mid = Math.round(Number.isFinite(min) ? Math.max(0, min) : 0);
  if (mid <= 0) return "< 1 min";
  if (mid < 60) return `~${mid} min`;
  const h = Math.floor(mid / 60);
  const m = mid % 60;
  return m === 0 ? `~${h} h` : `~${h} h ${m} min`;
}

/** The quiet note beside a wait that the crowd drives. */
export const CROWD_SOURCE_NOTE = "estimated from crowd";

/**
 * The wait with its level, the same words on the pin and the business page:
 * "~32 min wait · Packed" (crowd or queue), "No wait · Quiet", "Next in
 * ~5 min · Quiet". `queueText` is the place's usual wait text
 * (`waitText`); without a level it comes back unchanged.
 */
export function waitWithLevel(queueText: string, s: ShownWait): string {
  if (!s.level) return queueText;
  const word = WORD[s.level];
  if (s.waitSource === "crowd" && s.shownWaitMin !== null) {
    return `${minutesText(s.shownWaitMin)} wait · ${word}`;
  }
  return queueText.startsWith("~")
    ? `${queueText} wait · ${word}`
    : `${queueText} · ${word}`;
}

/** "just now", "1 min ago", "4 min ago" (readings are at most 5 min old). */
export function crowdAge(updatedAt: number, now: number): string {
  const min = Math.floor(Math.max(0, now - updatedAt) / 60_000);
  return min < 1 ? "just now" : `${min} min ago`;
}

/**
 * The detail under the business page's wait line: "estimated from crowd ·
 * ~24 here · updated 1 min ago" (the note only while the crowd drives).
 */
export function crowdDetail(
  c: Pick<CrowdInfo, "count" | "updatedAt">,
  source: WaitSource | null,
  now: number,
): string {
  return [
    source === "crowd" ? CROWD_SOURCE_NOTE : null,
    `~${c.count} here`,
    `updated ${crowdAge(c.updatedAt, now)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * For screen readers: "About 32 min wait, Packed, estimated from crowd,
 * about 24 people here".
 */
export function shownWaitSpoken(
  s: ShownWait,
  c?: Pick<CrowdInfo, "count"> | null,
): string {
  if (!s.level) return "";
  const parts = [
    s.shownWaitMin === null
      ? null
      : s.shownWaitMin < 0.5
        ? "No wait"
        : `About ${minutesText(s.shownWaitMin).replace(/^~/, "")} wait`,
    WORD[s.level],
    s.waitSource === "crowd" ? CROWD_SOURCE_NOTE : null,
    c ? `about ${c.count} ${c.count === 1 ? "person" : "people"} here` : null,
  ];
  return parts.filter(Boolean).join(", ");
}
