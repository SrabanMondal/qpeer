import { BleEventBody } from "@qpeer/shared";
import { type Context, Hono } from "hono";
import type { AppEnv } from "../../env";
import { AppError } from "../../lib/errors";
import { enforce } from "../../lib/rate-limit";
import { parseBody } from "../../lib/validate";
import {
  gateState,
  type LiveReceiver,
  postEvent,
  receiverByToken,
} from "./service";

const unauthorized = () =>
  new AppError(401, "unauthorized", "Unknown or revoked receiver token");

/** The receiver behind the bearer token (wrong or revoked → 401). */
async function receiverOf(c: Context<AppEnv>): Promise<LiveReceiver> {
  const auth = c.req.header("Authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(auth.trim());
  if (!m?.[1]) throw unauthorized();
  const r = await receiverByToken(c.env.DB, m[1]);
  if (!r) throw unauthorized();
  return r;
}

/**
 * Bluetooth gate (stage 1 demo, 2026-12-14). Not Firebase routes: the
 * receiver's bearer token is its only credential, like `POST /v1/crowd`.
 * - `POST /v1/ble/events`
 *   `{ beaconId, type: "arrived" | "seen" | "left", rssi?, at? }`:
 *   the beacon is resolved to a ticket of the receiver's queue and the
 *   QueueDO acts on it; the answer says what happened and carries the
 *   room's state. 120 events per minute per receiver (`bleReceiver`).
 * - `GET /v1/ble/state`: the room's state for the receiver's screen.
 *   60 per minute per receiver (`bleState`).
 */
export const bleRoutes = new Hono<AppEnv>()
  .post("/ble/events", async (c) => {
    const receiver = await receiverOf(c);
    await enforce(c, [{ name: "bleReceiver", key: receiver.id }]);
    const body = await parseBody(c, BleEventBody);
    return c.json(await postEvent(c.env, receiver, body, c.get("clock").now()));
  })
  .get("/ble/state", async (c) => {
    const receiver = await receiverOf(c);
    await enforce(c, [{ name: "bleState", key: receiver.id }]);
    return c.json(await gateState(c.env, receiver));
  });
