import { describe, expect, it } from "vitest";
import { closeSummary, fillHolderNames } from "./console";
import type { ConsoleToken } from "./queue";

function tok(over: Partial<ConsoleToken> & { id: string }): ConsoleToken {
  return {
    number: 1,
    series: "R",
    label: "1",
    cls: "regular",
    method: "walkin",
    state: "WAITING",
    position: null,
    joinedAt: 0,
    calledAt: null,
    counter: null,
    graceUntil: null,
    paid: false,
    ...over,
  };
}

describe("closeSummary (Close for the day)", () => {
  const now = 1_000;
  const counts = (total: number, booked = 0) => ({
    waiting: 0,
    inService: 0,
    grace: 0,
    total,
    booked,
  });

  it("counts the paid tickets that end: reservation waiting, pass at a counter, late upgrade", () => {
    const s = closeSummary(
      {
        waiting: [
          tok({ id: "res", paid: true, method: "remote" }),
          tok({ id: "free" }),
        ],
        serving: [
          tok({ id: "p1", series: "P", label: "P1", paid: true, calledAt: 5 }),
        ],
        grace: [tok({ id: "up", paid: true, calledAt: 4 })],
        counts: counts(4, 2),
      },
      now,
    );
    expect(s).toEqual({ ending: 4, kept: 0, paidRefunded: 3, booked: 2 });
  });

  it("paid waiting tickets valid beyond today carry over → not refunded", () => {
    const s = closeSummary(
      {
        waiting: [
          tok({ id: "kept", paid: true, expiresAt: now + 1 }),
          tok({ id: "ends", paid: true, expiresAt: now - 1 }),
        ],
        serving: [],
        grace: [],
        counts: counts(2),
      },
      now,
    );
    expect(s).toEqual({ ending: 1, kept: 1, paidRefunded: 1, booked: 0 });
  });
});

describe("fillHolderNames (C4 names across live updates)", () => {
  const lists = (serving: ConsoleToken[], waiting: ConsoleToken[] = []) => ({
    serving,
    waiting,
    grace: [] as ConsoleToken[],
    missed: [] as ConsoleToken[],
  });

  it("phone review 4: Undo of 'Mark #10 served' keeps the name Sraban", () => {
    const known = new Map<string, string>();
    // GET /console: #10 at the counter, with the staff-typed name.
    const before = lists([
      tok({
        id: "t10",
        label: "10",
        number: 10,
        state: "CALLED",
        holderName: "Sraban",
      }),
    ]);
    expect(fillHolderNames(known, before)).toBe(before);
    // "Mark #10 served": the answer has nobody at the counter, no names.
    const served = lists([]);
    expect(fillHolderNames(known, served)).toBe(served);
    // Undo: #10 is back at the counter, again without a name.
    const undone = fillHolderNames(
      known,
      lists([tok({ id: "t10", label: "10", number: 10, state: "CALLED" })]),
    );
    expect(undone.serving[0].holderName).toBe("Sraban");
  });

  it("fills names on every list and never overwrites a name the server sent", () => {
    const known = new Map([
      ["a", "Asha"],
      ["b", "Old name"],
    ]);
    const s = fillHolderNames(known, {
      ...lists([], [tok({ id: "a" }), tok({ id: "b", holderName: "Ravi" })]),
      grace: [tok({ id: "c" })],
    });
    expect(s.waiting.map((t) => t.holderName)).toEqual(["Asha", "Ravi"]);
    expect(s.grace[0].holderName).toBeUndefined();
    expect(known.get("b")).toBe("Ravi");
  });
});
