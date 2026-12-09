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
import { expectError, expectOk, makeTestApi } from "./helpers";

/*
 * Crowd counter (demo, 2026-12-09): counters made on the admin page post
 * head counts with their own token; the map and the business page show the
 * level while the reading is fresh.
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

/** An approved, pinned business with one active queue (direct D1 rows). */
async function listedBusiness(api: Api, name: string, dLat = 0) {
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
  await d.insert(queues).values({
    id: crypto.randomUUID(),
    businessId: id,
    name: "Q",
    status: "active",
    settingsJson: QueueSettings.parse({}),
    settingsVersion: 1,
    createdAt: at,
    updatedAt: at,
  });
  return id;
}

function setup(rateLimits?: "real") {
  const ctx = {} as {
    api: Api;
    admin: string;
    user: string;
    /** A counter for `businessId` made through the admin API. */
    counter: (
      businessId: string,
      quietMax?: number,
      busyMax?: number,
    ) => Promise<{ id: string; token: string }>;
    post: (token: string | null, body: unknown) => Promise<Response>;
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
    ctx.counter = async (businessId, quietMax = 9, busyMax = 12) => {
      const r = await expectOk(
        await ctx.api.call(
          "POST",
          `/admin/api/businesses/${businessId}/crowd-counters`,
          ctx.admin,
          { label: "Hall camera", quietMax, busyMax },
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
  });
  return ctx;
}

describe("POST /v1/crowd", () => {
  const t = setup();

  it("a counter's token is accepted: the level comes from its thresholds", async () => {
    const biz = await listedBusiness(t.api, "Accepting Hall");
    const c = await t.counter(biz, 9, 12);
    expect(c.token).toMatch(/^qpc_[A-Za-z0-9_-]{40,}$/);
    const r = await expectOk(
      await t.post(c.token, { count: 11 }),
      200,
      CrowdPostResponse,
    );
    expect(r).toEqual({
      level: "busy",
      count: 11,
      stored: true,
      quietMax: 9,
      busyMax: 12,
    });
  });

  it("only the token's hash is stored", async () => {
    const biz = await listedBusiness(t.api, "Hash Hall");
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

  it("each level threshold: ≤ quietMax quiet, ≤ busyMax busy, above packed", async () => {
    const biz = await listedBusiness(t.api, "Threshold Hall");
    const c = await t.counter(biz, 9, 12);
    const cases: [number, string][] = [
      [0, "quiet"],
      [9, "quiet"],
      [10, "busy"],
      [12, "busy"],
      [13, "packed"],
      [40, "packed"],
    ];
    for (const [count, level] of cases) {
      t.api.clock.t += 5 * SEC; // the next rate-limit window
      const r = await expectOk(
        await t.post(c.token, { count }),
        200,
        CrowdPostResponse,
      );
      expect(r.level, `count ${count}`).toBe(level);
      const row = await env.DB.prepare(
        "SELECT count, level FROM crowd_readings WHERE business_id = ?",
      )
        .bind(biz)
        .first();
      expect(row).toEqual({ count, level });
    }
  });

  it("a wrong, missing or malformed token is 401", async () => {
    const biz = await listedBusiness(t.api, "Wrong Hall");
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

  it("a revoked token is 401, and its reading leaves the map at once", async () => {
    const biz = await listedBusiness(t.api, "Revoked Hall", 0.001);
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
    const map = await expectOk(
      await t.api.call("GET", BOX, t.user),
      200,
      MapResponse,
    );
    expect(map.items.find((b) => b.id === biz)?.crowd).toBeNull();
  });

  it("bad body is 400 invalid_input", async () => {
    const biz = await listedBusiness(t.api, "Body Hall");
    const c = await t.counter(biz);
    for (const body of [{ count: -1 }, { count: 2.5 }, { n: 3 }, {}]) {
      t.api.clock.t += 5 * SEC;
      await expectError(await t.post(c.token, body), 400, "invalid_input");
    }
  });

  it("an unchanged reading is written again only as a 2-min heartbeat", async () => {
    const biz = await listedBusiness(t.api, "Heartbeat Hall");
    const c = await t.counter(biz);
    const start = t.api.clock.t;
    expect(
      (
        await expectOk(
          await t.post(c.token, { count: 5 }),
          200,
          CrowdPostResponse,
        )
      ).stored,
    ).toBe(true);
    t.api.clock.t = start + 60 * SEC;
    expect(
      (
        await expectOk(
          await t.post(c.token, { count: 5 }),
          200,
          CrowdPostResponse,
        )
      ).stored,
    ).toBe(false);
    t.api.clock.t = start + 2 * MIN;
    expect(
      (
        await expectOk(
          await t.post(c.token, { count: 5 }),
          200,
          CrowdPostResponse,
        )
      ).stored,
    ).toBe(true);
    const row = await env.DB.prepare(
      "SELECT updated_at FROM crowd_readings WHERE business_id = ?",
    )
      .bind(biz)
      .first<{ updated_at: number }>();
    expect(row?.updated_at).toBe(start + 2 * MIN);
    // A change writes at once.
    t.api.clock.t += 5 * SEC;
    expect(
      (
        await expectOk(
          await t.post(c.token, { count: 6 }),
          200,
          CrowdPostResponse,
        )
      ).stored,
    ).toBe(true);
  });
});

describe("POST /v1/crowd rate limit", () => {
  const t = setup("real");

  it("1 reading per 5 s per counter, then 429 with retryAt; other counters are not affected", async () => {
    expect(RATE_LIMITS.crowdCounter).toEqual({ max: 1, windowMs: 5 * SEC });
    const a = await t.counter(await listedBusiness(t.api, "Limit A"));
    const b = await t.counter(await listedBusiness(t.api, "Limit B"));
    const window = Math.floor(t.api.clock.t / (5 * SEC)) * 5 * SEC;
    t.api.clock.t = window + 5 * SEC; // the start of a fresh window
    await expectOk(await t.post(a.token, { count: 1 }), 200, CrowdPostResponse);
    const err = await expectError(
      await t.post(a.token, { count: 2 }),
      429,
      "rate_limited",
    );
    expect(RateLimitDetails.parse(err.details).retryAt).toBe(window + 10 * SEC);
    await expectOk(await t.post(b.token, { count: 2 }), 200, CrowdPostResponse);
    t.api.clock.t = window + 10 * SEC;
    await expectOk(await t.post(a.token, { count: 2 }), 200, CrowdPostResponse);
  });
});

describe("Crowd on the map and the business page", () => {
  const t = setup();

  it("map items carry crowd: level, count, updatedAt; null without a counter", async () => {
    const withCounter = await listedBusiness(t.api, "Map Crowd", 0.002);
    const without = await listedBusiness(t.api, "Map No Crowd", 0.003);
    const c = await t.counter(withCounter, 2, 3);
    await expectOk(await t.post(c.token, { count: 4 }), 200, CrowdPostResponse);
    const map = await expectOk(
      await t.api.call("GET", BOX, t.user),
      200,
      MapResponse,
    );
    expect(map.items.find((b) => b.id === withCounter)?.crowd).toEqual({
      level: "packed",
      count: 4,
      updatedAt: t.api.clock.t,
    });
    expect(map.items.find((b) => b.id === without)?.crowd).toBeNull();
    const page = await expectOk(
      await t.api.call("GET", `/v1/businesses/${withCounter}`, t.user),
      200,
      BusinessView,
    );
    expect(page.crowd).toEqual({
      level: "packed",
      count: 4,
      updatedAt: t.api.clock.t,
    });
  });

  it("a reading older than 5 min (counter offline) becomes null; a new one shows again", async () => {
    const biz = await listedBusiness(t.api, "Stale Crowd", 0.004);
    const c = await t.counter(biz);
    const at = t.api.clock.t;
    await expectOk(await t.post(c.token, { count: 3 }), 200, CrowdPostResponse);
    const crowdNow = async () => {
      const map = await expectOk(
        await t.api.call("GET", BOX, t.user),
        200,
        MapResponse,
      );
      const page = await expectOk(
        await t.api.call("GET", `/v1/businesses/${biz}`, t.user),
        200,
        BusinessView,
      );
      expect(page.crowd ?? null).toEqual(
        map.items.find((b) => b.id === biz)?.crowd ?? null,
      );
      return page.crowd ?? null;
    };
    t.api.clock.t = at + CROWD_STALE_MS;
    expect(await crowdNow()).toEqual({
      level: "quiet",
      count: 3,
      updatedAt: at,
    });
    t.api.clock.t = at + CROWD_STALE_MS + 1;
    expect(await crowdNow()).toBeNull();
    await expectOk(await t.post(c.token, { count: 3 }), 200, CrowdPostResponse);
    expect(await crowdNow()).toEqual({
      level: "quiet",
      count: 3,
      updatedAt: t.api.clock.t,
    });
  });
});

describe("Admin crowd counters", () => {
  const t = setup();

  it("list: newest first, no token, the latest reading; revoke keeps the row", async () => {
    const biz = await listedBusiness(t.api, "Admin Crowd", 0.005);
    const first = await t.counter(biz, 3, 6);
    t.api.clock.t += SEC;
    const second = await t.counter(biz, 4, 8);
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
      quietMax: 4,
      busyMax: 8,
      revokedAt: null,
    });
    expect(list.reading).toEqual({
      level: "busy",
      count: 5,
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

  it("validation, unknown business and counter, and the admin gate", async () => {
    const biz = await listedBusiness(t.api, "Admin Checks", 0.006);
    const create = (body: unknown, tok: string | null = t.admin) =>
      t.api.call(
        "POST",
        `/admin/api/businesses/${biz}/crowd-counters`,
        tok,
        body,
      );
    await expectError(
      await create({ label: "x", quietMax: 5, busyMax: 5 }),
      400,
      "invalid_input",
    );
    await expectError(
      await create({ label: "", quietMax: 1, busyMax: 5 }),
      400,
      "invalid_input",
    );
    await expectError(
      await t.api.call(
        "POST",
        `/admin/api/businesses/${crypto.randomUUID()}/crowd-counters`,
        t.admin,
        { label: "x", quietMax: 1, busyMax: 5 },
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
    await expectError(
      await create({ label: "x", quietMax: 1, busyMax: 5 }, t.user),
      403,
      "forbidden",
    );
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
