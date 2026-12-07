import { createMiddleware } from "hono/factory";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AppEnv, Bindings } from "../env";
import { AppError } from "../lib/errors";
import type { KeySource } from "./auth";

/**
 * /admin is protected by Cloudflare Access (pilot, owner 2026-12-07).
 * Access signs every request it lets through with a JWT in the
 * `Cf-Access-Jwt-Assertion` header (RS256, keys at
 * `https://<team domain>/cdn-cgi/access/certs`, issuer
 * `https://<team domain>`, audience = the Access application's AUD tag).
 * The Worker checks it again, so /admin stays closed even if the Access
 * application is missing or misconfigured, and the email claim must be in
 * `ADMIN_EMAILS`. Any failure is 403.
 */

/** "myteam.cloudflareaccess.com" from "https://myteam.cloudflareaccess.com/". */
export function teamHost(domain: string): string {
  return domain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

/** Admin emails from the comma list, trimmed and lowercased. */
export function adminEmails(list: string | undefined): Set<string> {
  return new Set(
    (list ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.length > 0),
  );
}

// One key set per team domain per isolate (jose caches and refreshes keys).
const remoteKeys = new Map<string, KeySource>();

function keysFor(host: string): KeySource {
  let keys = remoteKeys.get(host);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`https://${host}/cdn-cgi/access/certs`));
    remoteKeys.set(host, keys);
  }
  return keys;
}

/**
 * The admin email of a valid Access JWT, or null when the token is not
 * valid for this team and application, or its email is not an admin.
 */
export async function verifyAccessJwt(
  token: string,
  env: Pick<Bindings, "ACCESS_TEAM_DOMAIN" | "ACCESS_AUD" | "ADMIN_EMAILS">,
  keys?: KeySource,
): Promise<string | null> {
  const host = teamHost(env.ACCESS_TEAM_DOMAIN ?? "");
  const aud = env.ACCESS_AUD?.trim() ?? "";
  const allowed = adminEmails(env.ADMIN_EMAILS);
  if (!host || !aud || allowed.size === 0) return null;
  try {
    const { payload } = await jwtVerify(token, keys ?? keysFor(host), {
      issuer: `https://${host}`,
      audience: aud,
      algorithms: ["RS256"],
    });
    const email =
      typeof payload.email === "string" ? payload.email.toLowerCase() : null;
    return email && allowed.has(email) ? email : null;
  } catch {
    return null;
  }
}

const forbidden = () => new AppError(403, "forbidden", "Not allowed");

/** Every /admin request: a valid Access JWT of an admin email, else 403. */
export function requireAdmin(keys?: KeySource) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const token = c.req.header("Cf-Access-Jwt-Assertion")?.trim();
    if (!token) throw forbidden();
    const email = await verifyAccessJwt(token, c.env, keys);
    if (!email) throw forbidden();
    c.set("adminEmail", email);
    await next();
  });
}
