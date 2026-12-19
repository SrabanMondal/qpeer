import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  AnalyticsResponse,
  BleEventResponse,
  BleGateState,
  BusinessView,
  beaconIdFor,
  bleWindowIndex,
  bytesToHex,
  ConsoleState,
  DemoBleSeedResponse,
  DemoCrowdSeedResponse,
  DemoHistoryResponse,
  DemoQueuesResponse,
  DemoResetResponse,
  DemoSeedResponse,
  EarningsResponse,
  hexToBytes,
  MapResponse,
  MeResponse,
  QueueView,
  TokenView,
} from "@qpeer/shared";
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWK,
  SignJWT,
} from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import {
  DEMO_AUDIENCE,
  DEMO_ISSUER,
  demoEnabled,
} from "../src/middleware/demo-auth";
import {
  BLE_DEMO,
  CROWD_DEMO_CATALOG,
  DEMO_CATALOG,
} from "../src/modules/demo/catalog";
import { pushOverride } from "../src/modules/notifications/expo-push";
import type { QueueDO } from "../src/queue/queue-do";
import { TEST_PROJECT_ID, TestClock } from "./helpers";
import {
  addDevice,
  fakePush,
  MIN,
  must as mustOk,
  stubFor,
} from "./queue-helpers";

/**
 * Step 5 demo tools: the demo key works only on demo/local, its users are
 * namespaced `demo:`, the helper routes are invisible to everyone else, and a
 * reset deletes only demo rows.
 */

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 12, 10, 0); // Thu 12 Nov 2026, 3:30 PM IST

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;
let demoKey: KeyPair;
let demoJwks: string;
let firebaseKey: KeyPair;
let firebaseJwk: JWK;
const clock = new TestClock(NOW);

beforeAll(async () => {
  demoKey = await generateKeyPair("RS256", { extractable: true });
  demoJwks = JSON.stringify({
    keys: [
      {
        ...(await exportJWK(demoKey.publicKey)),
        kid: "demo-1",
        alg: "RS256",
        use: "sig",
      },
    ],
  });
  firebaseKey = await generateKeyPair("RS256");
  firebaseJwk = {
    ...(await exportJWK(firebaseKey.publicKey)),
    kid: "fb-1",
    alg: "RS256",
    use: "sig",
  };
});

async function demoToken(
  sub: string,
  o: { registered?: boolean; iss?: string } = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    firebase: { sign_in_provider: o.registered ? "phone" : "anonymous" },
    ...(o.registered ? { phone_number: "+919000000001" } : {}),
  })
    .setProtectedHeader({ alg: "RS256", kid: "demo-1" })
    .setSubject(sub)
    .setIssuer(o.iss ?? DEMO_ISSUER)
    .setAudience(DEMO_AUDIENCE)
    .setIssuedAt(now - 10)
    .setExpirationTime(now + 3600)
    .sign(demoKey.privateKey);
}

async function firebaseToken(sub: string, phone?: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    auth_time: now - 60,
    firebase: { sign_in_provider: "phone" },
    ...(phone ? { phone_number: phone } : {}),
  })
    .setProtectedHeader({ alg: "RS256", kid: "fb-1" })
    .setSubject(sub)
    .setIssuer(`https://securetoken.google.com/${TEST_PROJECT_ID}`)
    .setAudience(TEST_PROJECT_ID)
    .setIssuedAt(now - 60)
    .setExpirationTime(now + 3600)
    .sign(firebaseKey.privateKey);
}

const app = () =>
  createApp({
    firebaseKeys: createLocalJWKSet({ keys: [firebaseJwk] }),
    clock,
  });

async function call(
  environment: string,
  method: string,
  path: string,
  token: string | null,
  body?: unknown,
  extra: Partial<Bindings> = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return app().fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    {
      ...env,
      FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
      ENVIRONMENT: environment,
      DEMO_JWKS: demoJwks,
      LOADTEST_JWKS: undefined,
      ...extra,
    },
  );
}

async function json<T>(
  res: Response,
  status: number,
  schema: { parse(v: unknown): T },
) {
  const raw = await res.text();
  expect(res.status, raw).toBe(status);
  return schema.parse(JSON.parse(raw));
}

describe("Demo auth isolation (DEM-06)", () => {
  // `dev` was a deployed env until 2026-12-10; it is now unknown like any other.
  it.each(["loadtest", "production", "dev", "", "DEMO", "demo "])(
    "a demo-signed token is 401 when ENVIRONMENT=%j",
    async (environment) => {
      const res = await call(
        environment,
        "GET",
        "/v1/me",
        await demoToken("iso"),
      );
      expect(res.status).toBe(401);
    },
  );

  it("demoEnabled needs demo/local and a non-empty secret", () => {
    for (const e of ["demo", "local"]) {
      expect(demoEnabled({ ENVIRONMENT: e, DEMO_JWKS: "{}" })).toBe(true);
      expect(demoEnabled({ ENVIRONMENT: e, DEMO_JWKS: " " })).toBe(false);
      expect(demoEnabled({ ENVIRONMENT: e })).toBe(false);
    }
    for (const e of ["loadtest", "production", "dev"]) {
      expect(demoEnabled({ ENVIRONMENT: e, DEMO_JWKS: "{}" })).toBe(false);
    }
  });

  it("accepted on demo and local; the uid is namespaced so it can't be a real person", async () => {
    for (const e of ["demo", "local"]) {
      const me = await json(
        await call(
          e,
          "GET",
          "/v1/me",
          await demoToken("real-firebase-uid", { registered: true }),
        ),
        200,
        MeResponse,
      );
      expect(me.user.isAnonymous).toBe(false);
    }
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE firebase_uid = 'demo:real-firebase-uid'",
    ).first<{ n: number }>();
    expect(row?.n).toBe(1);
    // without the secret: 401
    const res = await call(
      "demo",
      "GET",
      "/v1/me",
      await demoToken("x"),
      undefined,
      {
        DEMO_JWKS: undefined,
      },
    );
    expect(res.status).toBe(401);
  });

  it("demo routes are 404 for Firebase users (even on demo) and outside demo/local", async () => {
    const fb = await firebaseToken("fb-demo-probe");
    expect((await call("demo", "GET", "/v1/demo/queues", fb)).status).toBe(404);
    expect((await call("demo", "POST", "/v1/demo/reset", fb, {})).status).toBe(
      404,
    );
    expect(
      (await call("loadtest", "GET", "/v1/demo/queues", await demoToken("o")))
        .status,
    ).toBe(401);
    expect(
      (await call("local", "GET", "/v1/demo/queues", await demoToken("o")))
        .status,
    ).toBe(200);
  });
});

describe("Demo seed, history and reset (DEM-01…05)", () => {
  it("seeds, shows on Insights for a phone owner, and resets only demo rows", async () => {
    const owner = await demoToken("owner", { registered: true });
    // A real (Firebase) phone account that signed in once.
    const phoneUser = await firebaseToken("fb-phone-owner", "+919811111111");
    await call("demo", "GET", "/v1/me", phoneUser);
    // A real business on demo that a reset must never touch.
    const real = await json(
      await call("demo", "POST", "/v1/businesses", phoneUser, {
        name: "Real Clinic",
        category: "clinic",
        location: { lat: 32.73, lng: 74.86 },
      }),
      201,
      BusinessView,
    );
    await json(
      await call(
        "demo",
        "POST",
        `/v1/businesses/${real.id}/queues`,
        phoneUser,
        {
          name: "OPD",
        },
      ),
      201,
      QueueView,
    );

    // DEM-01: every business of the catalogue (one request each).
    const seeded: DemoSeedResponse[] = [];
    for (let i = 1; i <= DEMO_CATALOG.length; i++) {
      seeded.push(
        await json(
          await call("demo", "POST", "/v1/demo/seed", owner, {
            businessIndex: i,
            ownerPhones: ["+919811111111", "+919800000000"],
          }),
          200,
          DemoSeedResponse,
        ),
      );
    }
    expect(seeded[0]?.catalogSize).toBeGreaterThanOrEqual(8);
    expect(seeded[0]?.catalogSize).toBeLessThanOrEqual(15);
    expect(seeded[0]).toMatchObject({
      created: true,
      ownersAdded: ["+919811111111"],
      ownersMissing: ["+919800000000"],
    });
    const cats = new Set(DEMO_CATALOG.map((b) => b.category));
    expect(cats).toEqual(
      new Set([
        "clinic",
        "lab",
        "service_centre",
        "salon",
        "bank",
        "government",
        "other",
      ]),
    );
    for (const b of DEMO_CATALOG) {
      expect(Math.abs(b.lat - 32.73)).toBeLessThan(0.08);
      expect(Math.abs(b.lng - 74.86)).toBeLessThan(0.08);
    }
    // idempotent
    const again = await json(
      await call("demo", "POST", "/v1/demo/seed", owner, { businessIndex: 1 }),
      200,
      DemoSeedResponse,
    );
    expect(again.created).toBe(false);
    await json(
      await call("demo", "POST", "/v1/demo/seed", owner, { businessIndex: 99 }),
      400,
      { parse: (v) => v },
    );

    const list = await json(
      await call("demo", "GET", "/v1/demo/queues", owner),
      200,
      DemoQueuesResponse,
    );
    expect(list.queues).toHaveLength(
      DEMO_CATALOG.reduce((s, b) => s + b.queues.length, 0),
    );
    expect(list.queues.some((q) => q.priorityEnabled)).toBe(true);

    // DEM-02/03: history for business 1.
    const hist = await json(
      await call("demo", "POST", "/v1/demo/seed/history", owner, {
        businessIndex: 1,
        weeks: 6,
      }),
      200,
      DemoHistoryResponse,
    );
    expect(hist.analyticsRows).toBeGreaterThan(300);
    expect(hist.payments).toBeGreaterThan(10);
    // again: replaced, not doubled
    const hist2 = await json(
      await call("demo", "POST", "/v1/demo/seed/history", owner, {
        businessIndex: 1,
        weeks: 6,
      }),
      200,
      DemoHistoryResponse,
    );
    expect(hist2).toEqual(hist);
    const counted = await env.DB.prepare(
      "SELECT (SELECT COUNT(*) FROM analytics_hourly WHERE business_id = ?1) AS a, (SELECT COUNT(*) FROM payments WHERE business_id = ?1) AS p",
    )
      .bind(hist.businessId)
      .first<{ a: number; p: number }>();
    expect(counted).toEqual({ a: hist.analyticsRows, p: hist.payments });
    // the last finished IST hour at most
    const last = await env.DB.prepare(
      "SELECT MAX(hour_start) AS m FROM analytics_hourly WHERE business_id = ?",
    )
      .bind(hist.businessId)
      .first<{ m: number }>();
    expect((last?.m ?? 0) + HOUR).toBeLessThanOrEqual(NOW);

    // The phone owner sees it in Insights (analytics + earnings).
    const a = await json(
      await call(
        "demo",
        "GET",
        `/v1/businesses/${hist.businessId}/analytics?range=28`,
        phoneUser,
      ),
      200,
      AnalyticsResponse,
    );
    expect(a.hasData).toBe(true);
    expect(a.insights.length).toBeGreaterThan(0);
    // 2026-12-18: week by week, counter usage and the crowd camera.
    expect(hist.crowdRows).toBeGreaterThan(200);
    expect(a.weeks).toHaveLength(4);
    expect(a.weeks?.every((w) => w.served > 0 && w.avgPresent !== null)).toBe(
      true,
    );
    expect(a.utilisation?.busyPct).toBeGreaterThan(0);
    expect(a.crowd?.queueSharePct).toBeGreaterThan(0);
    const e = await json(
      await call(
        "demo",
        "GET",
        `/v1/businesses/${hist.businessId}/earnings?range=28`,
        phoneUser,
      ),
      200,
      EarningsResponse,
    );
    expect(e.totals.capturedPaise).toBeGreaterThan(0);
    expect(e.totals.forfeits + e.totals.refunds).toBeGreaterThan(0);
    // public stats show (first_listed_at long ago)
    const pub = await json(
      await call(
        "demo",
        "GET",
        `/v1/businesses/${hist.businessId}`,
        await firebaseToken("fb-stranger"),
      ),
      200,
      BusinessView,
    );
    expect(pub.stats?.servedCount).toBeGreaterThan(0);

    // DEM-04 helper: passes only on demo queues
    expect(
      (
        await call(
          "demo",
          "POST",
          `/v1/demo/queues/${real.id}/priority-pass`,
          owner,
        )
      ).status,
    ).toBe(404);

    // DEM-05: reset (retry while outboxes drain)
    let r: DemoResetResponse | null = null;
    for (let i = 0; i < 10; i++) {
      const res = await call("demo", "POST", "/v1/demo/reset", owner);
      r = DemoResetResponse.parse(await res.json());
      if (r.done) break;
    }
    expect(r?.done).toBe(true);
    expect(r?.deleted.businesses).toBe(DEMO_CATALOG.length);
    const left = await env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM businesses WHERE id LIKE 'de300000-%') AS b,
         (SELECT COUNT(*) FROM analytics_hourly WHERE business_id LIKE 'de300000-%') AS a,
         (SELECT COUNT(*) FROM ledger_entries WHERE business_id LIKE 'de300000-%') AS l,
         (SELECT COUNT(*) FROM users WHERE firebase_uid LIKE 'demo:%') AS u,
         (SELECT COUNT(*) FROM businesses WHERE id = ?) AS realBiz,
         (SELECT COUNT(*) FROM users WHERE firebase_uid = 'fb-phone-owner') AS realUser`,
    )
      .bind(real.id)
      .first();
    expect(left).toEqual({ b: 0, a: 0, l: 0, u: 0, realBiz: 1, realUser: 1 });
  });
});

describe("Crowd counter demo seed", () => {
  it("4 approved crowd businesses with an open queue and a counter each; a re-run revokes the old token; reset deletes them", async () => {
    const owner = await demoToken("owner", { registered: true });
    const seed = async (index: number) =>
      json(
        await call("demo", "POST", "/v1/demo/crowd/seed", owner, { index }),
        200,
        DemoCrowdSeedResponse,
      );
    const first: DemoCrowdSeedResponse[] = [];
    for (let i = 1; i <= CROWD_DEMO_CATALOG.length; i++)
      first.push(await seed(i));
    expect(first.map((s) => s.envKey)).toEqual([
      "CROWD_TOKEN_1",
      "CROWD_TOKEN_2",
      "CROWD_TOKEN_3",
      "CROWD_TOKEN_4",
    ]);
    expect(first[0]).toMatchObject({
      catalogSize: 4,
      businessName: "Demo · City Hospital OPD Hall",
      serviceMinutes: 4,
      groupSize: 1.5,
      servicePoints: 1,
    });
    // The queue carries the minutes per customer, the counter the rest.
    const hint = await env.DB.prepare(
      "SELECT json_extract(settings_json, '$.serviceMinutesHint') AS m FROM queues WHERE id = ?",
    )
      .bind(first[0]?.queueId ?? "")
      .first<{ m: number }>();
    expect(hint?.m).toBe(4);
    const counter = await env.DB.prepare(
      "SELECT group_size AS g, service_points AS p FROM crowd_counters WHERE business_id = ? AND revoked_at IS NULL",
    )
      .bind(first[2]?.businessId ?? "")
      .first();
    expect(counter).toEqual({ g: 1.2, p: 2 });
    await expectStatus(
      await call("demo", "POST", "/v1/demo/crowd/seed", owner, { index: 5 }),
      404,
    );

    // The tokens post; all 4 show on one small map box around Residency Road.
    const post = (token: string, count: number) =>
      app().fetch(
        new Request("http://localhost/v1/crowd", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ count }),
        }),
        { ...env, ENVIRONMENT: "demo" },
      );
    // 40 people is over 30 min of crowd wait at every demo place.
    for (const s of first) {
      expect((await post(s.token, 40)).status).toBe(200);
    }
    const lats = CROWD_DEMO_CATALOG.map((s) => s.lat);
    const lngs = CROWD_DEMO_CATALOG.map((s) => s.lng);
    const box = `/v1/map?minLat=${Math.min(...lats) - 0.001}&maxLat=${Math.max(...lats) + 0.001}&minLng=${Math.min(...lngs) - 0.001}&maxLng=${Math.max(...lngs) + 0.001}`;
    // About 450 m by 450 m: one phone screen at street zoom.
    expect(Math.max(...lats) - Math.min(...lats)).toBeLessThan(0.005);
    expect(Math.max(...lngs) - Math.min(...lngs)).toBeLessThan(0.006);
    const map = await json(
      await call("demo", "GET", box, owner),
      200,
      MapResponse,
    );
    for (const s of first) {
      const item = map.items.find((b) => b.id === s.businessId);
      expect(item?.crowd?.count, s.businessName).toBe(40);
      expect(item?.level, s.businessName).toBe("packed");
      expect(item?.waitSource, s.businessName).toBe("crowd");
      expect(item?.queues).toHaveLength(1);
    }
    // OPD hall: ceil(40 ÷ 1.5) = 27 patients × 4 min ÷ 1 point.
    expect(
      map.items.find((b) => b.id === first[0]?.businessId)?.crowd?.crowdWaitMin,
    ).toBe(108);

    // A re-run updates an existing demo business and its queue settings.
    await env.DB.prepare("UPDATE businesses SET name = 'Renamed' WHERE id = ?")
      .bind(first[0]?.businessId ?? "")
      .run();
    await env.DB.prepare(
      `UPDATE queues SET settings_json = json_set(settings_json, '$.serviceMinutesHint', 9)
       WHERE id = ?`,
    )
      .bind(first[0]?.queueId ?? "")
      .run();
    const before = await env.DB.prepare(
      "SELECT settings_version AS v FROM queues WHERE id = ?",
    )
      .bind(first[0]?.queueId ?? "")
      .first<{ v: number }>();

    // A re-run hands out a new token; the old one is revoked.
    const again = await seed(1);
    expect(again.token).not.toBe(first[0]?.token);
    const fixed = await env.DB.prepare(
      `SELECT b.name AS name, q.settings_version AS v,
              json_extract(q.settings_json, '$.serviceMinutesHint') AS m
       FROM businesses b JOIN queues q ON q.business_id = b.id WHERE q.id = ?`,
    )
      .bind(first[0]?.queueId ?? "")
      .first();
    expect(fixed).toEqual({
      name: "Demo · City Hospital OPD Hall",
      v: (before?.v ?? 0) + 1,
      m: 4,
    });
    expect((await post(first[0]?.token ?? "", 1)).status).toBe(401);
    expect((await post(again.token, 1)).status).toBe(200);

    // 2026-12-18: their Insights history (queue hours + camera hours).
    await json(
      await call("demo", "POST", "/v1/demo/seed/history", owner, {
        businessIndex: 1,
        crowdIndex: 1,
      }),
      400,
      { parse: (v) => v },
    );
    let rowsWritten = 0;
    for (const [i, s] of first.entries()) {
      const h = await json(
        await call("demo", "POST", "/v1/demo/seed/history", owner, {
          crowdIndex: i + 1,
        }),
        200,
        DemoHistoryResponse,
      );
      expect(h.businessId).toBe(s.businessId);
      // 06–23 every day for 6 weeks: one queue hour and one camera hour each.
      expect(h.crowdRows).toBe(h.analyticsRows);
      expect(h.crowdRows).toBeGreaterThan(40 * 17);
      rowsWritten += h.analyticsRows + h.crowdRows + h.payments + h.ledgerRows;
      const a = await json(
        await call(
          "demo",
          "GET",
          `/v1/businesses/${s.businessId}/analytics?range=28`,
          owner,
        ),
        200,
        AnalyticsResponse,
      );
      const c = a.crowd;
      // Busy hours reach about the counts of the dashboard's clip.
      const clip = [
        [8, 13],
        [2, 3],
        [20, 29],
        [7, 10],
      ][i] ?? [0, 0];
      const busiest = Math.max(
        ...(c?.strip.days.flatMap((d) =>
          d.avgPresent.filter((v): v is number => v !== null),
        ) ?? [0]),
      );
      expect(busiest, s.businessName).toBeGreaterThanOrEqual(
        (clip[0] ?? 0) * 0.6,
      );
      expect(busiest, s.businessName).toBeLessThanOrEqual((clip[1] ?? 0) * 1.6);
      expect(c?.queueSharePct, s.businessName).toBeGreaterThan(0);
      expect(c?.queueSharePct, s.businessName).toBeLessThan(80);
      expect(c?.visitorsPerDay, s.businessName).toBeGreaterThan(0);
      expect(a.utilisation?.busyPct, s.businessName).toBeGreaterThan(20);
      expect(a.utilisation?.busyPct, s.businessName).toBeLessThan(80);
    }
    // The 4 together stay far under the free plan's 100k rows a day.
    expect(rowsWritten).toBeLessThan(10_000);

    let r: DemoResetResponse | null = null;
    for (let i = 0; i < 10; i++) {
      const res = await call("demo", "POST", "/v1/demo/reset", owner);
      r = DemoResetResponse.parse(await res.json());
      if (r.done) break;
    }
    expect(r?.done).toBe(true);
    expect(r?.deleted.crowd_counters).toBe(5);
    expect(r?.deleted.crowd_readings).toBe(4);
    expect(r?.deleted.crowd_hourly).toBeGreaterThan(4 * 40 * 17);
  });
});

describe("Bluetooth gate demo seed", () => {
  it("the room with autoNext, 4 named tickets, #1 called, QPDEMO01/02 bound, a receiver token; --bind rebinds only; reset deletes it", async () => {
    const owner = await demoToken("owner", { registered: true });
    const seed = async (body?: unknown) =>
      json(
        await call("demo", "POST", "/v1/demo/ble/seed", owner, body),
        200,
        DemoBleSeedResponse,
      );
    const first = await seed();
    expect(first.businessName).toBe(BLE_DEMO.name);
    expect(first.token).toMatch(/^qpb_/);
    expect(first.tickets).toEqual([
      {
        label: "1",
        name: "Asha Verma",
        state: "CALLED",
        beaconIds: ["QPDEMO01"],
      },
      {
        label: "2",
        name: "Ravi Kumar",
        state: "WAITING",
        beaconIds: ["QPDEMO02"],
      },
      { label: "3", name: "Meera Gupta", state: "WAITING", beaconIds: [] },
      { label: "4", name: "Imran Sheikh", state: "WAITING", beaconIds: [] },
    ]);
    const settings = await env.DB.prepare(
      `SELECT json_extract(settings_json, '$.autoNext') AS auto,
              json_extract(settings_json, '$.serviceMinutesHint') AS m
       FROM queues WHERE id = ?`,
    )
      .bind(first.queueId)
      .first();
    expect(settings).toEqual({ auto: 1, m: 3 });
    const biz = await env.DB.prepare(
      "SELECT verification FROM businesses WHERE id = ?",
    )
      .bind(first.businessId)
      .first();
    expect(biz).toEqual({ verification: "verified" });

    // The receiver token posts; QPDEMO01 is the called #1: at the counter.
    const event = (token: string, beaconId: string, type: string) =>
      app().fetch(
        new Request("http://localhost/v1/ble/events", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ beaconId, type }),
        }),
        { ...env, ENVIRONMENT: "demo" },
      );
    const arrived = BleEventResponse.parse(
      await (await event(first.token ?? "", "QPDEMO01", "arrived")).json(),
    );
    expect(arrived.outcome).toBe("arrived");
    expect(arrived.state.current?.name).toBe("Asha Verma");

    // One phone: rebind QPDEMO01 to #2 without starting over.
    const rebound = await seed({
      reset: false,
      bind: [{ beaconId: "QPDEMO01", number: 2 }],
    });
    expect(rebound.token).toBeNull();
    expect(rebound.tickets.map((t) => [t.label, t.state, t.beaconIds])).toEqual(
      [
        ["1", "CALLED", []],
        ["2", "WAITING", ["QPDEMO01", "QPDEMO02"]],
        ["3", "WAITING", []],
        ["4", "WAITING", []],
      ],
    );
    // The old receiver token still works after a rebind…
    expect((await event(first.token ?? "", "QPDEMO02", "arrived")).status).toBe(
      200,
    );
    await expectStatus(
      await call("demo", "POST", "/v1/demo/ble/seed", owner, {
        reset: false,
        bind: [{ beaconId: "QPDEMO01", number: 9 }],
      }),
      404,
    );

    // …and a re-run resets the room: new session, new token, old one revoked.
    const again = await seed();
    expect(again.token).not.toBe(first.token);
    expect(again.tickets[0]).toMatchObject({ label: "1", state: "CALLED" });
    expect((await event(first.token ?? "", "QPDEMO01", "arrived")).status).toBe(
      401,
    );

    let r: DemoResetResponse | null = null;
    for (let i = 0; i < 10; i++) {
      const res = await call("demo", "POST", "/v1/demo/reset", owner);
      r = DemoResetResponse.parse(await res.json());
      if (r.done) break;
    }
    expect(r?.done).toBe(true);
    expect(r?.deleted.ble_receivers).toBe(2);
    expect(r?.deleted.ble_bindings).toBe(2);
  });
});

/*
 * Stage demo at MIET (2026-12-19): the whole hands-free chain the owner
 * presents, with nobody touching the business side. `stage.ts prepare` =
 * seed with 2 people + `arrived` for QPDEMO01; two phones join as #3 and
 * #4; `stage.ts step` = staff Next + `arrived` for QPDEMO02; then only the
 * gate (the phones' rotating ids) and the early call move the room.
 */
describe("Stage demo (MIET): the whole hands-free chain", () => {
  let push: ReturnType<typeof fakePush>;
  beforeAll(() => {
    push = fakePush();
    pushOverride.transport = push.transport;
  });

  const comeNow = (tokenId: string) =>
    push.kinds(tokenId).filter((k) => k === "come_now").length;

  /** 20% of the room's 3 min a person. */
  const EARLY_MS = 0.2 * BLE_DEMO.serviceMin * MIN;

  const gate = async (token: string, beaconId: string, type: string) => {
    const res = await app().fetch(
      new Request("http://localhost/v1/ble/events", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ beaconId, type }),
      }),
      { ...env, ENVIRONMENT: "demo" },
    );
    return json(res, 200, BleEventResponse);
  };

  /** A phone's id right now: the ticket's secret in the DO, this DO's window. */
  async function phoneId(stub: DurableObjectStub<QueueDO>, tokenId: string) {
    let secret: string | null = null;
    await runInDurableObject(stub, (_i: QueueDO, state) => {
      secret =
        state.storage.sql
          .exec<{ s: string | null }>(
            "SELECT beacon_secret AS s FROM tokens WHERE id = ?",
            tokenId,
          )
          .toArray()[0]?.s ?? null;
    });
    if (!secret) throw new Error("ticket has no beacon secret");
    const now = await stub.testAdvanceClock(0);
    return bytesToHex(beaconIdFor(hexToBytes(secret), bleWindowIndex(now)));
  }

  /** A phone user joins (walk-in with a push device). */
  async function join(stub: DurableObjectStub<QueueDO>, who: string) {
    const user = `stage-${who}-${crypto.randomUUID()}`;
    await addDevice(user, `ExponentPushToken[stage-${user}]`);
    return TokenView.parse(
      mustOk(
        await stub.allocate({ method: "walkin", userId: user, cls: "regular" }),
      ).token,
    );
  }

  /** Moves the DO clock and runs its alarm (the early call), then sends pushes. */
  async function wait(stub: DurableObjectStub<QueueDO>, ms: number) {
    await stub.testAdvanceClock(ms);
    await runDurableObjectAlarm(stub);
    await stub.flushOutbox();
  }

  it("prepare → two phones join → step → walk in → walk in: served, called and come-now in order, 36 s apart", async () => {
    const owner = await demoToken("owner", { registered: true });
    const seed = async (body: unknown) =>
      json(
        await call("demo", "POST", "/v1/demo/ble/seed", owner, body),
        200,
        DemoBleSeedResponse,
      );

    // Earlier runs taught the room seconds-long services: 3 quick calls.
    const old = await seed({});
    const stub = stubFor(old.queueId) as DurableObjectStub<QueueDO>;
    for (let i = 0; i < 3; i++) mustOk(await stub.next(1));
    expect(BleGateState.parse(await stub.gateState()).perPersonMs).toBeLessThan(
      BLE_DEMO.serviceMin * MIN,
    );

    // ---- prepare ----
    const s = await seed({ people: 2 });
    expect(s.tickets).toEqual([
      {
        label: "1",
        name: "Asha Verma",
        state: "CALLED",
        beaconIds: ["QPDEMO01"],
      },
      {
        label: "2",
        name: "Ravi Kumar",
        state: "WAITING",
        beaconIds: ["QPDEMO02"],
      },
    ]);
    const token = s.token ?? "";
    const place = await env.DB.prepare(
      `SELECT b.lat, b.lng, b.address,
              json_extract(q.settings_json, '$.joinRadiusM') AS radius,
              json_extract(q.settings_json, '$.serviceMinutesHint') AS m,
              json_extract(q.settings_json, '$.autoNext') AS auto
       FROM businesses b JOIN queues q ON q.business_id = b.id WHERE q.id = ?`,
    )
      .bind(s.queueId)
      .first();
    expect(place).toEqual({
      lat: 32.812439,
      lng: 74.8190809,
      address: "MIET, Kot Bhalwal, Jammu",
      radius: 1000,
      m: 3,
      auto: 1,
    });
    const first = await gate(token, "QPDEMO01", "arrived");
    expect(first.outcome).toBe("arrived");
    expect(first.label).toBe("1");
    // The learned time is gone: the configured 3 min a person.
    expect(first.state.perPersonMs).toBe(BLE_DEMO.serviceMin * MIN);

    // ---- the owner and the friend join from their phones ----
    const me = await join(stub, "owner");
    const friend = await join(stub, "friend");
    expect([me.label, friend.label]).toEqual(["3", "4"]);
    await stub.flushOutbox();
    // Hands-free check-in starts on both phones.
    expect(push.wakes(me.id).map((m) => m.data.kind)).toEqual(["ble_start"]);
    expect(push.wakes(friend.id).map((m) => m.data.kind)).toEqual([
      "ble_start",
    ]);

    // ---- step: staff Next (#1 served, #2 called) + QPDEMO02 arrived ----
    const next = await call(
      "demo",
      "POST",
      `/v1/queues/${s.queueId}/next`,
      owner,
      {},
    );
    expect(next.status, await next.clone().text()).toBe(200);
    const two = await gate(token, "QPDEMO02", "arrived");
    expect(two.outcome).toBe("arrived");
    expect(two.label).toBe("2");
    const arrivedAt = two.state.current?.arrivedAt ?? 0;
    expect(two.state.current?.label).toBe("2");
    expect(two.state.earlyCall?.dueAt).toBe(arrivedAt + EARLY_MS);
    expect(two.state.next?.label).toBe("3");

    // ---- the early call: "come to the door now" to #3 at 36 s, once ----
    await wait(stub, EARLY_MS - 1000);
    expect(comeNow(me.id)).toBe(0);
    await wait(stub, 2000);
    expect(comeNow(me.id)).toBe(1);
    expect(comeNow(friend.id)).toBe(0);

    // ---- the owner walks in: #2 served, #3 called and at the counter ----
    const mine = await gate(token, await phoneId(stub, me.id), "arrived");
    expect(mine).toMatchObject({
      outcome: "arrived",
      label: "3",
      served: ["2"],
      called: "3",
    });
    expect(mine.state.current?.arrivedAt).toBeTypeOf("number");
    const myArrival = mine.state.current?.arrivedAt ?? 0;
    expect(mine.state.earlyCall?.dueAt).toBe(myArrival + EARLY_MS);
    expect(mine.state.next?.label).toBe("4");

    // ---- the early call goes to the friend 36 s later ----
    await wait(stub, EARLY_MS - 1000);
    expect(comeNow(friend.id)).toBe(0);
    await wait(stub, 2000);
    expect(comeNow(friend.id)).toBe(1);

    // ---- the friend walks in, the owner walks out ----
    const theirs = await gate(token, await phoneId(stub, friend.id), "arrived");
    expect(theirs).toMatchObject({
      outcome: "arrived",
      label: "4",
      served: ["3"],
      called: "4",
    });
    expect(theirs.state.current?.arrivedAt).toBeTypeOf("number");
    // The owner's phone going quiet changes nothing: a served ticket's id
    // no longer resolves.
    const gone = await gate(token, await phoneId(stub, me.id), "left");
    expect(gone.outcome).toBe("unknown_beacon");
    expect(gone.state.current?.label).toBe("4");
    const con = ConsoleState.parse(await stub.getState());
    expect(con.serving.map((t) => t.label)).toEqual(["4"]);
    expect(con.waiting).toEqual([]);
    await stub.flushOutbox();
    expect(push.wakes(me.id).map((m) => m.data.kind)).toEqual([
      "ble_start",
      "ble_stop",
    ]);
  });

  it("the owner walks out before the friend walks in: served after the gate's `left`, the friend is called and checks in", async () => {
    const owner = await demoToken("owner", { registered: true });
    const s = await json(
      await call("demo", "POST", "/v1/demo/ble/seed", owner, { people: 2 }),
      200,
      DemoBleSeedResponse,
    );
    const token = s.token ?? "";
    const stub = stubFor(s.queueId) as DurableObjectStub<QueueDO>;
    await gate(token, "QPDEMO01", "arrived");
    const me = await join(stub, "owner");
    const friend = await join(stub, "friend");
    mustOk(await stub.next(1));
    await gate(token, "QPDEMO02", "arrived");
    await wait(stub, EARLY_MS + 1000);
    await gate(token, await phoneId(stub, me.id), "arrived");
    await wait(stub, EARLY_MS + 1000);
    expect(comeNow(friend.id)).toBe(1);
    const left = await gate(token, await phoneId(stub, me.id), "left");
    expect(left).toMatchObject({
      outcome: "served",
      served: ["3"],
      called: "4",
    });
    expect(left.state.current?.arrivedAt).toBeNull();
    const theirs = await gate(token, await phoneId(stub, friend.id), "arrived");
    expect(theirs).toMatchObject({ outcome: "arrived", served: [] });
    expect(theirs.state.current?.label).toBe("4");
  });

  it("a rehearsal pin replaces MIET; a rebind leaves the pin alone", async () => {
    const owner = await demoToken("owner", { registered: true });
    const s = await json(
      await call("demo", "POST", "/v1/demo/ble/seed", owner, {
        people: 4,
        place: { lat: 32.7, lng: 74.86 },
        bind: [
          { beaconId: "QPDEMO03", number: 3 },
          { beaconId: "QPDEMO04", number: 4 },
        ],
      }),
      200,
      DemoBleSeedResponse,
    );
    expect(s.tickets.map((t) => t.beaconIds)).toEqual([
      [],
      [],
      ["QPDEMO03"],
      ["QPDEMO04"],
    ]);
    const pin = () =>
      env.DB.prepare("SELECT lat, lng FROM businesses WHERE id = ?")
        .bind(s.businessId)
        .first();
    expect(await pin()).toEqual({ lat: 32.7, lng: 74.86 });
    await json(
      await call("demo", "POST", "/v1/demo/ble/seed", owner, {
        reset: false,
        bind: [{ beaconId: "QPDEMO01", number: 2 }],
      }),
      200,
      DemoBleSeedResponse,
    );
    expect(await pin()).toEqual({ lat: 32.7, lng: 74.86 });
  });
});

async function expectStatus(res: Response, status: number) {
  expect(res.status, await res.text()).toBe(status);
}
