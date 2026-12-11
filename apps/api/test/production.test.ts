import { env } from "cloudflare:workers";
import { HealthResponse, MeResponse } from "@qpeer/shared";
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWK,
  SignJWT,
} from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { paymentsEnabled } from "../src/lib/switches";
import { DEMO_AUDIENCE, DEMO_ISSUER } from "../src/middleware/demo-auth";
import {
  LOADTEST_AUDIENCE,
  LOADTEST_ISSUER,
} from "../src/middleware/loadtest-auth";
import { pushTransport } from "../src/modules/notifications/expo-push";
import { TEST_PROJECT_ID } from "./helpers";

/**
 * Pilot part 2: the `production` Worker (and any environment name the code
 * does not know) is the strictest. Even with the demo and load-test secrets
 * set by mistake, their tokens are refused, and the dev, demo and load-test
 * routes are invisible (404) to a signed-in Firebase user.
 */

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;

let demoKey: KeyPair;
let loadtestKey: KeyPair;
let firebaseKey: KeyPair;
let firebaseJwk: JWK;
let demoJwks: string;
let loadtestJwks: string;

async function jwks(key: KeyPair, kid: string): Promise<string> {
  return JSON.stringify({
    keys: [
      { ...(await exportJWK(key.publicKey)), kid, alg: "RS256", use: "sig" },
    ],
  });
}

beforeAll(async () => {
  demoKey = await generateKeyPair("RS256", { extractable: true });
  loadtestKey = await generateKeyPair("RS256", { extractable: true });
  firebaseKey = await generateKeyPair("RS256");
  demoJwks = await jwks(demoKey, "demo-1");
  loadtestJwks = await jwks(loadtestKey, "lt-1");
  firebaseJwk = {
    ...(await exportJWK(firebaseKey.publicKey)),
    kid: "fb-1",
    alg: "RS256",
    use: "sig",
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function sign(
  key: KeyPair,
  kid: string,
  iss: string,
  aud: string,
  sub: string,
  claims: Record<string, unknown> = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    firebase: { sign_in_provider: "phone" },
    phone_number: "+919000000009",
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid })
    .setSubject(sub)
    .setIssuer(iss)
    .setAudience(aud)
    .setIssuedAt(now - 10)
    .setExpirationTime(now + 3600)
    .sign(key.privateKey);
}

const demoToken = (sub: string) =>
  sign(demoKey, "demo-1", DEMO_ISSUER, DEMO_AUDIENCE, sub);
const loadtestToken = (sub: string) =>
  sign(loadtestKey, "lt-1", LOADTEST_ISSUER, LOADTEST_AUDIENCE, sub);
const firebaseToken = (sub: string, claims: Record<string, unknown> = {}) =>
  sign(
    firebaseKey,
    "fb-1",
    `https://securetoken.google.com/${TEST_PROJECT_ID}`,
    TEST_PROJECT_ID,
    sub,
    {
      auth_time: Math.floor(Date.now() / 1000) - 60,
      firebase: { sign_in_provider: "google.com" },
      phone_number: undefined,
      ...claims,
    },
  );

/** The production vars from wrangler.jsonc, plus both test secrets set by mistake. */
function envFor(environment: string, extra: Partial<Bindings> = {}) {
  return {
    ...env,
    FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
    ENVIRONMENT: environment,
    PAYMENTS_ENABLED: "false",
    ADMIN_FIREBASE_API_KEY: "",
    ADMIN_FIREBASE_AUTH_DOMAIN: "",
    ADMIN_FIREBASE_APP_ID: "",
    WAITLIST_ORIGINS: "",
    DEMO_JWKS: demoJwks,
    LOADTEST_JWKS: loadtestJwks,
    ...extra,
  };
}

async function call(
  environment: string,
  method: string,
  path: string,
  token: string | null,
  extra: Partial<Bindings> = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (method === "POST") headers["Content-Type"] = "application/json";
  return createApp({
    firebaseKeys: createLocalJWKSet({ keys: [firebaseJwk] }),
  }).fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: method === "POST" ? "{}" : undefined,
    }),
    envFor(environment, extra),
  );
}

/** Every dev, demo and load-test route, including the reset and seed ones. */
const TEST_ONLY_ROUTES: readonly [string, string][] = [
  ["GET", "/v1/dev/queue-ping/q-prod-probe"],
  ["POST", "/v1/dev/seed-map"],
  ["POST", "/v1/dev/unseed-map"],
  ["POST", "/v1/demo/seed"],
  ["POST", "/v1/demo/seed/history"],
  ["GET", "/v1/demo/queues"],
  ["POST", "/v1/demo/queues/demo-q/priority-pass"],
  ["POST", "/v1/demo/reset"],
  ["GET", "/v1/loadtest/stats"],
  ["GET", "/v1/loadtest/queues/q/audit"],
  ["POST", "/v1/loadtest/queues/q/priority-pass"],
  ["POST", "/v1/loadtest/reset"],
];

// "production" plus names the code does not know: all default to deny.
// `dev` was a deployed env until 2026-12-10; it is unknown now.
const STRICT = ["production", "prod", "Production", "staging", "dev", ""];

describe("Production is the strictest environment (pilot part 2)", () => {
  it.each(STRICT)(
    "demo and load-test tokens are 401 when ENVIRONMENT=%j, secrets set anyway",
    async (environment) => {
      const demo = await call(
        environment,
        "GET",
        "/v1/me",
        await demoToken(`prod-demo-${environment}`),
      );
      expect(demo.status).toBe(401);
      const lt = await call(
        environment,
        "GET",
        "/v1/me",
        await loadtestToken(`prod-lt-${environment}`),
      );
      expect(lt.status).toBe(401);
    },
  );

  it.each(STRICT)(
    "dev, demo and load-test routes are 404 for a signed-in user when ENVIRONMENT=%j",
    async (environment) => {
      const tok = await firebaseToken(`prod-fb-${environment}`);
      const me = await call(environment, "GET", "/v1/me", tok);
      expect(me.status, await me.clone().text()).toBe(200);
      MeResponse.parse(await me.json());
      for (const [method, path] of TEST_ONLY_ROUTES) {
        const res = await call(environment, method, path, tok);
        expect(res.status, `${method} ${path}`).toBe(404);
      }
    },
  );

  it("control: the same user reaches the dev ping on local, so the 404s are the gate", async () => {
    const tok = await firebaseToken("prod-fb-control");
    const res = await call("local", "GET", "/v1/dev/queue-ping/q-ctrl", tok);
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it("without a token the test-only routes say 401, never what is behind them", async () => {
    for (const [method, path] of TEST_ONLY_ROUTES) {
      const res = await call("production", method, path, null);
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("health says production with payments off; /admin is closed until it is configured", async () => {
    const health = HealthResponse.parse(
      await (await call("production", "GET", "/v1/health", null)).json(),
    );
    expect(health.env).toBe("production");
    expect(health.paymentsEnabled).toBe(false);
    expect(paymentsEnabled({ PAYMENTS_ENABLED: undefined })).toBe(false);
    const page = await call("production", "GET", "/admin", null);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Admin sign-in is not configured");
    // No ADMIN_EMAILS: even a verified Google user is refused.
    const tok = await firebaseToken("prod-admin", {
      email: "boss@example.com",
      email_verified: true,
    });
    const api = await call("production", "GET", "/admin/api/businesses", tok);
    expect(api.status).toBe(403);
  });

  it("demo and load-test tokens never pass the admin gate, even for a listed email", async () => {
    const extra = { ADMIN_EMAILS: "boss@example.com" };
    const claims = {
      firebase: { sign_in_provider: "google.com" },
      email: "boss@example.com",
      email_verified: true,
    };
    for (const environment of ["production", "demo", "loadtest", "local"]) {
      for (const tok of [
        await sign(demoKey, "demo-1", DEMO_ISSUER, DEMO_AUDIENCE, "d", claims),
        await sign(
          loadtestKey,
          "lt-1",
          LOADTEST_ISSUER,
          LOADTEST_AUDIENCE,
          "l",
          claims,
        ),
      ]) {
        const res = await call(
          environment,
          "GET",
          "/admin/api/businesses",
          tok,
          extra,
        );
        expect(res.status, environment).toBe(403);
      }
    }
    // Control: a real Google admin token passes with the same env.
    const ok = await call(
      "production",
      "GET",
      "/admin/api/businesses",
      await firebaseToken("prod-admin-ok", {
        email: "boss@example.com",
        email_verified: true,
      }),
      extra,
    );
    expect(ok.status, await ok.clone().text()).toBe(200);
  });

  it("pushes go to Expo for real on production (only loadtest records them)", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        Response.json({ data: [{ status: "ok", id: "expo-ticket" }] }),
      );
    const tickets = await pushTransport({ ENVIRONMENT: "production" }).send([
      {
        to: "ExponentPushToken[prod-device]",
        title: "t",
        body: "b",
        data: { tokenId: "tok", queueId: "q", kind: "called" as const },
        channelId: "queue-alerts",
        priority: "high" as const,
        sound: "default" as const,
      },
    ]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("exp.host");
    expect(tickets).toEqual([{ status: "ok", id: "expo-ticket" }]);
  });
});
