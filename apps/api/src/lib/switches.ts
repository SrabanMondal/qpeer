import { createMiddleware } from "hono/factory";
import type { AppEnv, Bindings } from "../env";
import { AppError } from "./errors";

/**
 * Pilot (owner 2026-12-07): the payments switch. Only the exact value
 * "true" takes payments, so a missing var means off (production starts
 * without payments).
 */
export function paymentsEnabled(env: Pick<Bindings, "PAYMENTS_ENABLED">) {
  return env.PAYMENTS_ENABLED?.trim().toLowerCase() === "true";
}

/**
 * Guards every route that starts a payment (reservation or Priority Pass
 * order, Skip ahead upgrade): 403 `payments_off` while payments are off.
 * Routes that finish or undo money already taken (verify, refunds,
 * webhooks, cancel) stay open.
 */
export function requirePayments() {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!paymentsEnabled(c.env)) {
      throw new AppError(
        403,
        "payments_off",
        "Payments are not available yet. Joining the line is free.",
      );
    }
    await next();
  });
}
