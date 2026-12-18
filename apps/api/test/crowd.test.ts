import { env } from "cloudflare:workers";
import {
  BusinessView,
  CROWD_STALE_MS,
  CreateCrowdCounterResponse,
  CrowdCountersResponse,
  CrowdCounterView,
  CrowdPostResponse,
  defaultWeeklyHours,
  MapResponse,
  QueueSettings,
  RateLimitDetails,
} from "@qpeer/shared";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { db } from "../src/db/client";
import { businesses, queues } from "../src/db/schema";
import { sha256Hex } from "../src/lib/hmac";
import { RATE_LIMITS } from "../src/lib/rate-limit";
import { crowdHourlyUpsert } from "../src/modules/crowd/service";
import { istHourStart } from "../src/queue/scheduler";
import { expectError, expectOk, makeTestApi } from "./helpers";

/*
 * Crowd counter (demo, 2026-12-09; crowd chain 2026-12-10): counters made
 * on the admin page post head counts with their own token; the server turns
 * a count into a crowd wait at write time, and the map and the business
 * page show max(queue wait, crowd wait) and its level while the reading is
 * fresh.
 */

type Api = Awaited<ReturnType<typeof makeTestApi>>;

const ADMIN = "crowd-admin@example.com";
const ADMIN_ENV = {
  ADMIN_FIREBASE_API_KEY: "test-web-api-key",
  ADMIN_EMAILS: ADMIN,
};
const SEC = 1000;
const MIN = 60 * SEC;
/** An empty map area of its own (other files use Jammu, map.test 8–20 N). */
const SPOT = { lat: 47.31, lng: 11.42 };
const BOX = `/v1/map?minLat=${SPOT.lat - 0.05}&minLng=${SPOT.lng - 0.05}&maxLat=${SPOT.lat + 0.05}&maxLng=${SPOT.lng + 0.05}`;

/**
 * An approved, pinned business with active queues (direct D1 rows), each
 * with this `serviceMinutesHint`. Returns the business and queue ids.
 */
async function listedBusiness(
  api: Api,
  name: string,
  dLat = 0,
  hints: number[] = [2],
) {
  const id = crypto.randomUUID();
  const at = new Date(api.clock.t);
  const d = db(env.DB);
  await d.insert(businesses).values({
    id,
    ownerUserId: "crowd-owner",
    name,
    category: "clinic",
    address: "Crowd Street",
    lat: SPOT.lat + dLat,
    lng: SPOT.lng,
    geohash: null,
    hoursJson: defaultWeeklyHours(),
    status: "active",
    verification: "verified",
    createdAt: at,
    updatedAt: at,
  });
  const queueIds: string[] = [];
  for (const [i, hint] of hints.entries()) {
    const qid = crypto.randomUUID();
    queueIds.push(qid);
    await d.insert(queues).values({
      id: qid,
      businessId: id,
      name: `Q${i + 1}`,
      status: "active",
      settingsJson: QueueSettings.parse({ serviceMinutesHint: hint }),
      settingsVersion: 1,
      createdAt: new Date(api.clock.t + i),
      updatedAt: at,
    });
  }
  return { id, queueIds };
}

/** A queue's D1 snapshot, as the QueueDO writes it (durations for a new joiner). */
async function snapshot(
  api: Api,
  businessId: string,
  queueId: string,
  s: {
    open?: boolean;
    waiting: number;
    lowMin: number | null;
    highMin: number | null;
    inService?: number;
  },
) {
  await env.DB.prepare(
    `INSERT OR REPLACE INTO queue_snapshots
       (queue_id, business_id, lat, lng, is_open, is_paused, waiting, eta_low_ms, eta_high_ms, now_serving, updated_at, in_service)
     VALUES (?, ?, NULL, NULL, ?, 0, ?, ?, ?, NULL, ?, ?)`,
  )
    .bind(
      queueId,
      businessId,
      s.open === false ? 0 : 1,
      s.waiting,
      s.lowMin === null ? null : s.lowMin * MIN,
      s.highMin === null ? null : s.highMin * MIN,
      api.clock.t,
      s.inService ?? 0,
    )
    .run();
}

function setup(rateLimits?: "real") {
  const ctx = {} as {
    api: Api;
    admin: string;
    user: string;
    /** A counter for `businessId` made through the admin API. */
    counter: (
      businessId: string,
      groupSize?: number,
      servicePoints?: number,
    ) => Promise<{ id: string; token: string }>;
    post: (token: string | null, body: unknown) => Promise<Response>;
    /** Posts a count in a fresh rate-limit window; the parsed answer. */
    count: (token: string, count: number) => Promise<CrowdPostResponse>;
    mapItem: (
      businessId: string,
    ) => Promise<MapResponse["items"][number] | undefined>;
    page: (businessId: string) => Promise<BusinessView>;
  };
  beforeAll(async () => {
    ctx.api = await makeTestApi({
      firebaseKeys: true,
      env: ADMIN_ENV,
      ...(rateLimits ? { rateLimits } : {}),
    });
    ctx.admin = await ctx.api.token({
      sub: "crowd-admin",
      email: ADMIN,
      emailVerified: true,
    });
    ctx.user = await ctx.api.token({ sub: "crowd-user" });
    ctx.counter = async (businessId, groupSize = 1, servicePoints = 1) => {
      const r = await expectOk(
        await ctx.api.call(
          "POST",
          `/admin/api/businesses/${businessId}/crowd-counters`,
          ctx.admin,
          { label: "Hall camera", groupSize, servicePoints },
        ),
        201,
        CreateCrowdCounterResponse,
      );
      return { id: r.counter.id, token: r.token };
    };
    ctx.post = (token, body) =>
      ctx.api.call(
        "POST",
        "/v1/crowd",
        null,
        body,
        token === null ? {} : { Authorization: `Bearer ${token}` },
      );
    ctx.count = async (token, count) => {
      ctx.api.clock.t += 5 * SEC; // the next rate-limit window
      return expectOk(await ctx.post(token, { count }), 200, CrowdPostResponse);
    };
    ctx.mapItem = async (businessId) => {
      const map = await expectOk(
        await ctx.api.call("GET", BOX, ctx.user),
        200,
        MapResponse,
      );
      return map.items.find((b) => b.id === businessId);
    };
    ctx.page = async (businessId) =>
      expectOk(
        await ctx.api.call("GET", `/v1/businesses/${businessId}`, ctx.user),
        200,
        BusinessView,
      );
  });
  return ctx;
}

describe("POST /v1/crowd", () => {
  const t = setup();

  it("a counter's token is accepted: the count becomes a crowd wait and a level", async () => {
    // No snapshot yet (queue never opened): per-person = the 2 min hint.
    const { id: biz } = await listedBusiness(t.api, "Accepting Hall");
    const c = await t.counter(biz);
    expect(c.token).toMatch(/^qpc_[A-Za-z0-9_-]{40,}$/);
    const r = await expectOk(
      await t.post(c.token, { count: 11 }),
      200,
      CrowdPostResponse,
    );
    expect(r).toEqual({
      count: 11,
      crowdWaitMin: 22,
      shownWaitMin: 22,
      level: "busy",
      waitSource: "crowd",
      stored: true,
    });
    const row = await env.DB.prepare(
      "SELECT count, crowd_wait_min AS w FROM crowd_readings WHERE business_id = ?",
    )
      .bind(biz)
      .first();
    expect(row).toEqual({ count: 11, w: 22 });
  });

  it("only the token's hash is stored", async () => {
    const { id: biz } = await listedBusiness(t.api, "Hash Hall");
    const c = await t.counter(biz);
    const row = await env.DB.prepare(
      "SELECT token_hash FROM crowd_counters WHERE id = ?",
    )
      .bind(c.id)
      .first<{ token_hash: string }>();
    expect(row?.token_hash).toBe(await sha256Hex(c.token));
    const all = await env.DB.prepare(
      "SELECT * FROM crowd_counters WHERE id = ?",
    )
      .bind(c.id)
      .first();
    expect(JSON.stringify(all)).not.toContain(c.token);
  });

  it("formula: ceil(count ÷ group size) × per-person ÷ service points", async () => {
    const { id: biz } = await listedBusiness(t.api, "Formula Hall", 0, [4]);
    const c = await t.counter(biz, 1.5, 2);
    // ceil(10 ÷ 1.5) = 7 customers × 4 min ÷ 2 points = 14 min.
    expect((await t.count(c.token, 10)).crowdWaitMin).toBe(14);
    // ceil(3 ÷ 1.5) = 2 exactly: 4 min.
    expect((await t.count(c.token, 3)).crowdWaitMin).toBe(4);
    expect((await t.count(c.token, 0)).crowdWaitMin).toBe(0);
  });

  it("level boundaries: 9.9 Quiet, 10 Busy, 30 Busy, 30.1 Packed", async () => {
    // 1 min per person, 10 service points: the wait is count ÷ 10.
    const { id: biz } = await listedBusiness(t.api, "Boundary Hall", 0, [1]);
    const c = await t.counter(biz, 1, 10);
    const cases: [number, number, string][] = [
      [99, 9.9, "quiet"],
      [100, 10, "busy"],
      [300, 30, "busy"],
      [301, 30.1, "packed"],
    ];
    for (const [count, wait, level] of cases) {
      const r = await t.count(c.token, count);
      expect([r.crowdWaitMin, r.level], `count ${count}`).toEqual([
        wait,
        level,
      ]);
      expect((await t.mapItem(biz))?.level, `map, count ${count}`).toBe(level);
    }
  });

  it("per-person comes from open queues' snapshots (average), else the hint", async () => {
    const { id: biz, queueIds } = await listedBusiness(
      t.api,
      "Rate Hall",
      0.0005,
      [7, 9],
    );
    const c = await t.counter(biz);
    // Closed (no snapshots): the average hint, (7 + 9) ÷ 2 = 8 min.
    expect((await t.count(c.token, 2)).crowdWaitMin).toBe(16);
    // One open queue: 2 waiting, 6–12 min for a new joiner → 9 ÷ 3 = 3 min.
    await snapshot(t.api, biz, queueIds[0] ?? "", {
      waiting: 2,
      lowMin: 6,
      highMin: 12,
    });
    expect((await t.count(c.token, 5)).crowdWaitMin).toBe(15);
    // Both open: (3 + 5) ÷ 2 = 4 min.
    await snapshot(t.api, biz, queueIds[1] ?? "", {
      waiting: 0,
      lowMin: 4,
      highMin: 6,
    });
    const r = await t.count(c.token, 5);
    expect(r.crowdWaitMin).toBe(20);
    // The queue's own wait (the shorter queue: 2 waiting in all, ~5 min)
    // is shorter, so the crowd drives.
    expect(r).toMatchObject({
      shownWaitMin: 20,
      level: "busy",
      waitSource: "crowd",
    });
  });

  it("a wrong, missing or malformed token is 401", async () => {
    const { id: biz } = await listedBusiness(t.api, "Wrong Hall");
    const c = await t.counter(biz);
    await expectError(
      await t.post(`${c.token.slice(0, -2)}xx`, { count: 3 }),
      401,
      "unauthorized",
    );
    await expectError(await t.post(null, { count: 3 }), 401, "unauthorized");
    await expectError(
      await t.post("not-a-token", { count: 3 }),
      401,
      "unauthorized",
    );
    // A Firebase user token is not a counter token.
    await expectError(await t.post(t.user, { count: 3 }), 401, "unauthorized");
  });

  it("a counter of a business without queues uses the default 5 min", async () => {
    const { id: biz } = await listedBusiness(t.api, "No Queue Hall", 0, []);
    const c = await t.counter(biz);
    expect(await t.count(c.token, 3)).toMatchObject({
      crowdWaitMin: 15,
      level: "busy",
      waitSource: "crowd",
    });
  });

  it("a revoked token is 401, and its reading leaves the map at once", async () => {
    const { id: biz } = await listedBusiness(t.api, "Revoked Hall", 0.001);
    const c = await t.counter(biz);
    await expectOk(await t.post(c.token, { count: 2 }), 200, CrowdPostResponse);
    const rev = await expectOk(
      await t.api.call(
        "POST",
        `/admin/api/businesses/${biz}/crowd-counters/${c.id}/revoke`,
        t.admin,
        {},
      ),
      200,
      z.object({ counter: CrowdCounterView }),
    );
    expect(rev.counter.revokedAt).toBe(t.api.clock.t);
    t.api.clock.t += 5 * SEC;
    await expectError(await t.post(c.token, { count: 3 }), 401, "unauthorized");
    const item = await t.mapItem(biz);
    expect(item?.crowd).toBeNull();
    expect(item?.level).toBeNull();
  });

  it("bad body is 400 invalid_input", async () => {
    const { id: biz } = await listedBusiness(t.api, "Body Hall");
    const c = await t.counter(biz);
    for (const body of [{ count: -1 }, { count: 2.5 }, { n: 3 }, {}]) {
      t.api.clock.t += 5 * SEC;
      await expectError(await t.post(c.token, body), 400, "invalid_input");
    }
  });

  it("an unchanged reading is written again only as a 2-min heartbeat; a new crowd wait writes at once", async () => {
    const { id: biz, queueIds } = await listedBusiness(t.api, "Heartbeat Hall");
    const c = await t.counter(biz);
    const start = t.api.clock.t;
    const stored = async (count: number) =>
      (await expectOk(await t.post(c.token, { count }), 200, CrowdPostResponse))
        .stored;
    expect(await stored(5)).toBe(true);
    t.api.clock.t = start + 60 * SEC;
    expect(await stored(5)).toBe(false);
    t.api.clock.t = start + 2 * MIN;
    expect(await stored(5)).toBe(true);
    const row = await env.DB.prepare(
      "SELECT updated_at FROM crowd_readings WHERE business_id = ?",
    )
      .bind(biz)
      .first<{ updated_at: number }>();
    expect(row?.updated_at).toBe(start + 2 * MIN);
    // A change of the count writes at once.
    t.api.clock.t += 5 * SEC;
    expect(await stored(6)).toBe(true);
    // So does a change of the per-person time (the queue opened: 3 min).
    await snapshot(t.api, biz, queueIds[0] ?? "", {
      waiting: 0,
      lowMin: 2,
      highMin: 4,
    });
    t.api.clock.t += 5 * SEC;
    expect(await stored(6)).toBe(true);
    const after = await env.DB.prepare(
      "SELECT crowd_wait_min AS w FROM crowd_readings WHERE business_id = ?",
    )
      .bind(biz)
      .first();
    expect(after).toEqual({ w: 18 });
  });
});

describe("Crowd history (crowd_hourly, migration 0017)", () => {
  const t = setup();
  const HOUR = 60 * MIN;

  /** The next IST hour start after the test clock, plus `ms`. */
  const nextHour = (ms: number) => istHourStart(t.api.clock.t) + HOUR + ms;

  it("one sample a minute per business; a higher count raises the peak at once", async () => {
    const { id: biz, queueIds } = await listedBusiness(
      t.api,
      "History Hall",
      0.002,
      [3],
    );
    const c = await t.counter(biz);
    const t0 = nextHour(5 * SEC);
    t.api.clock.t = t0;
    await snapshot(t.api, biz, queueIds[0] ?? "", {
      waiting: 2,
      lowMin: 3,
      highMin: 9,
    });
    // A counter posts every 2 s: 90 posts over 3 minutes, 5 people, one
    // spike of 12 between samples.
    for (let i = 0; i < 90; i++) {
      t.api.clock.t = t0 + i * 2 * SEC;
      const count = i === 10 ? 12 : 5;
      await expectOk(await t.post(c.token, { count }), 200, CrowdPostResponse);
    }
    const row = await env.DB.prepare(
      "SELECT * FROM crowd_hourly WHERE business_id = ?",
    )
      .bind(biz)
      .all();
    expect(row.results).toHaveLength(1);
    // Samples at 0 s, 60 s and 120 s (180 s was not reached).
    expect(row.results[0]).toMatchObject({
      hour_start: istHourStart(t0),
      samples: 3,
      sum_count: 15,
      peak_count: 12,
      open_samples: 3,
      open_sum_count: 15,
      open_sum_waiting: 6,
      last_sample_at: t0 + 120 * SEC,
    });
    // Per-person 2 min (6–9 min for 3 ahead) × 5 people = 10 min a sample.
    expect(row.results[0]?.sum_wait_min).toBe(30);
    expect(row.results[0]?.peak_wait_min).toBe(24);
    // Only counts: no image, no person, no counter id.
    expect(Object.keys(row.results[0] ?? {}).sort()).toEqual(
      [
        "business_id",
        "hour_start",
        "samples",
        "sum_count",
        "peak_count",
        "sum_wait_min",
        "peak_wait_min",
        "open_samples",
        "open_sum_count",
        "open_sum_waiting",
        "last_sample_at",
      ].sort(),
    );

    // A closed queue: samples count, but not as "with a queue open".
    await snapshot(t.api, biz, queueIds[0] ?? "", {
      open: false,
      waiting: 0,
      lowMin: null,
      highMin: null,
    });
    t.api.clock.t = nextHour(0);
    await expectOk(await t.post(c.token, { count: 4 }), 200, CrowdPostResponse);
    const next = await env.DB.prepare(
      "SELECT samples, sum_count, open_samples FROM crowd_hourly WHERE business_id = ? AND hour_start = ?",
    )
      .bind(biz, t.api.clock.t)
      .first();
    expect(next).toEqual({ samples: 1, sum_count: 4, open_samples: 0 });
  });

  it("D1 rows written: a sample or a new peak writes 1 row, any other post none", async () => {
    const d1 = env.DB;
    const counter = {
      id: "c-measure",
      businessId: `measure-${crypto.randomUUID()}`,
      groupSize: 1,
      servicePoints: 1,
      queues: [],
    };
    const t0 = nextHour(0);
    let written = 0;
    let writes = 0;
    // An hour of posts every 2 s, steady at 5 people with a peak of 9 once.
    for (let s = 0; s < 3600; s += 2) {
      const count = s === 1000 ? 9 : 5;
      const r = await crowdHourlyUpsert(
        d1,
        counter,
        count,
        count,
        t0 + s * SEC,
      ).run();
      written += r.meta.rows_written ?? 0;
      if ((r.meta.changes ?? 0) > 0) writes++;
    }
    // 1,800 posts → 60 samples + 1 peak = 61 upserts that wrote.
    expect(writes).toBe(61);
    // Measured on local D1 (miniflare): 62 rows written, the first insert
    // counting its primary-key index too; the 1,739 other posts wrote 0.
    expect(written).toBe(62);
    const row = await d1
      .prepare(
        "SELECT samples, peak_count FROM crowd_hourly WHERE business_id = ?",
      )
      .bind(counter.businessId)
      .first();
    expect(row).toEqual({ samples: 60, peak_count: 9 });
  });
});

describe("POST /v1/crowd rate limit", () => {
  const t = setup("real");

  it("1 reading per 1 s per counter, then 429 with retryAt; other counters are not affected", async () => {
    const W = 1 * SEC;
    expect(RATE_LIMITS.crowdCounter).toEqual({ max: 1, windowMs: W });
    const a = await t.counter((await listedBusiness(t.api, "Limit A")).id);
    const b = await t.counter((await listedBusiness(t.api, "Limit B")).id);
    const window = Math.floor(t.api.clock.t / W) * W;
    t.api.clock.t = window + W; // the start of a fresh window
    await expectOk(await t.post(a.token, { count: 1 }), 200, CrowdPostResponse);
    const err = await expectError(
      await t.post(a.token, { count: 2 }),
      429,
      "rate_limited",
    );
    expect(RateLimitDetails.parse(err.details).retryAt).toBe(window + 2 * W);
    await expectOk(await t.post(b.token, { count: 2 }), 200, CrowdPostResponse);
    t.api.clock.t = window + 2 * W;
    await expectOk(await t.post(a.token, { count: 2 }), 200, CrowdPostResponse);
  });
});

describe("Crowd on the map and the business page", () => {
  const t = setup();

  it("map items carry crowd { count, crowdWaitMin, updatedAt } and the shown wait; null without a counter", async () => {
    const { id: withCounter } = await listedBusiness(t.api, "Map Crowd", 0.002);
    const { id: without } = await listedBusiness(t.api, "Map No Crowd", 0.003);
    const c = await t.counter(withCounter);
    await expectOk(await t.post(c.token, { count: 4 }), 200, CrowdPostResponse);
    const item = await t.mapItem(withCounter);
    expect(item?.crowd).toEqual({
      count: 4,
      crowdWaitMin: 8,
      updatedAt: t.api.clock.t,
    });
    // The queue never opened: its wait is unknown, the crowd's 8 min shows.
    expect(item).toMatchObject({
      shownWaitMin: 8,
      level: "quiet",
      waitSource: "crowd",
    });
    expect(await t.mapItem(without)).toMatchObject({
      crowd: null,
      shownWaitMin: null,
      level: null,
      waitSource: null,
    });
    const page = await t.page(withCounter);
    expect(page.crowd).toEqual(item?.crowd);
    expect(page).toMatchObject({
      shownWaitMin: 8,
      level: "quiet",
      waitSource: "crowd",
    });
  });

  it("'No wait' with 16 people in the room: the crowd drives, never Packed beside No wait", async () => {
    const { id: biz, queueIds } = await listedBusiness(
      t.api,
      "No Wait Crowd",
      0.0035,
    );
    // Open, nobody waiting, nobody at a counter: the app says "No wait".
    await snapshot(t.api, biz, queueIds[0] ?? "", {
      waiting: 0,
      lowMin: 1,
      highMin: 3,
    });
    const c = await t.counter(biz);
    const r = await t.count(c.token, 16);
    expect(r).toMatchObject({
      crowdWaitMin: 32,
      shownWaitMin: 32,
      level: "packed",
      waitSource: "crowd",
    });
    for (const view of [await t.mapItem(biz), await t.page(biz)]) {
      expect(view).toMatchObject({
        shownWaitMin: 32,
        level: "packed",
        waitSource: "crowd",
      });
    }
  });

  it("max of queue and crowd: a longer queue wait drives with its own level", async () => {
    const { id: biz, queueIds } = await listedBusiness(
      t.api,
      "Long Queue",
      0.0037,
    );
    // 9 waiting, 40–50 min for a new joiner: the queue says ~45 min.
    await snapshot(t.api, biz, queueIds[0] ?? "", {
      waiting: 9,
      lowMin: 40,
      highMin: 50,
    });
    const c = await t.counter(biz);
    // 2 people × (45 ÷ 10 = 4.5 min per person) = 9 min of crowd.
    const r = await t.count(c.token, 2);
    expect(r).toMatchObject({
      crowdWaitMin: 9,
      shownWaitMin: 45,
      level: "packed",
      waitSource: "queue",
    });
    expect(await t.mapItem(biz)).toMatchObject({
      shownWaitMin: 45,
      level: "packed",
      waitSource: "queue",
    });
  });

  it("a reading older than 5 min (counter offline) falls back to the queue alone; a new one shows again", async () => {
    const { id: biz, queueIds } = await listedBusiness(
      t.api,
      "Stale Crowd",
      0.004,
    );
    await snapshot(t.api, biz, queueIds[0] ?? "", {
      waiting: 0,
      lowMin: 1,
      highMin: 3,
    });
    const c = await t.counter(biz);
    const at = t.api.clock.t;
    await expectOk(
      await t.post(c.token, { count: 20 }),
      200,
      CrowdPostResponse,
    );
    const shownNow = async () => {
      const item = await t.mapItem(biz);
      const page = await t.page(biz);
      const pick = (v: typeof item | BusinessView) => ({
        crowd: v?.crowd ?? null,
        shownWaitMin: v?.shownWaitMin,
        level: v?.level,
        waitSource: v?.waitSource,
      });
      expect(pick(page)).toEqual(pick(item));
      return pick(item);
    };
    t.api.clock.t = at + CROWD_STALE_MS;
    expect(await shownNow()).toEqual({
      crowd: { count: 20, crowdWaitMin: 40, updatedAt: at },
      shownWaitMin: 40,
      level: "packed",
      waitSource: "crowd",
    });
    t.api.clock.t = at + CROWD_STALE_MS + 1;
    // The queue alone: "No wait" (0 min), no level.
    expect(await shownNow()).toEqual({
      crowd: null,
      shownWaitMin: 0,
      level: null,
      waitSource: "queue",
    });
    await expectOk(await t.post(c.token, { count: 3 }), 200, CrowdPostResponse);
    expect(await shownNow()).toEqual({
      crowd: { count: 3, crowdWaitMin: 6, updatedAt: t.api.clock.t },
      shownWaitMin: 6,
      level: "quiet",
      waitSource: "crowd",
    });
  });
});

describe("Admin crowd counters", () => {
  const t = setup();

  it("list: newest first, no token, the latest reading; revoke keeps the row", async () => {
    const { id: biz } = await listedBusiness(t.api, "Admin Crowd", 0.005);
    const first = await t.counter(biz, 1.5, 1);
    t.api.clock.t += SEC;
    const second = await t.counter(biz, 2, 3);
    await expectOk(
      await t.post(second.token, { count: 5 }),
      200,
      CrowdPostResponse,
    );
    const raw = await t.api.call(
      "GET",
      `/admin/api/businesses/${biz}/crowd-counters`,
      t.admin,
    );
    const text = await raw.clone().text();
    expect(text).not.toContain(first.token);
    expect(text).not.toContain(second.token);
    const list = await expectOk(raw, 200, CrowdCountersResponse);
    expect(list.items.map((x) => x.id)).toEqual([second.id, first.id]);
    expect(list.items[0]).toMatchObject({
      label: "Hall camera",
      groupSize: 2,
      servicePoints: 3,
      revokedAt: null,
    });
    expect(list.items[1]).toMatchObject({ groupSize: 1.5, servicePoints: 1 });
    // ceil(5 ÷ 2) = 3 customers × 2 min ÷ 3 points = 2 min.
    expect(list.reading).toEqual({
      count: 5,
      crowdWaitMin: 2,
      updatedAt: t.api.clock.t,
    });
    await expectOk(
      await t.api.call(
        "POST",
        `/admin/api/businesses/${biz}/crowd-counters/${first.id}/revoke`,
        t.admin,
        {},
      ),
      200,
      z.object({ counter: CrowdCounterView }),
    );
    const after = await expectOk(
      await t.api.call(
        "GET",
        `/admin/api/businesses/${biz}/crowd-counters`,
        t.admin,
      ),
      200,
      CrowdCountersResponse,
    );
    expect(after.items.find((x) => x.id === first.id)?.revokedAt).toBe(
      t.api.clock.t,
    );
    // Revoking the other counter left this reading alone.
    expect(after.reading?.count).toBe(5);
  });

  it("defaults: 1 person per customer, 1 service point", async () => {
    const { id: biz } = await listedBusiness(t.api, "Admin Defaults", 0.0055);
    const r = await expectOk(
      await t.api.call(
        "POST",
        `/admin/api/businesses/${biz}/crowd-counters`,
        t.admin,
        { label: "Door" },
      ),
      201,
      CreateCrowdCounterResponse,
    );
    expect(r.counter).toMatchObject({ groupSize: 1, servicePoints: 1 });
  });

  it("validation, unknown business and counter, and the admin gate", async () => {
    const { id: biz } = await listedBusiness(t.api, "Admin Checks", 0.006);
    const create = (body: unknown, tok: string | null = t.admin) =>
      t.api.call(
        "POST",
        `/admin/api/businesses/${biz}/crowd-counters`,
        tok,
        body,
      );
    for (const body of [
      { label: "x", groupSize: 0.5 },
      { label: "x", groupSize: 3.5 },
      { label: "x", servicePoints: 0 },
      { label: "x", servicePoints: 1.5 },
      { label: "", groupSize: 1 },
      // The old per-clip limits are gone.
      { label: "x", quietMax: 1, busyMax: 5 },
    ]) {
      await expectError(await create(body), 400, "invalid_input");
    }
    await expectError(
      await t.api.call(
        "POST",
        `/admin/api/businesses/${crypto.randomUUID()}/crowd-counters`,
        t.admin,
        { label: "x" },
      ),
      404,
      "not_found",
    );
    await expectError(
      await t.api.call(
        "POST",
        `/admin/api/businesses/${biz}/crowd-counters/${crypto.randomUUID()}/revoke`,
        t.admin,
        {},
      ),
      404,
      "not_found",
    );
    // Not an admin: 403, as every /admin/api route.
    await expectError(await create({ label: "x" }, t.user), 403, "forbidden");
    await expectError(
      await t.api.call(
        "GET",
        `/admin/api/businesses/${biz}/crowd-counters`,
        null,
      ),
      403,
      "forbidden",
    );
  });
});
