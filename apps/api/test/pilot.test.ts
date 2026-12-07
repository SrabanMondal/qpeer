import { env } from "cloudflare:workers";
import {
  AdminBusiness,
  AdminBusinessesResponse,
  AdminSignupsResponse,
  BusinessView,
  ConsoleState,
  HealthResponse,
  MapResponse,
  QueueInfoResponse,
  QueueView,
  RateLimitDetails,
  TokenView,
  WaitlistResponse,
} from "@qpeer/shared";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { RATE_LIMITS } from "../src/lib/rate-limit";
import { pushOverride } from "../src/modules/notifications/expo-push";
import { originAllowed } from "../src/modules/waitlist/routes";
import { approveBusiness, expectError, expectOk, makeTestApi } from "./helpers";
import { fakePush, JAMMU, MIN } from "./queue-helpers";

/*
 * Pilot release (owner decisions 2026-12-07): payments switch, business
 * verification + admin page (Cloudflare Access), waitlist, rate limits.
 */

type Api = Awaited<ReturnType<typeof makeTestApi>>;

const NEAR = { lat: JAMMU.lat, lng: JAMMU.lng, accuracyM: 20, mocked: false };
const DEVICE = "a".repeat(64);
const BOX = `/v1/map?minLat=${JAMMU.lat - 0.05}&minLng=${JAMMU.lng - 0.05}&maxLat=${JAMMU.lat + 0.05}&maxLng=${JAMMU.lng + 0.05}`;

const TEAM = "qpeer-test.cloudflareaccess.com";
const AUD = "test-aud-tag";
const ADMIN = "boss@example.com";
const ACCESS_ENV = {
  ACCESS_TEAM_DOMAIN: `https://${TEAM}/`,
  ACCESS_AUD: AUD,
  ADMIN_EMAILS: ` ${ADMIN.toUpperCase()} , other-admin@example.com`,
  WAITLIST_ORIGINS:
    "https://qpeer.in, https://*.qpeer-site.pages.dev, https://*.pages.dev, *",
};

/** Firebase-signed users of one test app, signed in once. */
async function users(api: Api, ...subs: string[]) {
  const toks: string[] = [];
  for (const sub of subs) {
    const t = await api.token({ sub });
    await api.call("GET", "/v1/me", t);
    toks.push(t);
  }
  return toks;
}

/** A pinned business with one open queue, made through the API (pending). */
async function openBusiness(
  api: Api,
  owner: string,
  settings: Record<string, unknown> = {},
) {
  const biz = await expectOk(
    await api.call("POST", "/v1/businesses", owner, {
      name: "Pilot Clinic",
      category: "clinic",
      location: JAMMU,
    }),
    201,
    BusinessView,
  );
  const queue = await expectOk(
    await api.call("POST", `/v1/businesses/${biz.id}/queues`, owner, {
      name: "OPD",
      settings: { maxSize: 100, ...settings },
    }),
    201,
    QueueView,
  );
  await expectOk(
    await api.call("POST", `/v1/queues/${queue.id}/open`, owner),
    200,
    ConsoleState,
  );
  return { biz, queue };
}

async function mapIds(api: Api, tok: string): Promise<string[]> {
  const m = await expectOk(await api.call("GET", BOX, tok), 200, MapResponse);
  return m.items.map((i) => i.id);
}

beforeAll(() => {
  pushOverride.transport = fakePush().transport;
});

// ---------------------------------------------------------------------------

describe("Payments switch (PAYMENTS_ENABLED)", () => {
  let off: Api;
  let owner: string;
  let customer: string;

  beforeAll(async () => {
    off = await makeTestApi({ env: { PAYMENTS_ENABLED: "false" } });
    [owner, customer] = await users(off, "pay-off-owner", "pay-off-cust");
  });

  it("health tells the app; on in the test env, off with the var", async () => {
    const on = await makeTestApi();
    expect(
      (
        await expectOk(
          await on.call("GET", "/v1/health", null),
          200,
          HealthResponse,
        )
      ).paymentsEnabled,
    ).toBe(true);
    expect(
      (
        await expectOk(
          await off.call("GET", "/v1/health", null),
          200,
          HealthResponse,
        )
      ).paymentsEnabled,
    ).toBe(false);
  });

  it("every payment entry point answers 403 payments_off; joins still work", async () => {
    const { biz, queue } = await openBusiness(off, owner, {
      priorityEnabled: true,
      reservationsEnabled: true,
    });
    await approveBusiness(biz.id);
    for (const kind of ["reservation", "priority"] as const) {
      await expectError(
        await off.call("POST", `/v1/queues/${queue.id}/orders`, customer, {
          kind,
          deviceHash: DEVICE,
        }),
        403,
        "payments_off",
      );
    }
    const ticket = await expectOk(
      await off.call("POST", `/v1/queues/${queue.id}/join`, customer, NEAR),
      201,
      TokenView,
    );
    await expectError(
      await off.call("POST", `/v1/tokens/${ticket.id}/upgrade`, customer, {
        deviceHash: DEVICE,
      }),
      403,
      "payments_off",
    );
    // The map offers no paid way in.
    const m = await expectOk(
      await off.call("GET", BOX, customer),
      200,
      MapResponse,
    );
    const q = m.items.find((i) => i.id === biz.id)?.queues[0];
    expect(q?.reserveFeePaise).toBeNull();
    expect(q?.priorityFeePaise).toBeNull();
  });

  it("a missing or unknown value means off", async () => {
    for (const v of ["", "no", "1"]) {
      const api = await makeTestApi({ env: { PAYMENTS_ENABLED: v } });
      const h = await expectOk(
        await api.call("GET", "/v1/health", null),
        200,
        HealthResponse,
      );
      expect(h.paymentsEnabled).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------

describe("Business verification (VER-05/06)", () => {
  let api: Api;
  let owner: string;
  let customer: string;

  beforeAll(async () => {
    api = await makeTestApi();
    [owner, customer] = await users(api, "ver-owner", "ver-cust");
  });

  it("a new business is pending: off the map, but its QR join, page and queue info work", async () => {
    const { biz, queue } = await openBusiness(api, owner);
    expect(biz.verification).toBe("pending");
    expect(biz.verificationNote).toBeNull();
    expect(await mapIds(api, customer)).not.toContain(biz.id);

    // Direct links: business page by id, queue info, join.
    const page = await expectOk(
      await api.call("GET", `/v1/businesses/${biz.id}`, customer),
      200,
      BusinessView,
    );
    expect(page.verification).toBeUndefined(); // members only
    await expectOk(
      await api.call("GET", `/v1/queues/${queue.id}`, customer),
      200,
      QueueInfoResponse,
    );
    await expectOk(
      await api.call("POST", `/v1/queues/${queue.id}/join`, customer, NEAR),
      201,
      TokenView,
    );

    await approveBusiness(biz.id);
    expect(await mapIds(api, customer)).toContain(biz.id);
  });

  it("rejected: off the map, owner sees the note and asks for review (→ pending)", async () => {
    const { biz } = await openBusiness(api, owner);
    await env.DB.prepare(
      "UPDATE businesses SET verification = 'rejected', verification_note = 'Pin is not at the clinic' WHERE id = ?",
    )
      .bind(biz.id)
      .run();
    expect(await mapIds(api, customer)).not.toContain(biz.id);
    const mine = await expectOk(
      await api.call("GET", `/v1/businesses/${biz.id}`, owner),
      200,
      BusinessView,
    );
    expect(mine).toMatchObject({
      verification: "rejected",
      verificationNote: "Pin is not at the clinic",
    });

    // Only the owner may ask.
    await expectError(
      await api.call("POST", `/v1/businesses/${biz.id}/ask-review`, customer),
      404,
      "not_found",
    );
    const asked = await expectOk(
      await api.call("POST", `/v1/businesses/${biz.id}/ask-review`, owner),
      200,
      BusinessView,
    );
    expect(asked).toMatchObject({
      verification: "pending",
      verificationNote: null,
    });
    // Pending again: asking twice changes nothing.
    await expectOk(
      await api.call("POST", `/v1/businesses/${biz.id}/ask-review`, owner),
      200,
      BusinessView,
    );
    expect(await mapIds(api, customer)).not.toContain(biz.id);

    await approveBusiness(biz.id);
    await expectError(
      await api.call("POST", `/v1/businesses/${biz.id}/ask-review`, owner),
      409,
      "invalid_state",
    );
  });
});

// ---------------------------------------------------------------------------

describe("Admin page (/admin, Cloudflare Access)", () => {
  let api: Api;
  let owner: string;
  let customer: string;
  let sign: (claims: {
    email?: string;
    aud?: string;
    iss?: string;
    key?: CryptoKey;
  }) => Promise<string>;

  beforeAll(async () => {
    const good = await generateKeyPair("RS256");
    const bad = await generateKeyPair("RS256");
    const jwk = await exportJWK(good.publicKey);
    Object.assign(jwk, { kid: "access-key", alg: "RS256", use: "sig" });
    api = await makeTestApi({
      env: ACCESS_ENV,
      deps: { accessKeys: createLocalJWKSet({ keys: [jwk] }) },
    });
    [owner, customer] = await users(api, "adm-owner", "adm-cust");
    sign = async (o) => {
      const now = Math.floor(Date.now() / 1000);
      return new SignJWT({ email: o.email ?? ADMIN, type: "app" })
        .setProtectedHeader({ alg: "RS256", kid: "access-key" })
        .setIssuer(o.iss ?? `https://${TEAM}`)
        .setAudience(o.aud ?? AUD)
        .setSubject("admin-user")
        .setIssuedAt(now - 10)
        .setExpirationTime(now + 600)
        .sign(o.key ?? good.privateKey);
    };
    // A token signed by the wrong key, to keep `bad` used.
    badToken = await sign({ key: bad.privateKey });
  });
  let badToken: string;

  const asAdmin = async (
    method: string,
    path: string,
    jwt: string | null,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    api.call(method, path, null, body, {
      ...(jwt ? { "Cf-Access-Jwt-Assertion": jwt } : {}),
      ...headers,
    });

  it("403 without a header, with a bad signature, wrong audience or issuer, or an email not allowed", async () => {
    await expectError(await asAdmin("GET", "/admin", null), 403, "forbidden");
    await expectError(
      await asAdmin("GET", "/admin/api/businesses", null),
      403,
      "forbidden",
    );
    await expectError(
      await asAdmin("GET", "/admin", "not-a-jwt"),
      403,
      "forbidden",
    );
    await expectError(
      await asAdmin("GET", "/admin", badToken),
      403,
      "forbidden",
    );
    await expectError(
      await asAdmin("GET", "/admin", await sign({ aud: "other-app" })),
      403,
      "forbidden",
    );
    await expectError(
      await asAdmin(
        "GET",
        "/admin",
        await sign({ iss: "https://evil.cloudflareaccess.com" }),
      ),
      403,
      "forbidden",
    );
    await expectError(
      await asAdmin(
        "GET",
        "/admin",
        await sign({ email: "someone@example.com" }),
      ),
      403,
      "forbidden",
    );
    // Unknown /admin paths are closed too, not 404.
    await expectError(
      await asAdmin("GET", "/admin/nope", null),
      403,
      "forbidden",
    );
  });

  it("403 for everyone while Access is not configured", async () => {
    const bare = await makeTestApi({
      deps: { accessKeys: createLocalJWKSet({ keys: [] }) },
    });
    const res = await bare.call("GET", "/admin", null, undefined, {
      "Cf-Access-Jwt-Assertion": await sign({}),
    });
    await expectError(res, 403, "forbidden");
  });

  it("an admin gets the page (no-store, CSP with a nonce)", async () => {
    const res = await asAdmin("GET", "/admin", await sign({}));
    const html = await res.text();
    expect(res.status, html).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    const csp = res.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([a-f0-9]+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    expect(html).toContain(`<script nonce="${nonce}">`);
    expect(html).toContain("QPeer admin");
    expect(html).toContain(ADMIN); // the signed-in admin, lowercased
  });

  it("lists pending first, then rejected, then verified, with owner details", async () => {
    const jwt = await sign({});
    const a = await openBusiness(api, owner);
    const b = await openBusiness(api, owner);
    await approveBusiness(a.biz.id);
    await expectOk(
      await asAdmin("POST", `/admin/api/businesses/${b.biz.id}/reject`, jwt, {
        note: "Wrong address",
      }),
      200,
      AdminBusiness,
    );
    const c = await openBusiness(api, owner);
    const list = await expectOk(
      await asAdmin("GET", "/admin/api/businesses", jwt),
      200,
      AdminBusinessesResponse,
    );
    const order = list.items.map((i) => i.verification);
    const rank = { pending: 0, rejected: 1, verified: 2 };
    expect(order).toEqual([...order].sort((x, y) => rank[x] - rank[y]));
    const row = list.items.find((i) => i.id === c.biz.id);
    expect(row).toMatchObject({
      name: "Pilot Clinic",
      category: "clinic",
      location: JAMMU,
      ownerName: "adm-owner",
      ownerEmail: "adm-owner@example.com",
      queues: 1,
      verification: "pending",
    });
    expect(list.counts.rejected).toBeGreaterThanOrEqual(1);
    expect(list.page).toBe(0);
  });

  it("approve, reject (reason required) and back to pending record the admin; owner sees it", async () => {
    const jwt = await sign({});
    const { biz } = await openBusiness(api, owner);
    const path = (a: string) => `/admin/api/businesses/${biz.id}/${a}`;

    const approved = await expectOk(
      await asAdmin("POST", path("approve"), jwt, {}),
      200,
      AdminBusiness,
    );
    expect(approved).toMatchObject({
      verification: "verified",
      verifiedBy: ADMIN,
      verificationNote: null,
    });
    expect(approved.verifiedAt).toBe(api.clock.t);
    expect(await mapIds(api, customer)).toContain(biz.id);

    await expectError(
      await asAdmin("POST", path("reject"), jwt, {}),
      400,
      "invalid_input",
    );
    await expectError(
      await asAdmin("POST", path("reject"), jwt, { note: "  " }),
      400,
      "invalid_input",
    );
    const rejected = await expectOk(
      await asAdmin("POST", path("reject"), jwt, {
        note: " Photo of the board needed ",
      }),
      200,
      AdminBusiness,
    );
    expect(rejected).toMatchObject({
      verification: "rejected",
      verificationNote: "Photo of the board needed",
    });
    expect(await mapIds(api, customer)).not.toContain(biz.id);
    const ownerView = await expectOk(
      await api.call("GET", `/v1/businesses/${biz.id}`, owner),
      200,
      BusinessView,
    );
    expect(ownerView.verificationNote).toBe("Photo of the board needed");

    const back = await expectOk(
      await asAdmin("POST", path("pending"), jwt, {}),
      200,
      AdminBusiness,
    );
    expect(back.verification).toBe("pending");

    await expectError(
      await asAdmin("POST", "/admin/api/businesses/nope/approve", jwt, {}),
      404,
      "not_found",
    );
  });

  it("actions need JSON from the same origin", async () => {
    const jwt = await sign({});
    const { biz } = await openBusiness(api, owner);
    const path = `/admin/api/businesses/${biz.id}/approve`;
    // A form post (no JSON content type).
    await expectError(
      await asAdmin("POST", path, jwt, undefined, {
        "Content-Type": "application/x-www-form-urlencoded",
      }),
      403,
      "forbidden",
    );
    await expectError(
      await asAdmin("POST", path, jwt, {}, { Origin: "https://evil.example" }),
      403,
      "forbidden",
    );
    await expectOk(
      await asAdmin("POST", path, jwt, {}, { Origin: "http://localhost" }),
      200,
      AdminBusiness,
    );
  });

  it("sign-ups: totals, newest first, CSV download", async () => {
    const jwt = await sign({});
    const post = (body: unknown, ip: string) =>
      api.call("POST", "/v1/waitlist", null, body, { "CF-Connecting-IP": ip });
    await expectOk(
      await post({ email: "first@example.com" }, "10.9.0.1"),
      200,
      WaitlistResponse,
    );
    api.clock.t += 1000;
    await expectOk(
      await post(
        {
          email: "clinic@example.com",
          isBusiness: true,
          businessName: '=HYPERLINK("x"), "Ltd"',
          businessType: "Clinic",
          city: "Jammu",
          whatsapp: "+91 98765 43210",
        },
        "10.9.0.2",
      ),
      200,
      WaitlistResponse,
    );
    const list = await expectOk(
      await asAdmin("GET", "/admin/api/signups", jwt),
      200,
      AdminSignupsResponse,
    );
    expect(list.totals.all).toBeGreaterThanOrEqual(2);
    expect(list.totals.businesses).toBeGreaterThanOrEqual(1);
    const i = list.items.findIndex((s) => s.email === "clinic@example.com");
    const j = list.items.findIndex((s) => s.email === "first@example.com");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(i).toBeLessThan(j);

    const res = await asAdmin("GET", "/admin/api/signups.csv", jwt);
    const csv = await res.text();
    expect(res.status, csv).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe(
      "email,business,business_name,business_type,city,whatsapp,source,created_at,updated_at",
    );
    const line = lines.find((l) => l.startsWith("clinic@example.com"));
    // Formula cells are defused; quotes doubled; phone numbers kept.
    expect(line).toContain(`"'=HYPERLINK(""x""), ""Ltd"""`);
    expect(line).toContain(",+91 98765 43210,");
  });
});

// ---------------------------------------------------------------------------

describe("Waitlist (POST /v1/waitlist)", () => {
  let api: Api;
  let n = 0;
  /** A fresh IP per test, so the per-IP limit only bites where tested. */
  const ip = () => `10.1.0.${++n}`;
  const row = (email: string) =>
    env.DB.prepare("SELECT * FROM waitlist WHERE email = ?")
      .bind(email)
      .first<Record<string, unknown>>();

  beforeAll(async () => {
    api = await makeTestApi({ env: ACCESS_ENV, rateLimits: "real" });
  });

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    api.call("POST", "/v1/waitlist", null, body, {
      "CF-Connecting-IP": ip(),
      ...headers,
    });

  it("stores a sign-up (email trimmed and lowercased), no token needed", async () => {
    await expectOk(
      await post({
        email: "  Asha@Example.COM ",
        city: "Jammu",
        source: "home",
      }),
      200,
      WaitlistResponse,
    );
    expect(await row("asha@example.com")).toMatchObject({
      is_business: 0,
      city: "Jammu",
      source: "home",
      business_name: null,
    });
  });

  it("a second sign-up updates the row and answers the same", async () => {
    await post({
      email: "upsert@example.com",
      city: "Jammu",
      whatsapp: "9876543210",
    });
    const first = await row("upsert@example.com");
    api.clock.t += 5000;
    const again = await expectOk(
      await post({
        email: "UPSERT@example.com",
        isBusiness: true,
        businessName: "Upsert Labs",
        businessType: "Lab",
      }),
      200,
      WaitlistResponse,
    );
    expect(again).toEqual({ ok: true });
    const r = await row("upsert@example.com");
    expect(r).toMatchObject({
      id: first?.id,
      is_business: 1,
      business_name: "Upsert Labs",
      business_type: "Lab",
      city: "Jammu", // kept: not sent again
      whatsapp: "9876543210",
      created_at: first?.created_at,
      updated_at: api.clock.t,
    });
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM waitlist WHERE email = 'upsert@example.com'",
    ).first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it("a filled honeypot answers 200 and stores nothing", async () => {
    const res = await post({
      email: "bot@example.com",
      website: "http://spam.example",
    });
    expect(await expectOk(res, 200, WaitlistResponse)).toEqual({ ok: true });
    expect(await row("bot@example.com")).toBeNull();
  });

  it("bad input is 400 invalid_input", async () => {
    for (const body of [
      { email: "not-an-email" },
      { email: "" },
      {},
      { email: `${"x".repeat(250)}@example.com` },
      { email: "ok@example.com", whatsapp: "call me" },
      { email: "ok@example.com", city: "x".repeat(61) },
    ]) {
      await expectError(await post(body), 400, "invalid_input");
    }
    await expectError(await post("not json"), 400, "invalid_input");
  });

  it("CORS: preflight and answers allow listed origins only (exact or one-label wildcard)", async () => {
    const preflight = (origin: string) =>
      api.app.fetch(
        new Request("http://localhost/v1/waitlist", {
          method: "OPTIONS",
          headers: {
            Origin: origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
          },
        }),
        { ...env, ...ACCESS_ENV },
      );
    const ok = await preflight("https://qpeer.in");
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(
      "https://qpeer.in",
    );
    expect(ok.headers.get("access-control-allow-methods")).toBe(
      "POST, OPTIONS",
    );
    expect(ok.headers.get("access-control-allow-headers")).toBe("Content-Type");

    const preview = await preflight("https://abc123.qpeer-site.pages.dev");
    expect(preview.headers.get("access-control-allow-origin")).toBe(
      "https://abc123.qpeer-site.pages.dev",
    );

    for (const bad of [
      "https://evil.example",
      "https://other.pages.dev", // `*.pages.dev` is too broad: ignored
      "https://a.b.qpeer-site.pages.dev",
      "http://qpeer.in",
    ]) {
      const r = await preflight(bad);
      expect(r.headers.get("access-control-allow-origin"), bad).toBeNull();
    }

    const res = await post(
      { email: "cors@example.com" },
      { Origin: "https://qpeer.in" },
    );
    expect(res.headers.get("access-control-allow-origin")).toBe(
      "https://qpeer.in",
    );
    const badRes = await post(
      { email: "nope" },
      { Origin: "https://qpeer.in" },
    );
    expect(badRes.status).toBe(400);
    expect(badRes.headers.get("access-control-allow-origin")).toBe(
      "https://qpeer.in",
    );
  });

  it("originAllowed ignores empty lists and bare wildcards", () => {
    expect(originAllowed("https://qpeer.in", "")).toBe(false);
    expect(originAllowed("https://qpeer.in", undefined)).toBe(false);
    expect(originAllowed("https://qpeer.in", "*")).toBe(false);
    expect(originAllowed(undefined, "https://qpeer.in")).toBe(false);
    expect(originAllowed("https://qpeer.in", "https://qpeer.in/")).toBe(true);
  });

  it("5 sign-ups per IP per hour, then 429 rate_limited with retryAt", async () => {
    const same = { "CF-Connecting-IP": "10.2.0.1" };
    const start = Math.floor(api.clock.t / (60 * MIN)) * 60 * MIN;
    for (let i = 0; i < RATE_LIMITS.waitlistIp.max; i++) {
      await expectOk(
        await post({ email: `burst${i}@example.com` }, same),
        200,
        WaitlistResponse,
      );
    }
    const err = await expectError(
      await post({ email: "burst-late@example.com" }, same),
      429,
      "rate_limited",
    );
    expect(RateLimitDetails.parse(err.details).retryAt).toBe(start + 60 * MIN);
    expect(await row("burst-late@example.com")).toBeNull();
    // Another IP is not affected; the next hour starts over.
    await expectOk(
      await post({ email: "elsewhere@example.com" }),
      200,
      WaitlistResponse,
    );
    api.clock.t = start + 60 * MIN;
    await expectOk(
      await post({ email: "burst-late@example.com" }, same),
      200,
      WaitlistResponse,
    );
  });
});

// ---------------------------------------------------------------------------

describe("Rate limits (NFR-11)", () => {
  let api: Api;

  beforeAll(async () => {
    api = await makeTestApi({ rateLimits: "real" });
  });

  it("join: 10 tries per user per queue per minute, then 429 with retryAt; the next minute is open", async () => {
    const [owner, customer] = await users(api, "rl-owner", "rl-cust");
    const { queue } = await openBusiness(api, owner);
    const join = () =>
      api.call("POST", `/v1/queues/${queue.id}/join`, customer, NEAR);
    const minute = Math.floor(api.clock.t / MIN) * MIN;
    await expectOk(await join(), 201, TokenView);
    for (let i = 1; i < RATE_LIMITS.joinUser.max; i++) {
      await expectError(await join(), 409, "already_in_queue");
    }
    const err = await expectError(await join(), 429, "rate_limited");
    expect(RateLimitDetails.parse(err.details).retryAt).toBe(minute + MIN);
    // Claim on the same queue shares the count.
    await expectError(
      await api.call("POST", `/v1/queues/${queue.id}/claim`, customer, {
        checkCode: "ABCD",
      }),
      429,
      "rate_limited",
    );
    api.clock.t = minute + MIN;
    await expectError(await join(), 409, "already_in_queue");
  });

  it("join: 30 per IP per minute across users", async () => {
    const [owner] = await users(api, "rl-ip-owner");
    const { queue } = await openBusiness(api, owner);
    api.clock.t = Math.floor(api.clock.t / MIN) * MIN + MIN; // a fresh minute
    const ipHeader = { "CF-Connecting-IP": "203.0.113.7" };
    const toks = await users(
      api,
      ...Array.from(
        { length: RATE_LIMITS.joinIp.max + 1 },
        (_, i) => `rl-ip-${i}`,
      ),
    );
    for (const t of toks.slice(0, RATE_LIMITS.joinIp.max)) {
      await expectOk(
        await api.call(
          "POST",
          `/v1/queues/${queue.id}/join`,
          t,
          NEAR,
          ipHeader,
        ),
        201,
        TokenView,
      );
    }
    await expectError(
      await api.call(
        "POST",
        `/v1/queues/${queue.id}/join`,
        toks[RATE_LIMITS.joinIp.max],
        NEAR,
        ipHeader,
      ),
      429,
      "rate_limited",
    );
    // Same user, another IP: fine.
    await expectOk(
      await api.call(
        "POST",
        `/v1/queues/${queue.id}/join`,
        toks[RATE_LIMITS.joinIp.max],
        NEAR,
        { "CF-Connecting-IP": "203.0.113.8" },
      ),
      201,
      TokenView,
    );
  });

  it("business create: 3 per user per day; invalid bodies don't count", async () => {
    const [owner, second] = await users(api, "rl-biz-owner", "rl-biz-second");
    const create = (tok: string) =>
      api.call("POST", "/v1/businesses", tok, {
        name: "Limit Clinic",
        category: "clinic",
      });
    await expectError(
      await api.call("POST", "/v1/businesses", owner, { name: "x" }),
      400,
      "invalid_input",
    );
    for (let i = 0; i < RATE_LIMITS.businessCreate.max; i++) {
      await expectOk(await create(owner), 201, BusinessView);
    }
    const err = await expectError(await create(owner), 429, "rate_limited");
    expect(RateLimitDetails.parse(err.details).retryAt).toBeGreaterThan(
      api.clock.t,
    );
    await expectOk(await create(second), 201, BusinessView);
    api.clock.t += 24 * 60 * MIN;
    await expectOk(await create(owner), 201, BusinessView);
  });

  it("queue create: 10 per business per day", async () => {
    const [owner] = await users(api, "rl-q-owner");
    const biz = await expectOk(
      await api.call("POST", "/v1/businesses", owner, {
        name: "Queue Limit",
        category: "lab",
      }),
      201,
      BusinessView,
    );
    const create = (i: number) =>
      api.call("POST", `/v1/businesses/${biz.id}/queues`, owner, {
        name: `Q${i}`,
      });
    const made: QueueView[] = [];
    for (let i = 0; i < RATE_LIMITS.queueCreate.max; i++) {
      made.push(await expectOk(await create(i), 201, QueueView));
    }
    // Archive one so the active-queue cap (10) is not what stops the 11th.
    await api.call("POST", `/v1/queues/${made[0].id}/archive`, owner);
    await expectError(await create(99), 429, "rate_limited");
  });

  it("device registration: 20 per user per hour", async () => {
    const [user] = await users(api, "rl-dev");
    const reg = (i: number) =>
      api.call("POST", "/v1/me/devices", user, {
        expoPushToken: `ExponentPushToken[rl-${i}]`,
        platform: "android",
      });
    for (let i = 0; i < RATE_LIMITS.deviceRegister.max; i++) {
      expect((await reg(i)).status).toBe(200);
    }
    await expectError(await reg(99), 429, "rate_limited");
  });

  it("the cron drops counters whose window ended", async () => {
    const { pruneRateLimits } = await import("../src/lib/rate-limit");
    const before = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM rate_limits",
    ).first<{ n: number }>();
    expect(before?.n).toBeGreaterThan(0);
    await pruneRateLimits(env.DB, api.clock.t + 2 * 24 * 60 * MIN);
    const after = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM rate_limits",
    ).first<{ n: number }>();
    expect(after?.n).toBe(0);
  });
});
