import { describe, expect, it } from "vitest";
import { MAP_MIN_TAP, pickMapTap, pillSortKey, tapRect } from "./map-pins";

type F = { properties: Record<string, unknown> };
const pill = (id: string, selected = false): F => ({
  properties: { id, image: `pill:${id}`, selected },
});
const cluster = (count: number): F => ({
  properties: { cluster: true, cluster_id: count, point_count: count },
});
const none: F[] = [];

describe("pillSortKey", () => {
  it("puts the selected pill first, whatever its state", () => {
    expect(pillSortKey("closed", null, true)).toBeLessThan(
      pillSortKey("open", 0),
    );
  });

  it("orders open places by shortest wait", () => {
    expect(pillSortKey("open", 0)).toBeLessThan(pillSortKey("open", 8));
    expect(pillSortKey("open", 8)).toBeLessThan(pillSortKey("open", 29));
    expect(pillSortKey("open", 4.4)).toBe(4);
  });

  it("puts unknown waits after known ones, then paused, then closed", () => {
    const keys = [
      pillSortKey("open", 600),
      pillSortKey("open", null),
      pillSortKey("paused", 3),
      pillSortKey("closed", null),
    ];
    expect([...keys].sort((a, b) => a - b)).toEqual(keys);
    // A very long wait never sorts after an unknown one.
    expect(pillSortKey("open", 5000)).toBeLessThan(pillSortKey("open", null));
  });

  it("treats a non-finite wait as unknown", () => {
    expect(pillSortKey("open", Number.NaN)).toBe(pillSortKey("open", null));
  });
});

describe("tapRect", () => {
  it("is [top, left, bottom, right] around the tap", () => {
    expect(tapRect(100, 50, 22, 7)).toEqual([43, 78, 57, 122]);
  });

  it("spans the minimum tap size", () => {
    const [top, left, bottom, right] = tapRect(0, 0, 22, 22);
    expect(bottom - top).toBe(MAP_MIN_TAP);
    expect(right - left).toBe(MAP_MIN_TAP);
  });
});

describe("pickMapTap", () => {
  it("is null on the empty map", () => {
    expect(
      pickMapTap({ exact: none, nearPills: none, nearDots: none }),
    ).toBeNull();
  });

  it("opens the cluster when the tap is inside its bubble, even next to a pill", () => {
    // The old 44 × 44 hitbox picked the pill above a cluster (bug 3).
    const c = cluster(5);
    expect(
      pickMapTap({
        exact: [pill("a"), c],
        nearPills: [pill("a")],
        nearDots: none,
      }),
    ).toEqual({ kind: "cluster", feature: c });
  });

  it("selects a pill hit exactly", () => {
    expect(
      pickMapTap({ exact: [pill("a")], nearPills: none, nearDots: none }),
    ).toEqual({ kind: "place", id: "a" });
  });

  it("keeps the selected pill on top of a cluster and other pills", () => {
    expect(
      pickMapTap({
        exact: [cluster(3), pill("a"), pill("b", true)],
        nearPills: none,
        nearDots: none,
      }),
    ).toEqual({ kind: "place", id: "b" });
  });

  it("uses the pill margin only when nothing is hit exactly", () => {
    expect(
      pickMapTap({
        exact: none,
        nearPills: [pill("a")],
        nearDots: [pill("b")],
      }),
    ).toEqual({ kind: "place", id: "a" });
    expect(
      pickMapTap({
        exact: none,
        nearPills: [pill("a"), pill("b", true)],
        nearDots: none,
      }),
    ).toEqual({ kind: "place", id: "b" });
  });

  it("reaches a place whose pill is hidden through its dot", () => {
    expect(
      pickMapTap({ exact: none, nearPills: none, nearDots: [pill("c")] }),
    ).toEqual({ kind: "place", id: "c" });
  });

  it("a tap right on a hidden place's dot beats the neighbour's pill", () => {
    // Phone check 2026-12-12: the dot sat inside a neighbour's pill box.
    expect(
      pickMapTap({
        exact: [pill("a")],
        nearPills: [pill("a")],
        nearDots: [pill("a"), pill("c")],
        tightDots: [pill("c")],
      }),
    ).toEqual({ kind: "place", id: "c" });
  });

  it("ignores features without a place id", () => {
    expect(
      pickMapTap({
        exact: [{ properties: {} }],
        nearPills: none,
        nearDots: [{ properties: { id: 7 } }],
      }),
    ).toBeNull();
  });
});
