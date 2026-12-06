import { BusinessNoteBody, RatingBody } from "@qpeer/shared";
import { Hono } from "hono";
import { db } from "../../db/client";
import type { AppEnv } from "../../env";
import { parseBody } from "../../lib/validate";
import {
  currentUser,
  membership,
  requireBusinessRole,
  requireRegistered,
} from "../../middleware/guards";
import { ownerRatings, rateToken, setBusinessNote } from "./service";

/**
 * Verified ratings (Step 6, RAT-01…05). Rating: the owner of a SERVED ticket
 * (guests too: the ticket is the proof). Business numbers: owner and staff
 * (like analytics). The business's one public note: the owner only (staff
 * 403, others 404), like earnings.
 */
export const ratingRoutes = new Hono<AppEnv>()
  .post("/tokens/:id/rating", async (c) => {
    const body = await parseBody(c, RatingBody);
    return c.json(
      await rateToken(
        { db: db(c.env.DB), env: c.env, now: c.get("clock").now() },
        currentUser(c),
        c.req.param("id"),
        body,
      ),
      201,
    );
  })
  .get(
    "/businesses/:id/ratings",
    requireRegistered(),
    requireBusinessRole("staff", "business"),
    async (c) => {
      const m = membership(c);
      return c.json(await ownerRatings(db(c.env.DB), m.businessId));
    },
  )
  .put(
    "/businesses/:id/note",
    requireRegistered(),
    requireBusinessRole("owner", "business"),
    async (c) => {
      const body = await parseBody(c, BusinessNoteBody);
      return c.json(
        await setBusinessNote(
          db(c.env.DB),
          membership(c).businessId,
          currentUser(c),
          body.text,
          c.get("clock").now(),
        ),
      );
    },
  );
