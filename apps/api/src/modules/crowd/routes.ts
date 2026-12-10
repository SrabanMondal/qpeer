import { CrowdPostBody } from "@qpeer/shared";
import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { AppError } from "../../lib/errors";
import { enforce } from "../../lib/rate-limit";
import { parseBody } from "../../lib/validate";
import { counterByToken, postReading } from "./service";

const unauthorized = () =>
  new AppError(401, "unauthorized", "Unknown or revoked counter token");

/**
 * `POST /v1/crowd` (crowd counter, demo 2026-12-09): a counter posts the
 * head count of its room. Not a Firebase route: the counter's bearer token
 * is its only credential (wrong or revoked → 401). One reading per counter
 * per 1 s (`crowdCounter`, D1 fixed window, 429 `rate_limited`). The
 * server turns the count into a crowd wait (crowd chain, 2026-12-10:
 * people ahead × the queue's per-person time ÷ service points) and answers
 * with the shown wait and level the app shows for the place.
 */
export const crowdRoutes = new Hono<AppEnv>().post("/crowd", async (c) => {
  const auth = c.req.header("Authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(auth.trim());
  if (!m?.[1]) throw unauthorized();
  const counter = await counterByToken(c.env.DB, m[1]);
  if (!counter) throw unauthorized();
  await enforce(c, [{ name: "crowdCounter", key: counter.id }]);
  const body = await parseBody(c, CrowdPostBody);
  return c.json(
    await postReading(c.env.DB, counter, body.count, c.get("clock").now()),
  );
});
