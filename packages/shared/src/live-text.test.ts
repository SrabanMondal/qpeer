import { describe, expect, it } from "vitest";
import {
  approxDuration,
  compareWaitKeys,
  openLook,
  waitIsStale,
  waitRangeAt,
  waitSortKey,
  waitSummary,
  waitText,
} from "./live-text";

const MIN = 60_000;
const NOW = 1_800_000_000_000;

describe("openLook (B16: queue state decides, hours inform)", () => {
  it("open inside hours", () => {
    expect(openLook("open", true)).toMatchObject({
      kind: "open",
      label: "Open now",
    });
  });
  it("open outside hours says so", () => {
    expect(openLook("open", false)).toMatchObject({
      kind: "open_after_hours",
      label: "Open (after usual hours)",
      tone: "success",
    });
  });
  it("open with unknown hours is plain open", () => {
    expect(openLook("open", undefined).label).toBe("Open now");
  });
  it("paused", () => {
    expect(openLook("paused", true).label).toBe("Paused");
  });
  it("closed inside hours = the queue isn't open; outside = closed", () => {
    expect(openLook("closed", true).label).toBe("Queue not open");
    expect(openLook("closed", false).label).toBe("Closed now");
  });
});

describe("waitText / waitSummary (B19)", () => {
  const base = { waitLowMs: 2 * MIN, waitHighMs: 8 * MIN, updatedAt: NOW };

  it("nobody waiting, nobody at a counter → No wait", () => {
    const s = { ...base, waiting: 0, inService: 0 };
    expect(waitText(s, NOW)).toBe("No wait");
    expect(waitSummary(s, NOW)).toBe("No wait");
    expect(waitSummary(s, NOW, true)).toBe("No wait");
  });

  it("unknown inService (older server) counts as nobody", () => {
    expect(waitText({ ...base, waiting: 0 }, NOW)).toBe("No wait");
  });

  it("nobody waiting, someone at the counter → Next in ~N min", () => {
    const s = { ...base, waiting: 0, inService: 1 };
    expect(waitText(s, NOW)).toBe("Next in ~5 min");
    expect(waitSummary(s, NOW, true)).toBe("Next in ~5 min");
  });

  it("people waiting → count and wait; compact for pills", () => {
    const s = { ...base, waiting: 3, inService: 1 };
    expect(waitSummary(s, NOW)).toBe("3 waiting · ~5 min");
    expect(waitSummary(s, NOW, true)).toBe("3 · ~5 min");
  });

  it("unknown wait shows only the count", () => {
    const s = { waiting: 3, waitLowMs: null, waitHighMs: null };
    expect(waitText(s, NOW)).toBeNull();
    expect(waitSummary(s, NOW)).toBe("3 waiting");
  });

  it("a snapshot's age is subtracted while someone is with staff, so it agrees with a live summary", () => {
    // 2 waiting + 1 at the counter, ~5 min a person: joining waits ~15 min.
    const snapshot = {
      waiting: 2,
      inService: 1,
      waitLowMs: 10 * MIN,
      waitHighMs: 20 * MIN,
      updatedAt: NOW - 2 * MIN,
    };
    const live = {
      waiting: 2,
      inService: 1,
      waitLowMs: 8 * MIN,
      waitHighMs: 18 * MIN,
      updatedAt: NOW,
    };
    expect(waitRangeAt(snapshot, NOW)).toEqual({
      lowMs: 8 * MIN,
      highMs: 18 * MIN,
    });
    expect(waitText(snapshot, NOW)).toBe(waitText(live, NOW));
  });

  it("with nobody at a counter the wait doesn't fall (the DO's doesn't either)", () => {
    const s = {
      waiting: 2,
      inService: 0,
      waitLowMs: 10 * MIN,
      waitHighMs: 20 * MIN,
      updatedAt: NOW - 10 * MIN,
    };
    expect(waitRangeAt(s, NOW)).toEqual({ lowMs: 10 * MIN, highMs: 20 * MIN });
  });

  it("phone review 4: 86 waiting, snapshot 2 h old, never 'under a minute'", () => {
    // Simulator queue: staff stopped calling at 13:40 with 86 waiting and
    // someone at the counter; ~1.2 min a person, 95–115 min for a joiner.
    const s = {
      waiting: 86,
      inService: 1,
      waitLowMs: 95 * MIN,
      waitHighMs: 115 * MIN,
      updatedAt: NOW - 120 * MIN,
    };
    const r = waitRangeAt(s, NOW);
    const mid = ((r?.lowMs ?? 0) + (r?.highMs ?? 0)) / 2;
    // At least (86 + 0.25) per-person times are still to come.
    expect(mid).toBeGreaterThanOrEqual(((86 + 0.25) / 87) * 105 * MIN - 1);
    expect(mid).toBeLessThanOrEqual(105 * MIN);
    expect(waitText(s, NOW)).toBe("~1 h 44 min");
    expect(waitSummary(s, NOW)).toBe("86 waiting · ~1 h 44 min");
    expect(waitIsStale(s, NOW)).toBe(true);
    // The same queue 1 min after its last change: fresh.
    expect(waitIsStale({ ...s, updatedAt: NOW - MIN }, NOW)).toBe(false);
  });

  it("someone alone at the counter: 'Next in' stops at a quarter of a service", () => {
    const s = {
      waiting: 0,
      inService: 1,
      waitLowMs: 4 * MIN,
      waitHighMs: 6 * MIN,
      updatedAt: NOW - 60 * MIN,
    };
    expect(waitRangeAt(s, NOW)).toEqual({
      lowMs: 4 * MIN - 3.75 * MIN,
      highMs: 6 * MIN - 3.75 * MIN,
    });
  });

  it("stale: no change for max(30 min, 2 per-person times) with people waiting", () => {
    const quick = {
      waiting: 3,
      inService: 1,
      waitLowMs: 6 * MIN,
      waitHighMs: 10 * MIN,
    };
    expect(waitIsStale({ ...quick, updatedAt: NOW - 29 * MIN }, NOW)).toBe(
      false,
    );
    expect(waitIsStale({ ...quick, updatedAt: NOW - 31 * MIN }, NOW)).toBe(
      true,
    );
    // A slow doctor: 40 min a person, 2 waiting; 60 min without a call is normal.
    const slow = {
      waiting: 2,
      inService: 1,
      waitLowMs: 100 * MIN,
      waitHighMs: 140 * MIN,
    };
    expect(waitIsStale({ ...slow, updatedAt: NOW - 60 * MIN }, NOW)).toBe(
      false,
    );
    expect(waitIsStale({ ...slow, updatedAt: NOW - 81 * MIN }, NOW)).toBe(true);
    // Nobody waiting and nobody with staff: "No wait" never goes stale.
    expect(
      waitIsStale(
        { waiting: 0, inService: 0, waitLowMs: 0, waitHighMs: 0, updatedAt: 0 },
        NOW,
      ),
    ).toBe(false);
  });

  it("waitSortKey: fresh waits first, then stale, then unknown", () => {
    const fresh = {
      waiting: 3,
      inService: 1,
      waitLowMs: 30 * MIN,
      waitHighMs: 40 * MIN,
      updatedAt: NOW,
    };
    const stalled = {
      waiting: 86,
      inService: 1,
      waitLowMs: 95 * MIN,
      waitHighMs: 115 * MIN,
      updatedAt: NOW - 120 * MIN,
    };
    const unknown = { waiting: 3, waitLowMs: null, waitHighMs: null };
    const none = { waiting: 0, inService: 0, waitLowMs: 0, waitHighMs: 0 };
    const keys = [stalled, unknown, fresh, none].map((s) =>
      waitSortKey(s, NOW),
    );
    const order = [0, 1, 2, 3].sort((a, b) =>
      compareWaitKeys(keys[a], keys[b]),
    );
    expect(order).toEqual([3, 2, 0, 1]);
  });

  it("approxDuration formats the midpoint", () => {
    expect(approxDuration(0, 20_000)).toBe("< 1 min");
    expect(approxDuration(60 * MIN, 80 * MIN)).toBe("~1 h 10 min");
    expect(approxDuration(120 * MIN, 120 * MIN)).toBe("~2 h");
  });
});
