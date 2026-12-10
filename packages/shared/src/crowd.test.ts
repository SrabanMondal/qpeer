import { describe, expect, it } from "vitest";
import {
  CROWD_STALE_MS,
  CreateCrowdCounterBody,
  crowdAge,
  crowdDetail,
  crowdPeopleAhead,
  crowdWaitMinutes,
  freshCrowd,
  minutesText,
  shownWait,
  shownWaitSpoken,
  waitLevel,
  waitWithLevel,
} from "./crowd";
import { approxDuration } from "./live-text";

const NOW = Date.UTC(2026, 11, 10, 10, 0);

describe("crowd chain: people ahead and crowd wait", () => {
  it("people ahead = ceil(count ÷ group size)", () => {
    expect(crowdPeopleAhead(0, 1)).toBe(0);
    expect(crowdPeopleAhead(9, 1)).toBe(9);
    expect(crowdPeopleAhead(10, 1.5)).toBe(7); // 6.67 → 7
    expect(crowdPeopleAhead(11, 1.5)).toBe(8); // 7.33 → 8
    expect(crowdPeopleAhead(3, 1.5)).toBe(2); // exactly 2, no float slip to 3
    expect(crowdPeopleAhead(9, 2)).toBe(5); // 4.5 → 5
    expect(crowdPeopleAhead(1, 3)).toBe(1); // one person is one customer
  });

  it("group size is clamped to 1–3, the count to a whole number ≥ 0", () => {
    expect(crowdPeopleAhead(10, 0)).toBe(10); // below 1 → 1
    expect(crowdPeopleAhead(10, -2)).toBe(10);
    expect(crowdPeopleAhead(10, 5)).toBe(4); // above 3 → 3
    expect(crowdPeopleAhead(10, Number.NaN)).toBe(10);
    expect(crowdPeopleAhead(-4, 1)).toBe(0);
    expect(crowdPeopleAhead(4.7, 1)).toBe(4);
  });

  it("crowd wait = people ahead × per-person ÷ service points, 0.1 min steps", () => {
    // Hospital OPD Hall: 4 min, group 1.5, 1 point.
    const opd = { groupSize: 1.5, perPersonMin: 4, servicePoints: 1 };
    expect(crowdWaitMinutes({ ...opd, count: 10 })).toBe(28);
    expect(crowdWaitMinutes({ ...opd, count: 11 })).toBe(32);
    // Passport: 3 min, group 1.2, 2 points.
    const pass = { groupSize: 1.2, perPersonMin: 3, servicePoints: 2 };
    expect(crowdWaitMinutes({ ...pass, count: 24 })).toBe(30);
    expect(crowdWaitMinutes({ ...pass, count: 25 })).toBe(31.5);
    expect(
      crowdWaitMinutes({
        count: 1,
        groupSize: 1,
        perPersonMin: 1,
        servicePoints: 3,
      }),
    ).toBe(0.3);
    expect(crowdWaitMinutes({ ...opd, count: 0 })).toBe(0);
  });

  it("per-person and service points are clamped (no divide by zero, no negative)", () => {
    const base = { count: 4, groupSize: 1 };
    expect(
      crowdWaitMinutes({ ...base, perPersonMin: 2, servicePoints: 0 }),
    ).toBe(8);
    expect(
      crowdWaitMinutes({ ...base, perPersonMin: 2, servicePoints: -3 }),
    ).toBe(8);
    expect(
      crowdWaitMinutes({ ...base, perPersonMin: 2, servicePoints: 2.9 }),
    ).toBe(4); // whole points: 2
    expect(
      crowdWaitMinutes({ ...base, perPersonMin: 2, servicePoints: 99 }),
    ).toBe(0.4); // at most 20
    expect(
      crowdWaitMinutes({ ...base, perPersonMin: -5, servicePoints: 1 }),
    ).toBe(0);
    expect(
      crowdWaitMinutes({ ...base, perPersonMin: 500, servicePoints: 1 }),
    ).toBe(480); // at most 120 per person
    expect(
      crowdWaitMinutes({
        ...base,
        perPersonMin: Number.NaN,
        servicePoints: Number.NaN,
      }),
    ).toBe(0);
  });
});

describe("crowd chain: level from the shown wait", () => {
  it("boundaries: < 10 Quiet, 10–30 Busy, > 30 Packed", () => {
    expect(waitLevel(0)).toBe("quiet");
    expect(waitLevel(9.9)).toBe("quiet");
    expect(waitLevel(10)).toBe("busy");
    expect(waitLevel(30)).toBe("busy");
    expect(waitLevel(30.1)).toBe("packed");
    expect(waitLevel(240)).toBe("packed");
    expect(waitLevel(Number.NaN)).toBe("quiet");
  });

  it("shown wait = max(queue, crowd); the level is of that", () => {
    // Crowd longer: the crowd drives.
    expect(shownWait(0, 32)).toEqual({
      shownWaitMin: 32,
      level: "packed",
      waitSource: "crowd",
    });
    // Queue longer: the queue drives, its level.
    expect(shownWait(25, 8)).toEqual({
      shownWaitMin: 25,
      level: "busy",
      waitSource: "queue",
    });
    // A tie: the queue's words win.
    expect(shownWait(12, 12)).toEqual({
      shownWaitMin: 12,
      level: "busy",
      waitSource: "queue",
    });
    // Unknown queue wait (closed, paused): the crowd alone.
    expect(shownWait(null, 9.9)).toEqual({
      shownWaitMin: 9.9,
      level: "quiet",
      waitSource: "crowd",
    });
  });

  it("no crowd (none, or stale and dropped): the queue alone, no level", () => {
    expect(shownWait(14, null)).toEqual({
      shownWaitMin: 14,
      level: null,
      waitSource: "queue",
    });
    expect(shownWait(null, undefined)).toEqual({
      shownWaitMin: null,
      level: null,
      waitSource: null,
    });
    // An older server's crowd without crowdWaitMin counts as no crowd.
    expect(shownWait(0, Number.NaN).level).toBeNull();
  });

  it("a reading older than 5 min is not shown", () => {
    const r = { count: 11, crowdWaitMin: 22, updatedAt: NOW };
    expect(freshCrowd(r, NOW + CROWD_STALE_MS)).toEqual(r);
    expect(freshCrowd(r, NOW + CROWD_STALE_MS + 1)).toBeNull();
    expect(freshCrowd(null, NOW)).toBeNull();
  });
});

describe("crowd counter body", () => {
  it("group size 1–3 and service points 1–20, with defaults", () => {
    expect(CreateCrowdCounterBody.parse({ label: " Hall " })).toEqual({
      label: "Hall",
      groupSize: 1,
      servicePoints: 1,
    });
    expect(
      CreateCrowdCounterBody.parse({
        label: "OPD",
        groupSize: 1.5,
        servicePoints: 2,
      }),
    ).toEqual({ label: "OPD", groupSize: 1.5, servicePoints: 2 });
    for (const bad of [
      { label: "x", groupSize: 0.9 },
      { label: "x", groupSize: 3.1 },
      { label: "x", servicePoints: 0 },
      { label: "x", servicePoints: 1.5 },
      { label: "x", servicePoints: 21 },
      { label: "x", quietMax: 9, busyMax: 12 }, // the old limits are gone
    ]) {
      expect(
        CreateCrowdCounterBody.safeParse(bad).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });
});

describe("crowd words", () => {
  it("minutesText says what approxDuration says", () => {
    for (const min of [0, 0.4, 0.5, 1, 9.6, 32, 59.6, 60, 65, 120, 125.4]) {
      const ms = min * 60_000;
      expect(minutesText(min), String(min)).toBe(approxDuration(ms, ms));
    }
  });

  it("the wait with its level: one text, never Packed beside No wait", () => {
    const crowd = shownWait(0, 32);
    expect(waitWithLevel("No wait", crowd)).toBe("~32 min wait · Packed");
    expect(waitWithLevel("~25 min", shownWait(25, 8))).toBe(
      "~25 min wait · Busy",
    );
    expect(waitWithLevel("No wait", shownWait(0, 0))).toBe("No wait · Quiet");
    expect(waitWithLevel("Next in ~5 min", shownWait(5, 2))).toBe(
      "Next in ~5 min · Quiet",
    );
    // Without a crowd the queue text is unchanged.
    expect(waitWithLevel("No wait", shownWait(0, null))).toBe("No wait");
    // "Packed" needs a shown wait over 30 min, so "No wait" can't carry it.
    for (const c of [0, 5, 31, 90]) {
      const s = shownWait(0, c);
      const text = waitWithLevel("No wait", s);
      expect(text.includes("No wait") && text.includes("Packed")).toBe(false);
    }
  });

  it("business page detail and spoken words", () => {
    const c = { count: 24, crowdWaitMin: 32, updatedAt: NOW - 70_000 };
    expect(crowdDetail(c, "crowd", NOW)).toBe(
      "estimated from crowd · ~24 here · updated 1 min ago",
    );
    expect(crowdDetail(c, "queue", NOW)).toBe("~24 here · updated 1 min ago");
    expect(shownWaitSpoken(shownWait(0, 32), c)).toBe(
      "About 32 min wait, Packed, estimated from crowd, about 24 people here",
    );
    expect(shownWaitSpoken(shownWait(0, 0), { count: 1 })).toBe(
      "No wait, Quiet, about 1 person here",
    );
    expect(shownWaitSpoken(shownWait(4, null))).toBe("");
  });

  it("age never goes negative (phone clock behind)", () => {
    expect(crowdAge(NOW + 5_000, NOW)).toBe("just now");
    expect(crowdAge(NOW - 4 * 60_000 - 59_000, NOW)).toBe("4 min ago");
  });
});
