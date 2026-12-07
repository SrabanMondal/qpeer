import { WaitlistBody, type WaitlistResponse } from "@qpeer/shared";
import { type Context, Hono } from "hono";
import type { AppEnv } from "../../env";
import { enforce, ipCheck } from "../../lib/rate-limit";
import { parseBody } from "../../lib/validate";
import { upsertWaitlist } from "./service";

/**
 * Is `origin` allowed by `WAITLIST_ORIGINS`? Entries are exact origins
 * (`https://qpeer.in`) or one-label wildcards (`https://*.qpeer.pages.dev`
 * matches the project's preview deployments). The part after `*.` needs
 * at least three labels (`*.qpeer.pages.dev`, never `*.pages.dev`), so
 * another Pages project can never post here. `*` alone is ignored.
 */
export function originAllowed(
  origin: string | undefined,
  list: string | undefined,
): boolean {
  if (!origin || !list) return false;
  const o = origin.trim().toLowerCase();
  for (const raw of list.split(",")) {
    const entry = raw.trim().toLowerCase().replace(/\/+$/, "");
    if (!entry || entry === "*") continue;
    const star = entry.indexOf("://*.");
    if (star === -1) {
      if (entry === o) return true;
      continue;
    }
    const scheme = entry.slice(0, star + 3);
    const suffix = entry.slice(star + 4); // ".qpeer.pages.dev"
    if (suffix.split(".").length < 4) continue; // "", "qpeer", "pages", "dev"
    if (!o.startsWith(scheme) || !o.endsWith(suffix)) continue;
    const label = o.slice(scheme.length, o.length - suffix.length);
    if (/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label)) return true;
  }
  return false;
}

function corsHeaders(c: Context<AppEnv>): Record<string, string> {
  const origin = c.req.header("Origin");
  const h: Record<string, string> = { Vary: "Origin" };
  if (origin && originAllowed(origin, c.env.WAITLIST_ORIGINS)) {
    h["Access-Control-Allow-Origin"] = origin;
  }
  return h;
}

/**
 * Pilot (2026-12-07): sign-ups from the product page on Cloudflare Pages.
 * Public (no token), CORS for `WAITLIST_ORIGINS` only, POST and OPTIONS.
 * Always `{ ok: true }` on valid input, so the answer never tells whether
 * an email was already on the list; a filled honeypot is answered the same
 * and stored nowhere. 5 sign-ups per IP per hour (NFR-11).
 */
export const waitlistRoutes = new Hono<AppEnv>()
  .options("/waitlist", (c) => {
    const h = corsHeaders(c);
    if (h["Access-Control-Allow-Origin"]) {
      h["Access-Control-Allow-Methods"] = "POST, OPTIONS";
      h["Access-Control-Allow-Headers"] = "Content-Type";
      h["Access-Control-Max-Age"] = "86400";
    }
    return c.body(null, 204, h);
  })
  .post("/waitlist", async (c) => {
    for (const [k, v] of Object.entries(corsHeaders(c))) c.header(k, v);
    const body = await parseBody(c, WaitlistBody);
    if (body.website?.trim()) {
      return c.json({ ok: true } satisfies WaitlistResponse);
    }
    await enforce(c, [ipCheck(c, "waitlistIp")]);
    await upsertWaitlist(c.env.DB, body, c.get("clock").now());
    return c.json({ ok: true } satisfies WaitlistResponse);
  });
