import {
  AdminAutoNextBody,
  AdminChangesReviewedBody,
  AdminRejectBody,
  CreateBleReceiverBody,
  CreateCrowdCounterBody,
} from "@qpeer/shared";
import { type Context, Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { db } from "../../db/client";
import type { AppEnv, Bindings } from "../../env";
import { AppError } from "../../lib/errors";
import { parseBody, parseQuery } from "../../lib/validate";
import { requireAdmin } from "../../middleware/admin-auth";
import type { KeySource } from "../../middleware/auth";
import * as ble from "../ble/service";
import { updateQueue } from "../business/service";
import * as crowd from "../crowd/service";
import {
  type AdminWebConfig,
  adminPage,
  FONT_CSS_ORIGIN,
  MAP_EMBED_ORIGIN,
} from "./page";
import * as service from "./service";

const PageQuery = z.object({
  page: z.coerce.number().int().min(0).max(10_000).default(0),
});

/**
 * The businesses list may keep one approval state (`status`), or `decided`
 * (approved and rejected: the page's folded "All businesses" section).
 */
const BusinessesQuery = PageQuery.extend({
  status: z.enum(["pending", "verified", "rejected", "decided"]).optional(),
});

/** A bare host name (optionally with a port), safe to put in the CSP. */
const HOST =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/;

/**
 * The page's Firebase web config from the Worker vars, or null when admin
 * sign-in is not configured (no API key, no project, or a bad auth domain).
 * None of it is secret: Firebase web config is public by design.
 */
export function adminWebConfig(
  env: Pick<
    Bindings,
    | "FIREBASE_PROJECT_ID"
    | "ADMIN_FIREBASE_API_KEY"
    | "ADMIN_FIREBASE_AUTH_DOMAIN"
    | "ADMIN_FIREBASE_APP_ID"
  >,
): AdminWebConfig | null {
  const apiKey = env.ADMIN_FIREBASE_API_KEY?.trim() ?? "";
  const projectId = env.FIREBASE_PROJECT_ID?.trim() ?? "";
  if (!apiKey || !projectId) return null;
  const authDomain = (
    env.ADMIN_FIREBASE_AUTH_DOMAIN?.trim() || `${projectId}.firebaseapp.com`
  )
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
  if (!HOST.test(authDomain)) return null;
  const appId = env.ADMIN_FIREBASE_APP_ID?.trim();
  return { apiKey, authDomain, projectId, ...(appId ? { appId } : {}) };
}

/**
 * CSP of the page. The page's own module script carries the nonce; the
 * Firebase SDK modules come from www.gstatic.com, and the Auth SDK's
 * popup/redirect flow loads Google's gapi loader from apis.google.com and
 * frames `https://<authDomain>/__/auth/iframe`. The sign-in window itself is
 * a popup (or a redirect), so accounts.google.com is never framed. Token
 * calls go to identitytoolkit, securetoken and www.googleapis.com.
 * Fonts (Mukta, Fraunces) come from Google Fonts; the app icon is a data
 * URI; a business's pin shows in an OpenStreetMap embed (no key needed).
 */
function pageCsp(nonce: string, cfg: AdminWebConfig | null): string {
  const fonts = `style-src 'nonce-${nonce}' ${FONT_CSS_ORIGIN}; font-src https://fonts.gstatic.com`;
  if (!cfg) {
    return `default-src 'none'; ${fonts}; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  }
  return [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' https://www.gstatic.com https://apis.google.com`,
    fonts,
    "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com",
    `frame-src https://${cfg.authDomain} ${MAP_EMBED_ORIGIN}`,
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function servePage(c: Context<AppEnv>) {
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const cfg = adminWebConfig(c.env);
  c.header("Content-Security-Policy", pageCsp(nonce, cfg));
  return c.html(adminPage(nonce, cfg));
}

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
 * /admin (pilot; Google sign-in since 2026-12-08): business approval and
 * waitlist sign-ups. `GET /admin` is a static shell with no data; it signs
 * in with Google through the Firebase Web SDK. Every `/admin/api/*` request
 * needs the Firebase ID token of a Google-signed-in `ADMIN_EMAILS` address
 * (`requireAdmin`); actions record that email.
 */
export function adminRoutes(opts: { firebaseKeys?: KeySource } = {}) {
  return (
    new Hono<AppEnv>()
      .use("*", async (c, next) => {
        await next();
        c.header("Cache-Control", "no-store");
        c.header("X-Frame-Options", "DENY");
        c.header("Referrer-Policy", "no-referrer");
        c.header("X-Content-Type-Options", "nosniff");
      })
      .get("/", servePage)
      .use("/api/*", requireAdmin({ firebaseKeys: opts.firebaseKeys }))
      .get("/api/businesses", async (c) => {
        const q = parseQuery(c, BusinessesQuery);
        return c.json(await service.listBusinesses(c.env.DB, q.page, q.status));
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
      .post(
        "/api/businesses/:id/changes/reviewed",
        sameOriginJson,
        async (c) => {
          const body = await parseBody(c, AdminChangesReviewedBody);
          return c.json(
            await service.markChangesReviewed(
              c.env.DB,
              c.req.param("id"),
              body.until,
              c.get("adminEmail") ?? "",
              c.get("clock").now(),
            ),
          );
        },
      )
      // Crowd counter (demo, 2026-12-09): a business's counters; the token
      // of a new one is in the create answer only.
      .get("/api/businesses/:id/crowd-counters", async (c) =>
        c.json(await crowd.listCounters(c.env.DB, c.req.param("id"))),
      )
      .post("/api/businesses/:id/crowd-counters", sameOriginJson, async (c) => {
        const body = await parseBody(c, CreateCrowdCounterBody);
        return c.json(
          await crowd.createCounter(
            c.env.DB,
            c.req.param("id"),
            body,
            c.get("clock").now(),
          ),
          201,
        );
      })
      .post(
        "/api/businesses/:id/crowd-counters/:counterId/revoke",
        sameOriginJson,
        async (c) =>
          c.json(
            await crowd.revokeCounter(
              c.env.DB,
              c.req.param("id"),
              c.req.param("counterId"),
              c.get("clock").now(),
            ),
          ),
      )
      // Bluetooth gate (demo, 2026-12-14): a business's receivers (one per
      // queue's door); the token of a new one is in the create answer only.
      .get("/api/businesses/:id/ble-receivers", async (c) =>
        c.json(await ble.listReceivers(c.env.DB, c.req.param("id"))),
      )
      .post("/api/businesses/:id/ble-receivers", sameOriginJson, async (c) => {
        const body = await parseBody(c, CreateBleReceiverBody);
        return c.json(
          await ble.createReceiver(
            c.env.DB,
            c.req.param("id"),
            body,
            c.get("clock").now(),
          ),
          201,
        );
      })
      .post(
        "/api/businesses/:id/ble-receivers/:receiverId/revoke",
        sameOriginJson,
        async (c) =>
          c.json(
            await ble.revokeReceiver(
              c.env.DB,
              c.req.param("id"),
              c.req.param("receiverId"),
              c.get("clock").now(),
            ),
          ),
      )
      // The queue's `autoNext` (the app has no switch for it yet).
      .post("/api/queues/:id/auto-next", sameOriginJson, async (c) => {
        const body = await parseBody(c, AdminAutoNextBody);
        const q = await updateQueue(
          { db: db(c.env.DB), env: c.env, now: c.get("clock").now() },
          c.req.param("id"),
          { settings: { autoNext: body.autoNext } },
        );
        return c.json({ queueId: q.id, autoNext: body.autoNext });
      })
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
      })
  );
}
