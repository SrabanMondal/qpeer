import { describe, expect, it } from "vitest";
import { BUSINESS_CATEGORY_LABELS, BusinessCategory } from "./business";
import {
  ADD_PERSON_NAME_MAX,
  AddPersonBody,
  newerTokenView,
  type TokenView,
} from "./queue";

describe("AddPersonBody (staff add a person, 2026-12-01)", () => {
  it("takes an optional name up to 40 characters, trimmed; nothing else", () => {
    expect(AddPersonBody.parse({})).toEqual({});
    expect(AddPersonBody.parse({ name: "  Ravi Kumar " })).toEqual({
      name: "Ravi Kumar",
    });
    expect(ADD_PERSON_NAME_MAX).toBe(40);
    expect(AddPersonBody.safeParse({ name: "x".repeat(40) }).success).toBe(
      true,
    );
    expect(AddPersonBody.safeParse({ name: "x".repeat(41) }).success).toBe(
      false,
    );
    expect(AddPersonBody.safeParse({ name: 5 }).success).toBe(false);
    expect(AddPersonBody.safeParse({ phone: "+91" }).success).toBe(false);
  });
});

describe("Business categories (2026-12-01)", () => {
  it("Bank and Government office join the list; old ids stay", () => {
    expect(BusinessCategory.options).toEqual([
      "clinic",
      "lab",
      "service_centre",
      "salon",
      "bank",
      "government",
      "other",
    ]);
    expect(BUSINESS_CATEGORY_LABELS.bank).toBe("Bank");
    expect(BUSINESS_CATEGORY_LABELS.government).toBe("Government office");
  });
});

const view = (over: Partial<TokenView>): TokenView => ({
  id: "t1",
  queueId: "q1",
  businessId: "b1",
  businessName: "Clinic",
  queueName: "OPD",
  number: 4,
  series: "R",
  label: "4",
  method: "walkin",
  state: "WAITING",
  queueStatus: "open",
  peopleAhead: 2,
  nowServing: null,
  etaLowMs: null,
  etaHighMs: null,
  beBackByMs: null,
  leaveHomeByMs: null,
  counter: null,
  joinedAt: 0,
  calledAt: null,
  graceUntil: null,
  endedAt: null,
  endReason: null,
  paid: false,
  rev: 1,
  ...over,
});

describe("newerTokenView (Step 3.5 H1)", () => {
  it("keeps a LEFT view when an older WAITING view arrives late", () => {
    const left = view({ state: "LEFT", endReason: "left", rev: 2 });
    const stale = view({ state: "WAITING", rev: 1 });
    expect(newerTokenView(left, stale)).toBe(left);
  });

  it("takes the incoming view on an equal or higher rev", () => {
    const cur = view({ peopleAhead: 3, rev: 1 });
    const fresher = view({ peopleAhead: 2, rev: 1 });
    expect(newerTokenView(cur, fresher)).toBe(fresher);
    const called = view({ state: "CALLED", rev: 2 });
    expect(newerTokenView(cur, called)).toBe(called);
    expect(newerTokenView(undefined, cur)).toBe(cur);
  });

  it("C3: a socket view without a signed ticket keeps the known ticket", () => {
    const http = view({ rev: 1, signedTicket: "QPT1.a.b" });
    const socket = view({ peopleAhead: 1, rev: 1 });
    const kept = newerTokenView(http, socket);
    expect(kept.peopleAhead).toBe(1);
    expect(kept.signedTicket).toBe("QPT1.a.b");
  });

  it("Step 6: a view without the rating side keeps it while the state is the same", () => {
    const rating = { given: null, rateUntil: 5_000 };
    const http = view({ state: "SERVED", rev: 3, rating });
    const socket = view({ state: "SERVED", rev: 3 });
    expect(newerTokenView(http, socket).rating).toEqual(rating);
    // A new state drops it (the HTTP answer brings the right one).
    const waiting = view({ state: "WAITING", rev: 1, rating });
    expect(
      newerTokenView(waiting, view({ state: "SERVED", rev: 2 })).rating,
    ).toBe(undefined);
  });
});
