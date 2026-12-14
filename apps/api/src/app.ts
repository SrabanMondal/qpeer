import type { HealthResponse, TicketKeysResponse } from "@qpeer/shared";
import { Hono } from "hono";
import type { AppEnv } from "./env";
import { errorBody, onError } from "./lib/errors";
import { RATE_LIMITS, type RateLimits } from "./lib/rate-limit";
import { paymentsEnabled } from "./lib/switches";
import { ticketPublicKeys } from "./lib/ticket-sign";
import { type Clock, systemClock } from "./lib/time";
import {
  authMiddleware,
  type KeySource,
  type TokenVerifier,
} from "./middleware/auth";
import { requestContext } from "./middleware/request-context";
import { adminRoutes } from "./modules/admin/routes";
import { bleRoutes } from "./modules/ble/routes";
import { businessRoutes } from "./modules/business/routes";
import { crowdRoutes } from "./modules/crowd/routes";
import { demoRoutes } from "./modules/demo/routes";
import { devRoutes } from "./modules/dev/routes";
import { identityRoutes } from "./modules/identity/routes";
import { insightsRoutes } from "./modules/insights/routes";
import { loadtestRoutes } from "./modules/loadtest/routes";
import { mapRoutes } from "./modules/map/routes";
import { notificationRoutes } from "./modules/notifications/routes";
import { paymentRoutes, webhookRoutes } from "./modules/payments/routes";
import { queueRoutes } from "./modules/queue/routes";
import { ratingRoutes } from "./modules/ratings/routes";
import { waitlistRoutes } from "./modules/waitlist/routes";

export type { AppEnv } from "./env";

export interface AppDeps {
  /** Token verifier override (tests use a local RS256 key). */
  verifier?: TokenVerifier;
  /** Clock override (tests control time). */
  clock?: Clock;
  /**
   * Firebase key source for the environment-selected verifier (tests only).
   * Unlike `verifier`, this keeps the per-environment selection (loadtest).
   */
  firebaseKeys?: KeySource;
  /** NFR-11 limit overrides (tests raise them; production uses RATE_LIMITS). */
  rateLimits?: Partial<RateLimits>;
}

export function createApp(deps?: AppDeps) {
  const app = new Hono<AppEnv>();
  const limits: RateLimits = { ...RATE_LIMITS, ...deps?.rateLimits };

  app.onError(onError);
  app.notFound((c) => {
    c.set("errorCode", "not_found");
    return c.json(errorBody(c, "not_found", "Not found"), 404);
  });

  app.use("*", requestContext(deps?.clock ?? systemClock));
  app.use("*", async (c, next) => {
    c.set("rateLimits", limits);
    await next();
  });

  // Pilot: the admin page; its API needs a Google-signed-in admin
  // (Firebase verifier only, never the demo/load-test ones, nor `verifier`).
  app.route("/admin", adminRoutes({ firebaseKeys: deps?.firebaseKeys }));

  // Public routes (no token).
  // `serverTime` lets the app measure the phone's clock offset (B9); the
  // app also learns the payments switch here (pilot, 2026-12-07).
  app.get("/v1/health", (c) =>
    c.json({
      ok: true,
      env: c.env.ENVIRONMENT,
      serverTime: c.get("clock").now(),
      paymentsEnabled: paymentsEnabled(c.env),
    } satisfies HealthResponse),
  );

  // Pilot: the product page's waitlist (public, CORS, rate-limited per IP).
  app.route("/v1", waitlistRoutes);

  // C3: public keys that verify offline tickets (public, cacheable).
  app.get("/v1/ticket-keys", async (c) => {
    c.header("Cache-Control", "public, max-age=3600");
    return c.json({
      keys: await ticketPublicKeys(c.env),
    } satisfies TicketKeysResponse);
  });

  // Step 4: Razorpay webhook — public, checked by its signature on the raw body.
  app.route("/v1", webhookRoutes);

  // Crowd counter (demo, 2026-12-09): the counter's own bearer token, not Firebase.
  app.route("/v1", crowdRoutes);
  // Bluetooth gate (demo, 2026-12-14): the receiver's own bearer token.
  app.route("/v1", bleRoutes);

  // Everything else under /v1 needs a valid Firebase ID token.
  app.use(
    "/v1/*",
    authMiddleware({
      verifier: deps?.verifier,
      firebaseKeys: deps?.firebaseKeys,
    }),
  );
  app.route("/v1", identityRoutes);
  app.route("/v1", businessRoutes);
  app.route("/v1", insightsRoutes);
  app.route("/v1", mapRoutes);
  app.route("/v1", queueRoutes);
  app.route("/v1", paymentRoutes);
  app.route("/v1", ratingRoutes);
  app.route("/v1", notificationRoutes);
  app.route("/v1", devRoutes);
  app.route("/v1", demoRoutes);
  app.route("/v1", loadtestRoutes);

  return app;
}
