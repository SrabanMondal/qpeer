import { describe, expect, it } from "vitest";
import {
  CROWD_STALE_MS,
  CreateCrowdCounterBody,
  crowdAge,
  crowdChipText,
  crowdLevel,
  crowdLine,
  crowdSpoken,
  freshCrowd,
} from "./crowd";

const NOW = Date.UTC(2026, 11, 9, 10, 0);

describe("crowd level", () => {
  it("up to quietMax is quiet, up to busyMax is busy, above is packed", () => {
    expect(crowdLevel(0, 9, 12)).toBe("quiet");
    expect(crowdLevel(9, 9, 12)).toBe("quiet");
    expect(crowdLevel(10, 9, 12)).toBe("busy");
    expect(crowdLevel(12, 9, 12)).toBe("busy");
    expect(crowdLevel(13, 9, 12)).toBe("packed");
  });

  it("a reading older than 5 min is not shown", () => {
    const r = { level: "busy" as const, count: 11, updatedAt: NOW };
    expect(freshCrowd(r, NOW + CROWD_STALE_MS)).toEqual(r);
    expect(freshCrowd(r, NOW + CROWD_STALE_MS + 1)).toBeNull();
    expect(freshCrowd(null, NOW)).toBeNull();
  });

  it("counter body: busyMax must be above quietMax", () => {
    expect(
      CreateCrowdCounterBody.safeParse({
        label: "Hall",
        quietMax: 9,
        busyMax: 9,
      }).success,
    ).toBe(false);
    expect(
      CreateCrowdCounterBody.parse({
        label: " Hall ",
        quietMax: 9,
        busyMax: 12,
      }),
    ).toEqual({ label: "Hall", quietMax: 9, busyMax: 12 });
  });
});

describe("crowd words", () => {
  const c = { level: "packed" as const, count: 24, updatedAt: NOW - 70_000 };

  it("chip and page line", () => {
    expect(crowdChipText(c)).toBe("Packed · ~24 here");
    expect(crowdLine(c, NOW)).toBe("Packed · ~24 here · updated 1 min ago");
    expect(crowdLine({ ...c, updatedAt: NOW - 20_000 }, NOW)).toBe(
      "Packed · ~24 here · updated just now",
    );
  });

  it("age never goes negative (phone clock behind)", () => {
    expect(crowdAge(NOW + 5_000, NOW)).toBe("just now");
    expect(crowdAge(NOW - 4 * 60_000 - 59_000, NOW)).toBe("4 min ago");
  });

  it("spoken", () => {
    expect(crowdSpoken(c, NOW)).toBe(
      "Packed, about 24 people here, updated 1 min ago",
    );
    expect(crowdSpoken({ ...c, level: "quiet", count: 1 })).toBe(
      "Quiet, about 1 person here",
    );
  });
});
