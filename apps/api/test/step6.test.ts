import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  AddPersonResponse,
  BUSINESS_NOTE_MAX,
  BusinessNoteResponse,
  BusinessView,
  CLAIM_MAX_FAILS,
  CLAIM_WINDOW_MS,
  ClaimResponse,
  ConsoleState,
  MapResponse,
  MyTokensResponse,
  OwnerRatingsResponse,
  QueueView,
  RATE_WITHIN_MS,
  RatingResponse,
  TokenView,
} from "@qpeer/shared";
import { beforeAll, describe, expect, it } from "vitest";
import { CRON_DAILY, runScheduled } from "../src/cron/jobs";
import { pushOverride } from "../src/modules/notifications/expo-push";
import type { QueueDO } from "../src/queue/queue-do";
import { approveBusiness, expectError, expectOk, makeTestApi } from "./helpers";
import { fakePush, JAMMU, MIN, stubFor } from "./queue-helpers";

type Api = Awaited<ReturnType<typeof makeTestApi>>;

let api: Api;
let owner: string;
let staff: string;
let customer: string;
let other: string;
let anon: string;
/** Raters for the "5 per lane" rule. */
let raters: string[];

const NEAR = { lat: JAMMU.lat, lng: JAMMU.lng, accuracyM: 20, mocked: false };

beforeAll(async () => {
  api = await makeTestApi();
  owner = await api.token({ sub: "s6-owner" });
  staff = await api.token({ sub: "s6-staff" });
  customer = await api.token({ sub: "s6-customer" });
  other = await api.token({ sub: "s6-other" });
  anon = await api.token({ sub: "s6-anon", anonymous: true });
  raters = await Promise.all(
    [1, 2, 3, 4, 5, 6].map((i) => api.token({ sub: `s6-rater-${i}` })),
  );
  pushOverride.transport = fakePush().transport;
  // Sign everyone in once (creates their user rows).
  for (const t of [owner, staff, customer, other, anon, ...raters]) {
    await api.call("GET", "/v1/me", t);
  }
});

async function userIdOf(sub: string): Promise<string> {
  const u = await env.DB.prepare("SELECT id FROM users WHERE firebase_uid = ?")
    .bind(sub)
    .first<{ id: string }>();
  if (!u) throw new Error(`no user ${sub}`);
  return u.id;
}

async function setup(
  opts: { maxSize?: number; ticketValidityMin?: number } = {},
) {
  const biz = await expectOk(
    await api.call("POST", "/v1/businesses", owner, {
      name: "Rated Clinic",
      category: "clinic",
      location: JAMMU,
    }),
    201,
    BusinessView,
  );
  await approveBusiness(biz.id);
  const queue = await expectOk(
    await api.call("POST", `/v1/businesses/${biz.id}/queues`, owner, {
      name: "OPD",
      settings: {
        maxSize: opts.maxSize ?? 50,
        ...(opts.ticketValidityMin
          ? { ticketValidityMin: opts.ticketValidityMin }
          : {}),
      },
    }),
    201,
    QueueView,
  );
  await expectOk(
    await api.call("POST", `/v1/queues/${queue.id}/open`, owner),
    200,
    ConsoleState,
  );
  return { biz, q: queue.id };
}

async function addStaff(businessId: string) {
  await env.DB.prepare(
    "INSERT INTO business_members (business_id, user_id, role, created_at, updated_at) VALUES (?, ?, 'staff', 0, 0)",
  )
    .bind(businessId, await userIdOf("s6-staff"))
    .run();
}

async function addPerson(q: string, name = "Ravi") {
  return expectOk(
    await api.call("POST", `/v1/queues/${q}/add-person`, owner, { name }),
    201,
    AddPersonResponse,
  );
}

const claim = (q: string, tok: string, checkCode: string) =>
  api.call("POST", `/v1/queues/${q}/claim`, tok, { checkCode });

/** Gives ticket `id` the check code `code` in the DO (a code issued before codes were unique). */
async function setCode(q: string, id: string, code: string) {
  await runInDurableObject(stubFor(q), (_i: QueueDO, state) => {
    state.storage.sql.exec(
      "UPDATE tokens SET check_code = ? WHERE id = ?",
      code,
      id,
    );
  });
}

/** Another valid code that isn't this one. */
const wrongCode = (code: string) => (code === "2222" ? "3333" : "2222");

async function joinOk(q: string, tok: string) {
  return expectOk(
    await api.call("POST", `/v1/queues/${q}/join`, tok, NEAR),
    201,
    TokenView,
  );
}

/** Calls next until `tokenId` is SERVED (Call = served for the one before). */
async function serve(q: string, tokenId: string) {
  for (let i = 0; i < 20; i++) {
    const r = await stubFor(q).getToken(tokenId);
    if (!r.ok) throw new Error("token not in the DO");
    const t = r.value.token;
    if (t.state === "SERVED") break;
    if (t.state === "CALLED") {
      await expectOk(
        await api.call(
          "POST",
          `/v1/queues/${q}/tokens/${tokenId}/served`,
          owner,
        ),
        200,
        ConsoleState,
      );
      continue;
    }
    await expectOk(
      await api.call("POST", `/v1/queues/${q}/next`, owner),
      200,
      ConsoleState,
    );
  }
  await stubFor(q).flushOutbox();
}

const rate = (tokenId: string, tok: string, experience = 4, service = 5) =>
  api.call("POST", `/v1/tokens/${tokenId}/rating`, tok, {
    experience,
    service,
  });

// =====================================================================
// Part A: claim code (EXT-01)
// =====================================================================

describe("Claim code (EXT-01)", () => {
  it("puts a staff-added ticket on the phone: same place, theirs, alerts on", async () => {
    const { q } = await setup();
    const first = await joinOk(q, other);
    const added = await addPerson(q, "Ravi Kumar");
    const code = added.token.checkCode ?? "";
    expect(added.token.peopleAhead).toBe(1);

    // The code alone (lower case works) after scanning the queue's QR.
    const r = await expectOk(
      await claim(q, customer, code.toLowerCase()),
      200,
      ClaimResponse,
    );
    expect(r.token).toMatchObject({
      id: added.token.id,
      label: added.token.label,
      state: "WAITING",
      peopleAhead: 1,
      checkCode: code,
    });

    // Theirs now: GET /tokens, "My tokens", the durable row.
    await stubFor(q).flushOutbox();
    const view = await expectOk(
      await api.call("GET", `/v1/tokens/${added.token.id}`, customer),
      200,
      TokenView,
    );
    expect(view.id).toBe(added.token.id);
    const mine = await expectOk(
      await api.call("GET", "/v1/me/tokens", customer),
      200,
      MyTokensResponse,
    );
    expect(mine.items.map((t) => t.id)).toContain(added.token.id);
    const row = await env.DB.prepare(
      "SELECT user_id, method, check_code FROM tokens WHERE id = ?",
    )
      .bind(added.token.id)
      .first<Record<string, unknown>>();
    expect(row).toEqual({
      user_id: await userIdOf("s6-customer"),
      method: "staff",
      check_code: code,
    });

    // The code still works at the counter (staff see it; same check code),
    // and staff still see the name they typed when the account has one too.
    const c = await expectOk(
      await api.call("GET", `/v1/queues/${q}/console`, owner),
      200,
      ConsoleState,
    );
    expect(c.waiting.map((t) => t.label)).toEqual([first.label, "2"]);
    expect(c.waiting[1].holderName).toBe("s6-customer");

    // One ticket per person per queue: a claimed ticket counts.
    await expectError(
      await api.call("POST", `/v1/queues/${q}/join`, customer, NEAR),
      409,
      "already_in_queue",
    );
  });

  it("an old build's number is accepted and ignored (one release)", async () => {
    const { q } = await setup();
    const added = await addPerson(q);
    const r = await expectOk(
      await api.call("POST", `/v1/queues/${q}/claim`, customer, {
        number: "99",
        checkCode: added.token.checkCode,
      }),
      200,
      ClaimResponse,
    );
    expect(r.token.id).toBe(added.token.id);
  });

  it("wrong code: 404 with tries left; guests must sign in", async () => {
    const { q } = await setup();
    const added = await addPerson(q);
    const code = added.token.checkCode ?? "";
    const bad = await expectError(
      await claim(q, customer, wrongCode(code)),
      404,
      "not_found",
    );
    expect(bad.details).toEqual({ triesLeft: CLAIM_MAX_FAILS - 1 });
    // Not a code at all (0 and O look alike, so they're never used).
    await expectError(await claim(q, customer, "K0P2"), 404, "not_found");
    await expectError(await claim(q, anon, code), 403, "registration_required");
    await expectError(await claim(q, customer, "K7"), 400, "invalid_input");
    await expectError(
      await claim(crypto.randomUUID(), customer, code),
      404,
      "not_found",
    );
  });

  it("is single-use: a second person is refused, the same person gets it again", async () => {
    const { q } = await setup();
    const added = await addPerson(q);
    const code = added.token.checkCode ?? "";
    await expectOk(await claim(q, customer, code), 200, ClaimResponse);
    await expectError(await claim(q, other, code), 409, "already_claimed");
    // A retry by the same person answers the same ticket.
    const again = await expectOk(
      await claim(q, customer, code),
      200,
      ClaimResponse,
    );
    expect(again.token.id).toBe(added.token.id);
  });

  it("a phone ticket can't be taken with its code", async () => {
    const { q } = await setup();
    const t = await joinOk(q, other);
    await expectError(
      await claim(q, customer, t.checkCode ?? ""),
      409,
      "already_claimed",
    );
  });

  it("ended tickets are refused (served, didn't come)", async () => {
    const { q } = await setup();
    const added = await addPerson(q);
    await serve(q, added.token.id);
    await expectError(
      await claim(q, customer, added.token.checkCode ?? ""),
      409,
      "invalid_state",
    );
  });

  it("someone already in this queue can't claim a second ticket", async () => {
    const { q } = await setup();
    await joinOk(q, customer);
    const added = await addPerson(q);
    await expectError(
      await claim(q, customer, added.token.checkCode ?? ""),
      409,
      "already_in_queue",
    );
  });

  it("a carried-over ticket can be claimed in the next session", async () => {
    const { q } = await setup({ ticketValidityMin: 24 * 60 });
    await joinOk(q, other);
    const added = await addPerson(q);
    await stubFor(q).close();
    await stubFor(q).open();
    const r = await expectOk(
      await claim(q, customer, added.token.checkCode ?? ""),
      200,
      ClaimResponse,
    );
    expect(r.token).toMatchObject({
      id: added.token.id,
      state: "WAITING",
      carriedOver: true,
    });
  });

  it("codes are unique among a queue's active tickets", async () => {
    const { q } = await setup();
    const codes = new Set<string>();
    for (let i = 0; i < 12; i++) {
      codes.add((await addPerson(q, `P${i}`)).token.checkCode ?? "");
    }
    expect(codes.size).toBe(12);
  });

  it("two active slips with one code (issued before codes were unique): refused, never guessed", async () => {
    const { q } = await setup();
    const a = await addPerson(q, "A");
    const b = await addPerson(q, "B");
    const code = a.token.checkCode ?? "";
    await setCode(q, b.token.id, code);
    const r = await expectError(
      await claim(q, customer, code),
      409,
      "conflict",
    );
    expect(r.message).toContain("counter");
    // Not a wrong try: the full 5 are still left.
    const bad = await expectError(
      await claim(q, customer, wrongCode(code)),
      404,
      "not_found",
    );
    expect(bad.details).toEqual({ triesLeft: CLAIM_MAX_FAILS - 1 });
    // Once one of them has ended, the code names one ticket again.
    await serve(q, a.token.id);
    const ok = await expectOk(
      await claim(q, customer, code),
      200,
      ClaimResponse,
    );
    expect(ok.token.id).toBe(b.token.id);
  });

  it("a duplicate on someone's phone doesn't block the slip's ticket", async () => {
    const { q } = await setup();
    const phone = await joinOk(q, other);
    const added = await addPerson(q);
    await setCode(q, phone.id, added.token.checkCode ?? "");
    const r = await expectOk(
      await claim(q, customer, added.token.checkCode ?? ""),
      200,
      ClaimResponse,
    );
    expect(r.token.id).toBe(added.token.id);
  });

  it("rate limit: 5 wrong tries per person per queue in 10 min", async () => {
    const { q } = await setup();
    const added = await addPerson(q);
    const code = added.token.checkCode ?? "";
    for (let i = 0; i < CLAIM_MAX_FAILS; i++) {
      await expectError(
        await claim(q, customer, wrongCode(code)),
        404,
        "not_found",
      );
    }
    // Even the right code waits now; someone else isn't blocked.
    const limited = await expectError(
      await claim(q, customer, code),
      429,
      "rate_limited",
    );
    expect(
      Number((limited.details as { retryAt: number }).retryAt),
    ).toBeGreaterThan(0);
    await expectError(await claim(q, other, wrongCode(code)), 404, "not_found");
    // After the window the right code works.
    await stubFor(q).testAdvanceClock(CLAIM_WINDOW_MS + MIN);
    await expectOk(await claim(q, customer, code), 200, ClaimResponse);
  });
});

// =====================================================================
// Part B: verified ratings (RAT-01…05)
// =====================================================================

describe("Verified ratings (RAT-01…05)", () => {
  it("only a served ticket rates, once, by its owner; the lane is stored", async () => {
    const { q, biz } = await setup();
    const t = await joinOk(q, customer);

    // Not served yet.
    await expectError(await rate(t.id, customer), 409, "invalid_state");

    await serve(q, t.id);
    // Before rating, the ticket says until when it can be rated.
    const before = await expectOk(
      await api.call("GET", `/v1/tokens/${t.id}`, customer),
      200,
      TokenView,
    );
    expect(before.state).toBe("SERVED");
    expect(before.rating?.given).toBeNull();
    expect(before.rating?.rateUntil).toBe(
      (before.endedAt ?? 0) + RATE_WITHIN_MS,
    );

    // Someone else (or staff) can't rate it; 0 stars and text are refused.
    await expectError(await rate(t.id, other), 404, "not_found");
    await expectError(await rate(t.id, owner), 404, "not_found");
    await expectError(await rate(t.id, customer, 0, 3), 400, "invalid_input");
    await expectError(
      await api.call("POST", `/v1/tokens/${t.id}/rating`, customer, {
        experience: 3,
        service: 3,
        text: "slow",
      }),
      400,
      "invalid_input",
    );

    const r = await expectOk(
      await rate(t.id, customer, 2, 4),
      201,
      RatingResponse,
    );
    expect(r.rating).toEqual({
      given: { experience: 2, service: 4 },
      rateUntil: null,
    });
    await expectError(await rate(t.id, customer, 5, 5), 409, "already_rated");

    const row = await env.DB.prepare(
      "SELECT lane, experience, service, business_id, queue_id, user_id FROM ratings WHERE token_id = ?",
    )
      .bind(t.id)
      .first<Record<string, unknown>>();
    expect(row).toEqual({
      lane: "regular",
      experience: 2,
      service: 4,
      business_id: biz.id,
      queue_id: q,
      user_id: await userIdOf("s6-customer"),
    });

    // The ticket and "My tokens" now say it is rated.
    const after = await expectOk(
      await api.call("GET", `/v1/tokens/${t.id}`, customer),
      200,
      TokenView,
    );
    expect(after.rating).toEqual({
      given: { experience: 2, service: 4 },
      rateUntil: null,
    });
    const recent = await expectOk(
      await api.call("GET", "/v1/me/tokens?status=recent", customer),
      200,
      MyTokensResponse,
    );
    const item = recent.items.find((i) => i.id === t.id);
    expect(item).toMatchObject({ rated: true, rateUntil: null });
  });

  it("a guest's served ticket can be rated too (the ticket is the proof)", async () => {
    const { q } = await setup();
    const t = await joinOk(q, anon);
    await serve(q, t.id);
    await expectOk(await rate(t.id, anon), 201, RatingResponse);
  });

  it("ratings close 3 days after serving; My tokens says so", async () => {
    const { q } = await setup();
    const t = await joinOk(q, other);
    await serve(q, t.id);
    const view = await expectOk(
      await api.call("GET", `/v1/tokens/${t.id}`, other),
      200,
      TokenView,
    );
    const servedAt = view.endedAt ?? 0;
    const saved = api.clock.t;
    try {
      api.clock.t = servedAt + RATE_WITHIN_MS - MIN;
      const open = await expectOk(
        await api.call("GET", "/v1/me/tokens?status=recent", other),
        200,
        MyTokensResponse,
      );
      expect(open.items.find((i) => i.id === t.id)).toMatchObject({
        rated: false,
        rateUntil: servedAt + RATE_WITHIN_MS,
      });
      api.clock.t = servedAt + RATE_WITHIN_MS + MIN;
      const closed = await expectOk(
        await api.call("GET", "/v1/me/tokens?status=recent", other),
        200,
        MyTokensResponse,
      );
      expect(closed.items.find((i) => i.id === t.id)?.rateUntil).toBeNull();
      await expectError(await rate(t.id, other), 409, "invalid_state");
    } finally {
      api.clock.t = saved;
    }
  });

  it("shown only from 5 ratings per lane: business page, map", async () => {
    const { q, biz } = await setup();
    const tickets: TokenView[] = [];
    for (const r of raters) tickets.push(await joinOk(q, r));
    for (const t of tickets) await serve(q, t.id);

    const page = async () =>
      (
        await expectOk(
          await api.call("GET", `/v1/businesses/${biz.id}`, other),
          200,
          BusinessView,
        )
      ).ratings;
    const mapItem = async () => {
      const m = await expectOk(
        await api.call(
          "GET",
          `/v1/map?minLat=${JAMMU.lat - 0.05}&minLng=${JAMMU.lng - 0.05}&maxLat=${JAMMU.lat + 0.05}&maxLng=${JAMMU.lng + 0.05}`,
          other,
        ),
        200,
        MapResponse,
      );
      return m.items.find((i) => i.id === biz.id);
    };

    // Four regular ratings: nothing shown anywhere.
    for (let i = 0; i < 4; i++) {
      await expectOk(
        await rate(tickets[i].id, raters[i], 4, 3),
        201,
        RatingResponse,
      );
    }
    expect(await page()).toMatchObject({ regular: null, priority: null });
    expect((await mapItem())?.rating).toBeNull();

    // A priority-lane rating (an upgraded ticket) counts in its own lane.
    await env.DB.prepare("UPDATE tokens SET class = 'priority' WHERE id = ?")
      .bind(tickets[4].id)
      .run();
    await expectOk(
      await rate(tickets[4].id, raters[4], 5, 5),
      201,
      RatingResponse,
    );
    const lane = await env.DB.prepare(
      "SELECT lane FROM ratings WHERE token_id = ?",
    )
      .bind(tickets[4].id)
      .first<{ lane: string }>();
    expect(lane?.lane).toBe("priority");
    expect((await page())?.regular).toBeNull();

    // The fifth regular rating shows the regular lane (4,4,4,4,5 → 4.2).
    await expectOk(
      await rate(tickets[5].id, raters[5], 5, 4),
      201,
      RatingResponse,
    );
    const shown = await page();
    expect(shown?.regular).toEqual({
      count: 5,
      experienceAvg: 4.2,
      serviceAvg: 3.2,
    });
    expect(shown?.priority).toBeNull();
    expect((await mapItem())?.rating).toEqual({ experienceAvg: 4.2, count: 5 });
  });

  it("business numbers for owner and staff; no replies; no delete", async () => {
    const { q, biz } = await setup();
    const t = await joinOk(q, customer);
    await serve(q, t.id);
    await expectOk(await rate(t.id, customer, 3, 4), 201, RatingResponse);
    await addStaff(biz.id);

    const mine = await expectOk(
      await api.call("GET", `/v1/businesses/${biz.id}/ratings`, owner),
      200,
      OwnerRatingsResponse,
    );
    expect(mine.regular).toEqual({
      count: 1,
      experienceAvg: null,
      serviceAvg: null,
    });
    expect(mine.recent).toEqual([
      {
        id: expect.any(String),
        lane: "regular",
        experience: 3,
        service: 4,
        createdAt: expect.any(Number),
      },
    ]);
    const ratingId = mine.recent[0].id;
    await expectOk(
      await api.call("GET", `/v1/businesses/${biz.id}/ratings`, staff),
      200,
      OwnerRatingsResponse,
    );
    await expectError(
      await api.call("GET", `/v1/businesses/${biz.id}/ratings`, other),
      404,
      "not_found",
    );

    // Per-rating replies are gone (one business note instead).
    const reply = await api.call(
      "POST",
      `/v1/ratings/${ratingId}/reply`,
      owner,
      { text: "Sorry" },
    );
    expect(reply.status).toBe(404);
    const page = await expectOk(
      await api.call("GET", `/v1/businesses/${biz.id}`, other),
      200,
      BusinessView,
    );
    expect(page.ratings).toEqual({
      windowDays: 90,
      regular: null,
      priority: null,
    });

    // There is no way to delete a rating.
    const del = await api.call("DELETE", `/v1/ratings/${ratingId}`, owner);
    expect(del.status).toBe(404);
  });

  it("one public note: the owner sets, changes and clears it; everyone sees it", async () => {
    const { biz } = await setup();
    await addStaff(biz.id);
    const note = (tok: string, text: unknown) =>
      api.call("PUT", `/v1/businesses/${biz.id}/note`, tok, { text });
    const page = async () =>
      (
        await expectOk(
          await api.call("GET", `/v1/businesses/${biz.id}`, other),
          200,
          BusinessView,
        )
      ).note;

    // None yet.
    expect(await page()).toBeNull();

    // Staff 403, others (and unknown businesses) 404, guests must sign in.
    await expectError(await note(staff, "Hi"), 403, "forbidden");
    await expectError(await note(other, "Hi"), 404, "not_found");
    await expectError(
      await api.call(
        "PUT",
        `/v1/businesses/${crypto.randomUUID()}/note`,
        owner,
        {
          text: "Hi",
        },
      ),
      404,
      "not_found",
    );
    await expectError(await note(anon, "Hi"), 403, "registration_required");

    // Up to 280 characters after trimming.
    await expectError(
      await note(owner, "x".repeat(BUSINESS_NOTE_MAX + 1)),
      400,
      "invalid_input",
    );
    await expectError(await note(owner, 5), 400, "invalid_input");
    const long = await expectOk(
      await note(owner, ` ${"x".repeat(BUSINESS_NOTE_MAX)} `),
      200,
      BusinessNoteResponse,
    );
    expect(long.note?.text).toHaveLength(BUSINESS_NOTE_MAX);

    // Set, then change: the public page shows the latest with its date.
    const at = api.clock.t;
    const set = await expectOk(
      await note(owner, "  We now open a second counter at 10 AM.  "),
      200,
      BusinessNoteResponse,
    );
    expect(set.note).toEqual({
      text: "We now open a second counter at 10 AM.",
      updatedAt: at,
    });
    expect(await page()).toEqual(set.note);
    // Staff and the owner see the same note on the business.
    const seen = await expectOk(
      await api.call("GET", `/v1/businesses/${biz.id}`, staff),
      200,
      BusinessView,
    );
    expect(seen.note).toEqual(set.note);
    const row = await env.DB.prepare(
      "SELECT updated_by FROM business_notes WHERE business_id = ?",
    )
      .bind(biz.id)
      .first<{ updated_by: string }>();
    expect(row?.updated_by).toBe(await userIdOf("s6-owner"));

    // Empty text clears it.
    const cleared = await expectOk(
      await note(owner, "   "),
      200,
      BusinessNoteResponse,
    );
    expect(cleared.note).toBeNull();
    expect(await page()).toBeNull();
  });

  it("the daily job drops ratings older than 90 days from the numbers", async () => {
    const { biz } = await setup();
    const now = Date.now();
    const old = now - 91 * 24 * 3_600_000;
    for (let i = 0; i < 6; i++) {
      await env.DB.prepare(
        `INSERT INTO ratings (id, token_id, queue_id, business_id, user_id, lane, experience, service, created_at)
         VALUES (?, ?, 'q', ?, 'u', 'regular', 5, 5, ?)`,
      )
        .bind(
          crypto.randomUUID(),
          crypto.randomUUID(),
          biz.id,
          i < 2 ? old : now,
        )
        .run();
    }
    await runScheduled(CRON_DAILY, env, now);
    const s = await env.DB.prepare(
      "SELECT count FROM rating_summary WHERE business_id = ? AND lane = 'regular'",
    )
      .bind(biz.id)
      .first<{ count: number }>();
    expect(s?.count).toBe(4);
  });
});
