import { env } from "cloudflare:workers";
import { type ErrorCode, ErrorResponse } from "@qpeer/shared";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { expect } from "vitest";
import type { z } from "zod";
import { createApp } from "../src/app";
import { RATE_LIMITS, type RateLimits } from "../src/lib/rate-limit";
import { makeFirebaseVerifier } from "../src/middleware/auth";

export const TEST_PROJECT_ID = "test-firebase-project";

/** A clock tests can move: `clock.t += 1000`. */
export class TestClock {
  constructor(public t = Date.UTC(2026, 9, 15, 4, 30)) {}
  now() {
    return this.t;
  }
}

export interface TokenOptions {
  sub: string;
  anonymous?: boolean;
  name?: string | null;
  email?: string | null;
  /** `firebase.sign_in_provider` (default "google.com", or "anonymous"). */
  provider?: string;
  /** Adds the `email_verified` claim. */
  emailVerified?: boolean;
}

/**
 * NFR-11 limits far above anything a test does, so tests that are not about
 * rate limits never hit one (the counters still run).
 */
export const NO_LIMITS = Object.fromEntries(
  Object.entries(RATE_LIMITS).map(([k, v]) => [k, { ...v, max: 1_000_000 }]),
) as RateLimits;

/** App wired to a local RS256 key and a controllable clock, plus request helpers. */
export async function makeTestApi(
  opts: {
    env?: Record<string, string>;
    /** Real NFR-11 limits (default: `NO_LIMITS`), or overrides. */
    rateLimits?: Partial<RateLimits> | "real";
    /**
     * Pass the local key as `firebaseKeys` (and set `FIREBASE_PROJECT_ID`
     * to the test project) instead of replacing the verifier, so the
     * environment-selected verifiers and the /admin gate run as deployed.
     */
    firebaseKeys?: boolean;
  } = {},
) {
  // Extra bindings (e.g. a throwaway TICKET_SIGNING_KEY) on top of the test env.
  const bindings = {
    ...env,
    ...(opts.firebaseKeys ? { FIREBASE_PROJECT_ID: TEST_PROJECT_ID } : {}),
    ...opts.env,
  };
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  Object.assign(jwk, { kid: "test-key-id", alg: "RS256", use: "sig" });
  const keys = createLocalJWKSet({ keys: [jwk] });
  const clock = new TestClock();
  const app = createApp({
    ...(opts.firebaseKeys
      ? { firebaseKeys: keys }
      : { verifier: makeFirebaseVerifier(TEST_PROJECT_ID, keys) }),
    clock,
    rateLimits:
      opts.rateLimits === "real"
        ? undefined
        : { ...NO_LIMITS, ...opts.rateLimits },
  });

  async function token(o: TokenOptions): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      auth_time: now - 60,
      firebase: {
        sign_in_provider:
          o.provider ?? (o.anonymous ? "anonymous" : "google.com"),
      },
      email: o.anonymous ? null : (o.email ?? `${o.sub}@example.com`),
      name: o.anonymous ? null : o.name === undefined ? o.sub : o.name,
      ...(o.emailVerified === undefined
        ? {}
        : { email_verified: o.emailVerified }),
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key-id" })
      .setSubject(o.sub)
      .setIssuer(`https://securetoken.google.com/${TEST_PROJECT_ID}`)
      .setAudience(TEST_PROJECT_ID)
      .setIssuedAt(now - 60)
      .setExpirationTime(now + 3600)
      .sign(privateKey);
  }

  async function call(
    method: string,
    path: string,
    tok: string | null,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const headers: Record<string, string> = { ...extraHeaders };
    if (tok) headers.Authorization = `Bearer ${tok}`;
    let payload: string | undefined;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = typeof body === "string" ? body : JSON.stringify(body);
    }
    return app.fetch(
      new Request(`http://localhost${path}`, {
        method,
        headers,
        body: payload,
      }),
      bindings,
    );
  }

  return { app, clock, token, call, privateKey };
}

/**
 * Pilot: approve a business the way the admin page does (new businesses
 * start `pending` and stay off the map until then).
 */
export async function approveBusiness(id: string): Promise<void> {
  await env.DB.prepare(
    "UPDATE businesses SET verification = 'verified', verified_at = 0, verified_by = 'test' WHERE id = ?",
  )
    .bind(id)
    .run();
}

/** Asserts status and parses the body with its shared schema (contract check). */
export async function expectOk<S extends z.ZodTypeAny>(
  res: Response,
  status: number,
  schema: S,
): Promise<z.output<S>> {
  const raw = await res.text();
  expect(res.status, raw).toBe(status);
  return schema.parse(JSON.parse(raw));
}

/** Asserts an error status/code; the body must parse with `ErrorResponse` and carry the request id. */
export async function expectError(
  res: Response,
  status: number,
  code: ErrorCode,
): Promise<ErrorResponse> {
  const raw = await res.text();
  expect(res.status, raw).toBe(status);
  const body = ErrorResponse.parse(JSON.parse(raw));
  expect(body.error).toBe(code);
  expect(body.requestId).toBeTruthy();
  expect(body.requestId).toBe(res.headers.get("x-request-id"));
  return body;
}
