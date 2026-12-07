import { AdminRejectBody } from "@qpeer/shared";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import type { AppEnv } from "../../env";
import { AppError } from "../../lib/errors";
import { parseBody, parseQuery } from "../../lib/validate";
import { requireAdmin } from "../../middleware/access";
import type { KeySource } from "../../middleware/auth";
import { adminPage } from "./page";
import * as service from "./service";

const PageQuery = z.object({
  page: z.coerce.number().int().min(0).max(10_000).default(0),
});

/**
 * Admin actions must come from the page itself: JSON (a cross-site form
 * can't send it without a CORS preflight, which /admin never answers) and,
 * when the browser names one, the same origin.
 */
const sameOriginJson = createMiddleware<AppEnv>(async (c, next) => {
  const type = c.req.header("Content-Type") ?? "";
  const origin = c.req.header("Origin");
  if (
    !type.toLowerCase().startsWith("application/json") ||
    (origin && origin !== new URL(c.req.url).origin)
  ) {
    throw new AppError(403, "forbidden", "Not allowed");
  }
  await next();
});

/**
 * /admin (pilot, owner 2026-12-07): business approval and waitlist sign-ups.
 * Every request needs a valid Cloudflare Access JWT of an `ADMIN_EMAILS`
 * address (`requireAdmin`); actions record that email. Not rate-limited.
 */
export function adminRoutes(opts: { keys?: KeySource } = {}) {
  return new Hono<AppEnv>()
    .use("*", requireAdmin(opts.keys))
    .use("*", async (c, next) => {
      await next();
      c.header("Cache-Control", "no-store");
      c.header("X-Frame-Options", "DENY");
      c.header("Referrer-Policy", "no-referrer");
      c.header("X-Content-Type-Options", "nosniff");
    })
    .get("/", (c) => {
      const nonce = crypto.randomUUID().replace(/-/g, "");
      c.header(
        "Content-Security-Policy",
        `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      );
      return c.html(adminPage(nonce, c.get("adminEmail") ?? ""));
    })
    .get("/api/businesses", async (c) => {
      const q = parseQuery(c, PageQuery);
      return c.json(await service.listBusinesses(c.env.DB, q.page));
    })
    .post("/api/businesses/:id/approve", sameOriginJson, async (c) =>
      c.json(
        await service.setVerification(
          c.env.DB,
          c.req.param("id"),
          "verified",
          c.get("adminEmail") ?? "",
          c.get("clock").now(),
        ),
      ),
    )
    .post("/api/businesses/:id/reject", sameOriginJson, async (c) => {
      const body = await parseBody(c, AdminRejectBody);
      return c.json(
        await service.setVerification(
          c.env.DB,
          c.req.param("id"),
          "rejected",
          c.get("adminEmail") ?? "",
          c.get("clock").now(),
          body.note,
        ),
      );
    })
    .post("/api/businesses/:id/pending", sameOriginJson, async (c) =>
      c.json(
        await service.setVerification(
          c.env.DB,
          c.req.param("id"),
          "pending",
          c.get("adminEmail") ?? "",
          c.get("clock").now(),
        ),
      ),
    )
    .get("/api/signups", async (c) => {
      const q = parseQuery(c, PageQuery);
      return c.json(await service.listSignups(c.env.DB, q.page));
    })
    .get("/api/signups.csv", async (c) => {
      const csv = await service.signupsCsv(c.env.DB);
      const day = new Date(c.get("clock").now()).toISOString().slice(0, 10);
      c.header("Content-Type", "text/csv; charset=utf-8");
      c.header(
        "Content-Disposition",
        `attachment; filename="qpeer-signups-${day}.csv"`,
      );
      return c.body(csv);
    });
}
