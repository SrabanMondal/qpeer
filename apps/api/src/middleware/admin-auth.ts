import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import { AppError } from "../lib/errors";
import { clientIp, hit, peek, rateLimited } from "../lib/rate-limit";
import {
  type KeySource,
  makeFirebaseVerifier,
  type VerifiedUser,
} from "./auth";

/**
 * /admin/api is for Google sign-in through the app's own Firebase project
 * (owner 2026-12-08; replaces Cloudflare Access). The page signs in with
 * the Firebase Web SDK and sends the ID token as `Authorization: Bearer`.
 * The Worker checks it with the Firebase verifier the app API uses
 * (issuer and audience = `FIREBASE_PROJECT_ID`, Google's signing keys),
 * then requires: provider `google.com`, `email_verified === true`, and the
 * lowercased email in the `ADMIN_EMAILS` secret.
 *
 * Only the Firebase verifier is used: never the demo or load-test one, in
 * any environment, so their tokens fail the issuer check. Anonymous and
 * phone sign-ins fail the provider check. Every failure is 403 with no
 * detail. Failures are counted per IP (`adminAuthIp`); over the limit the
 * IP gets 429 until the window ends, without its token being checked.
 */

/** Admin emails from the comma list, trimmed and lowercased. */
export function adminEmails(list: string | undefined): Set<string> {
  return new Set(
    (list ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.length > 0),
  );
}

/** The admin email of a verified token, or null when it is not an admin. */
export function adminEmailOf(
  v: VerifiedUser,
  allowed: Set<string>,
): string | null {
  if ((v.source ?? "firebase") !== "firebase") return null;
  if (v.isAnonymous || v.provider !== "google.com") return null;
  if (v.emailVerified !== true || !v.email) return null;
  const email = v.email.trim().toLowerCase();
  return allowed.has(email) ? email : null;
}

export interface AdminAuthOptions {
  /** Firebase key source (tests sign with a local key). */
  firebaseKeys?: KeySource;
}

const forbidden = () => new AppError(403, "forbidden", "Not allowed");

/** Every /admin/api request: a Google-signed-in admin, else 403. */
export function requireAdmin(opts: AdminAuthOptions = {}) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const limit = c.get("rateLimits").adminAuthIp;
    const ip = clientIp(c);
    const key = ip ? `adminAuthIp:ip:${ip}` : null;
    const now = c.get("clock").now();
    if (key) {
      const state = await peek(c.env.DB, key, limit, now);
      if (!state.allowed) throw rateLimited(state.retryAt);
    }

    const fail = async (): Promise<never> => {
      if (key) await hit(c.env.DB, key, limit, now);
      throw forbidden();
    };

    const header = c.req.header("Authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const allowed = adminEmails(c.env.ADMIN_EMAILS);
    const projectId = c.env.FIREBASE_PROJECT_ID?.trim();
    if (!token || allowed.size === 0 || !projectId) return fail();

    let verified: VerifiedUser;
    try {
      verified = await makeFirebaseVerifier(
        projectId,
        opts.firebaseKeys,
      )(token);
    } catch {
      // Never log the token.
      return fail();
    }
    const email = adminEmailOf(verified, allowed);
    if (!email) return fail();
    c.set("adminEmail", email);
    await next();
  });
}
