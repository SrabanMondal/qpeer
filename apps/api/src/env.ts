import type { BusinessRole, ErrorCode } from "@qpeer/shared";
import type { User } from "./db/schema";
import type { RateLimits } from "./lib/rate-limit";
import type { Clock } from "./lib/time";
import type { QueueDO } from "./queue/queue-do";

export interface Bindings {
  DB: D1Database;
  QUEUE: DurableObjectNamespace<QueueDO>;
  FIREBASE_PROJECT_ID: string;
  /**
   * `local` | `dev` | `demo` | `loadtest` | `production` (wrangler.jsonc).
   * Every test-only feature checks an allow-list of names (dev routes:
   * local/dev; demo key + routes: local/dev/demo; load-test key, routes and
   * recorded pushes: loadtest; DO test clock: local), so `production` and
   * any unknown name get none of them (test/production.test.ts).
   */
  ENVIRONMENT: string;
  /** Optional secret, only if Expo push security is enabled (§17). */
  EXPO_ACCESS_TOKEN?: string;
  /**
   * Public JWK set of the load-test signing key (secret, `loadtest` env only).
   * Ignored unless `ENVIRONMENT` is exactly `loadtest` (see middleware/auth.ts).
   */
  LOADTEST_JWKS?: string;
  /**
   * Step 5: public JWK set of the demo simulator key (secret, `demo`/`dev`).
   * Ignored unless `ENVIRONMENT` is `demo`, `dev` or `local` (demo-auth.ts).
   */
  DEMO_JWKS?: string;
  /**
   * C3: Ed25519 private JWK (secret) that signs offline tickets. Optional:
   * without it no ticket is signed (local, tests) and nothing breaks.
   */
  TICKET_SIGNING_KEY?: string;
  /** C3: extra public JWK set accepted during a key rotation (var, optional). */
  TICKET_PUBLIC_KEYS?: string;
  /**
   * Step 4 Razorpay (test mode). All three are Worker secrets (`.dev.vars`
   * locally); the key id is returned to the app in order responses, never
   * bundled. Missing → payment routes answer 500 with a clear log line.
   */
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  /**
   * Pilot (2026-12-07): "true" takes payments; anything else (production:
   * "false") refuses every new order with 403 `payments_off`. Paid tickets,
   * refunds and webhooks keep working either way.
   */
  PAYMENTS_ENABLED?: string;
  /**
   * /admin Google sign-in (2026-12-08): the Firebase web app's `apiKey`
   * (var, not secret; empty → the page says sign-in is not configured).
   */
  ADMIN_FIREBASE_API_KEY?: string;
  /** Firebase `authDomain` (var; empty → `<FIREBASE_PROJECT_ID>.firebaseapp.com`). */
  ADMIN_FIREBASE_AUTH_DOMAIN?: string;
  /** Firebase web `appId` (var, optional). */
  ADMIN_FIREBASE_APP_ID?: string;
  /** Comma list of Google emails allowed on /admin (secret; empty = nobody). */
  ADMIN_EMAILS?: string;
  /** Comma list of origins allowed to POST /v1/waitlist (`https://*.x.pages.dev` allowed). */
  WAITLIST_ORIGINS?: string;
}

export type AuthSource = "firebase" | "loadtest" | "demo";

/** Set by `requireBusinessRole` once the caller's membership is confirmed. */
export interface Membership {
  businessId: string;
  role: BusinessRole;
}

export interface AppEnv {
  Bindings: Bindings;
  Variables: {
    requestId: string;
    clock: Clock;
    userId?: string;
    user?: User;
    /** Which verifier accepted the caller's token. */
    authSource?: AuthSource;
    membership?: Membership;
    errorCode?: ErrorCode;
    /** NFR-11 limits for this app (tests may raise them). */
    rateLimits: RateLimits;
    /** /admin/api: the verified admin's Google email (lowercased). */
    adminEmail?: string;
  };
}
