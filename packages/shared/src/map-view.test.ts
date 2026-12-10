import { describe, expect, it } from "vitest";
import { type MapBusiness, MapQuery, type MapQueue } from "./map";
import {
  boxFromCorners,
  businessShownWait,
  clampMapBox,
  LIST_RADIUS_KM,
  listBox,
  liveQueueRows,
  mapQueryString,
  markerFeatures,
  markerLabel,
  markerStatus,
  queueShownWait,
  shortWait,
  sortBusinesses,
  summarizeQueues,
  withinRadius,
} from "./map-view";

const MIN = 60_000;
const T = Date.UTC(2026, 11, 10, 10, 0);

function queue(over: Partial<MapQueue> = {}): MapQueue {
  return {
    id: "q1",
    name: "OPD",
    isOpen: true,
    isPaused: false,
    waiting: 3,
    waitLowMs: 10 * MIN,
    waitHighMs: 20 * MIN,
    updatedAt: 1,
    ...over,
  };
}

function biz(over: Partial<MapBusiness> & { id: string }): MapBusiness {
  const queues = over.queues ?? [queue()];
  return {
    name: over.id,
    category: "clinic",
    address: "Jammu",
    location: { lat: 32.7266, lng: 74.857 },
    isOpenNow: true,
    queues,
    summary: {
      waiting: queues.reduce((n, q) => n + q.waiting, 0),
      waitLowMs: 10 * MIN,
      waitHighMs: 20 * MIN,
      anyOpen: queues.some((q) => q.isOpen),
    },
    ...over,
  };
}

describe("listBox / withinRadius (List view reach)", () => {
  const centre = { lat: 32.7266, lng: 74.857 };
  // ~10 km north-east of the centre (Billu Barbar on the device check).
  const far = biz({ id: "far", location: { lat: 32.79, lng: 74.93 } });
  const tooFar = biz({ id: "too-far", location: { lat: 33.1, lng: 74.857 } });

  it("covers ~25 km around the centre, whatever the map zoom, within the API limit", () => {
    const b = listBox(centre);
    expect(b.maxLat - b.minLat).toBeGreaterThan((2 * LIST_RADIUS_KM) / 112);
    expect(b.maxLat - b.minLat).toBeLessThanOrEqual(1.5);
    expect(b.maxLng - b.minLng).toBeLessThanOrEqual(1.5);
    expect(b.minLat).toBeLessThan(far.location.lat);
    expect(b.maxLat).toBeGreaterThan(far.location.lat);
    expect(b.maxLng).toBeGreaterThan(far.location.lng);
    expect(MapQuery.safeParse(b).success).toBe(true);
  });

  it("a huge radius is clamped to the API's 1.5° per side", () => {
    const b = listBox(centre, 500);
    expect(b.maxLat - b.minLat).toBeLessThanOrEqual(1.5);
    expect(b.maxLng - b.minLng).toBeLessThanOrEqual(1.5);
  });

  it("small moves of the centre give the same box (same query)", () => {
    expect(listBox({ lat: 32.7266, lng: 74.857 })).toEqual(
      listBox({ lat: 32.7281, lng: 74.8589 }),
    );
  });

  it("keeps businesses within the radius only", () => {
    expect(withinRadius([far, tooFar], centre).map((b) => b.id)).toEqual([
      "far",
    ]);
  });
});

describe("boxFromCorners / clampMapBox (MAP-03)", () => {
  it("orders corners given as [lng, lat]", () => {
    expect(boxFromCorners([74.9, 32.8], [74.8, 32.7])).toEqual({
      minLat: 32.7,
      minLng: 74.8,
      maxLat: 32.8,
      maxLng: 74.9,
    });
  });

  it("snaps a small box outwards and leaves it unclamped", () => {
    const { box, clamped } = clampMapBox({
      minLat: 32.70049,
      minLng: 74.80051,
      maxLat: 32.75012,
      maxLng: 74.90001,
    });
    expect(clamped).toBe(false);
    expect(box).toEqual({
      minLat: 32.7,
      minLng: 74.8,
      maxLat: 32.751,
      maxLng: 74.901,
    });
  });

  it("small pans inside the grid give the same box", () => {
    const a = clampMapBox({
      minLat: 32.7001,
      minLng: 74.8001,
      maxLat: 32.7501,
      maxLng: 74.8501,
    });
    const b = clampMapBox({
      minLat: 32.7004,
      minLng: 74.8004,
      maxLat: 32.7504,
      maxLng: 74.8504,
    });
    expect(a.box).toEqual(b.box);
  });

  it("clamps a zoomed-out view around its centre so the API accepts it", () => {
    const { box, clamped } = clampMapBox({
      minLat: 30,
      minLng: 72,
      maxLat: 35,
      maxLng: 78,
    });
    expect(clamped).toBe(true);
    expect(box.maxLat - box.minLat).toBeLessThanOrEqual(1.5);
    expect(box.maxLng - box.minLng).toBeLessThanOrEqual(1.5);
    expect((box.minLat + box.maxLat) / 2).toBeCloseTo(32.5, 2);
    expect((box.minLng + box.maxLng) / 2).toBeCloseTo(75, 2);
    const q = MapQuery.safeParse(
      Object.fromEntries(
        mapQueryString(box)
          .split("&")
          .map((p) => p.split("=")),
      ),
    );
    expect(q.success).toBe(true);
  });

  it("keeps the box inside the world", () => {
    const { box } = clampMapBox({
      minLat: 89.9995,
      minLng: 179.9995,
      maxLat: 90,
      maxLng: 180,
    });
    expect(box.maxLat).toBe(90);
    expect(box.maxLng).toBe(180);
  });
});

describe("mapQueryString", () => {
  const box = { minLat: 32.7, minLng: 74.8, maxLat: 32.8, maxLng: 74.9 };
  it("adds filters only when set", () => {
    expect(mapQueryString(box)).toBe(
      "minLat=32.7&minLng=74.8&maxLat=32.8&maxLng=74.9",
    );
    expect(mapQueryString(box, { category: "lab", openNow: true })).toBe(
      "minLat=32.7&minLng=74.8&maxLat=32.8&maxLng=74.9&category=lab&openNow=1",
    );
    expect(mapQueryString(box, { category: null, openNow: false })).toBe(
      "minLat=32.7&minLng=74.8&maxLat=32.8&maxLng=74.9",
    );
  });
});

describe("marker status and label (MAP-02)", () => {
  it("open with a known wait", () => {
    const b = biz({ id: "a", queues: [queue({ waiting: 12 })] });
    b.summary = {
      waiting: 12,
      waitLowMs: 20 * MIN,
      waitHighMs: 30 * MIN,
      anyOpen: true,
    };
    expect(markerStatus(b)).toBe("open");
    expect(markerLabel(b, 0)).toBe("~25 min");
  });

  it("open with an unknown wait", () => {
    const b = biz({ id: "a" });
    b.summary = {
      waiting: 4,
      waitLowMs: null,
      waitHighMs: null,
      anyOpen: true,
    };
    expect(markerLabel(b, 0)).toBe("4 waiting");
  });

  it("B19: nobody waiting → No wait; someone at the counter → Next in", () => {
    const b = biz({ id: "a" });
    b.summary = {
      waiting: 0,
      waitLowMs: 2 * MIN,
      waitHighMs: 8 * MIN,
      anyOpen: true,
      inService: 0,
      updatedAt: 0,
    };
    expect(markerLabel(b, 0)).toBe("No wait");
    b.summary.inService = 1;
    expect(markerLabel(b, 0)).toBe("Next in ~5 min");
    // A 2-minute-old snapshot shows the wait as of now.
    expect(markerLabel(b, 2 * MIN)).toBe("Next in ~3 min");
  });

  it("paused when every open queue is paused", () => {
    const b = biz({
      id: "a",
      queues: [queue({ isPaused: true }), queue({ id: "q2", isOpen: false })],
    });
    b.summary = {
      waiting: 3,
      waitLowMs: null,
      waitHighMs: null,
      anyOpen: true,
    };
    expect(markerStatus(b)).toBe("paused");
    expect(markerLabel(b, 0)).toBe("Paused");
  });

  it("open when one open queue is not paused", () => {
    const b = biz({
      id: "a",
      queues: [queue({ isPaused: true }), queue({ id: "q2" })],
    });
    expect(markerStatus(b)).toBe("open");
  });

  it("closed when no queue is open", () => {
    const b = biz({ id: "a", queues: [queue({ isOpen: false })] });
    b.summary = {
      waiting: 0,
      waitLowMs: null,
      waitHighMs: null,
      anyOpen: false,
    };
    expect(markerStatus(b)).toBe("closed");
    expect(markerLabel(b, 0)).toBe("Closed");
  });

  it("short waits", () => {
    expect(shortWait(null, 5 * MIN)).toBeNull();
    expect(shortWait(0, 20_000)).toBe("< 1 min");
    expect(shortWait(60 * MIN, 80 * MIN)).toBe("~1 h 10 min");
    expect(shortWait(120 * MIN, 120 * MIN)).toBe("~2 h");
  });
});

describe("markerFeatures", () => {
  it("builds [lng, lat] point features with id, label and status", () => {
    const fc = markerFeatures(
      [biz({ id: "a", location: { lat: 32.1, lng: 74.2 } })],
      0,
    );
    expect(fc.type).toBe("FeatureCollection");
    expect(fc.features).toEqual([
      {
        type: "Feature",
        id: "a",
        geometry: { type: "Point", coordinates: [74.2, 32.1] },
        properties: { id: "a", label: "~15 min", status: "open" },
      },
    ]);
  });
});

describe("sortBusinesses (MAP-04)", () => {
  const origin = { lat: 32.7266, lng: 74.857 };
  const near = biz({ id: "Near", location: { lat: 32.7276, lng: 74.857 } });
  const far = biz({ id: "Far", location: { lat: 32.8266, lng: 74.857 } });
  const closed = biz({
    id: "Closed",
    location: { lat: 32.7266, lng: 74.858 },
    queues: [queue({ isOpen: false })],
  });
  closed.summary = {
    waiting: 0,
    waitLowMs: null,
    waitHighMs: null,
    anyOpen: false,
  };
  const quick = biz({ id: "Quick", location: { lat: 32.9, lng: 74.9 } });
  quick.summary = { ...quick.summary, waitLowMs: 1 * MIN, waitHighMs: 3 * MIN };
  const items = [far, closed, quick, near];

  it("by distance, with distances", () => {
    const rows = sortBusinesses(items, "distance", origin);
    expect(rows.map((r) => r.id)).toEqual(["Closed", "Near", "Far", "Quick"]);
    expect(rows[1].distanceM).toBeGreaterThan(100);
    expect(rows[1].distanceM).toBeLessThan(120);
  });

  it("by distance without a location falls back to name, distance null", () => {
    const rows = sortBusinesses(items, "distance", null);
    expect(rows.map((r) => r.id)).toEqual(["Closed", "Far", "Near", "Quick"]);
    expect(rows.every((r) => r.distanceM === null)).toBe(true);
  });

  it("by shortest wait: known waits first, closed last", () => {
    const rows = sortBusinesses(items, "wait", origin);
    expect(rows.map((r) => r.id)).toEqual(["Quick", "Far", "Near", "Closed"]);
  });

  it("phone review 4: a queue stalled 2 h with 86 waiting ranks after fresh waits", () => {
    const NOW = 1_800_000_000_000;
    const stalled = biz({ id: "Stalled", location: origin });
    stalled.summary = {
      waiting: 86,
      inService: 1,
      waitLowMs: 95 * MIN,
      waitHighMs: 115 * MIN,
      anyOpen: true,
      updatedAt: NOW - 120 * MIN,
    };
    const slow = biz({ id: "Slow", location: origin });
    slow.summary = {
      ...slow.summary,
      waitLowMs: 150 * MIN,
      waitHighMs: 170 * MIN,
      updatedAt: NOW - MIN,
    };
    const rows = sortBusinesses([stalled, closed, slow], "wait", origin, NOW);
    expect(rows.map((r) => r.id)).toEqual(["Slow", "Stalled", "Closed"]);
    // And its pill never says "< 1 min".
    expect(markerLabel(stalled, NOW)).toBe("~1 h 44 min");
  });

  it("by name", () => {
    expect(sortBusinesses(items, "name", origin).map((r) => r.id)).toEqual([
      "Closed",
      "Far",
      "Near",
      "Quick",
    ]);
  });

  it("does not change the input", () => {
    const copy = [...items];
    sortBusinesses(items, "name", null);
    expect(items).toEqual(copy);
  });
});

describe("crowd chain on the map (2026-12-10)", () => {
  /** An open queue with nobody waiting and nobody at a counter: "No wait". */
  const empty = queue({
    waiting: 0,
    inService: 0,
    waitLowMs: 2 * MIN,
    waitHighMs: 6 * MIN,
    updatedAt: T,
  });
  const crowdAt = (crowdWaitMin: number, updatedAt = T) => ({
    count: 24,
    crowdWaitMin,
    updatedAt,
  });
  const place = (over: Partial<MapBusiness> = {}) => {
    const queues = over.queues ?? [empty];
    return biz({
      id: "OPD",
      queues,
      summary: summarizeQueues(queues),
      ...over,
    });
  };

  it("summarizeQueues: the open, not paused queue with the shortest wait", () => {
    const a = queue({ id: "a", waiting: 4, waitLowMs: 20 * MIN, inService: 1 });
    const b = queue({
      id: "b",
      waiting: 1,
      waitLowMs: 5 * MIN,
      waitHighMs: 9 * MIN,
    });
    const paused = queue({ id: "p", isPaused: true, waitLowMs: 0 });
    expect(summarizeQueues([a, b, paused])).toEqual({
      waiting: 8,
      waitLowMs: 5 * MIN,
      waitHighMs: 9 * MIN,
      anyOpen: true,
      inService: 0,
      updatedAt: 1,
    });
  });

  it("'No wait' with a 32 min crowd: the crowd drives, one text", () => {
    const b = place({ crowd: crowdAt(32) });
    expect(businessShownWait(b, T)).toEqual({
      shownWaitMin: 32,
      level: "packed",
      waitSource: "crowd",
    });
    expect(markerLabel(b, T)).toBe("~32 min wait · Packed");
  });

  it("max of queue and crowd: a longer queue wait wins with its own level", () => {
    // 3 waiting, 10–20 min: midpoint 15.
    const b = place({ queues: [queue()], crowd: crowdAt(8) });
    expect(businessShownWait(b, T)).toEqual({
      shownWaitMin: 15,
      level: "busy",
      waitSource: "queue",
    });
    expect(markerLabel(b, T)).toBe("~15 min wait · Busy");
  });

  it("a stale crowd falls back to the queue alone (no level)", () => {
    const b = place({ crowd: crowdAt(32, T - 5 * MIN - 1) });
    expect(businessShownWait(b, T)).toEqual({
      shownWaitMin: 0,
      level: null,
      waitSource: "queue",
    });
    expect(markerLabel(b, T)).toBe("No wait");
    // Fresh at exactly 5 min.
    expect(
      businessShownWait(place({ crowd: crowdAt(32, T - 5 * MIN) }), T).level,
    ).toBe("packed");
  });

  it("an empty room with no wait reads 'No wait · Quiet'", () => {
    expect(markerLabel(place({ crowd: crowdAt(0) }), T)).toBe(
      "No wait · Quiet",
    );
  });

  it("paused or closed: the status, then the crowd's level", () => {
    const paused = place({
      queues: [{ ...empty, isPaused: true }],
      crowd: crowdAt(12),
    });
    expect(markerLabel(paused, T)).toBe("Paused · Busy");
    const closed = place({
      queues: [{ ...empty, isOpen: false, waitLowMs: null, waitHighMs: null }],
      crowd: crowdAt(40),
    });
    expect(markerLabel(closed, T)).toBe("Closed · Packed");
  });

  it("sort by wait uses the crowd-driven wait", () => {
    const crowded = place({ id: "Crowded", crowd: crowdAt(32) });
    const short = biz({ id: "Short" }); // 10–20 min
    expect(
      sortBusinesses([crowded, short], "wait", null, T).map((r) => r.id),
    ).toEqual(["Short", "Crowded"]);
  });

  it("business page queues and a queue line agree with the map", () => {
    const rows = liveQueueRows([
      {
        id: "q",
        businessId: "b",
        name: "OPD",
        status: "active",
        joinUrl: "qpeer://q/q",
        createdAt: 0,
        updatedAt: 0,
        live: {
          status: "open",
          nowServing: null,
          waiting: 0,
          waitLowMs: 2 * MIN,
          waitHighMs: 6 * MIN,
          updatedAt: T,
          inService: 0,
        },
      },
      {
        id: "old",
        businessId: "b",
        name: "Old",
        status: "archived",
        joinUrl: "qpeer://q/old",
        createdAt: 0,
        updatedAt: 0,
      },
    ]);
    expect(rows).toHaveLength(1);
    const pageWait = businessShownWait(
      { queues: rows, summary: summarizeQueues(rows), crowd: crowdAt(32) },
      T,
    );
    expect(pageWait).toEqual(
      businessShownWait(place({ crowd: crowdAt(32) }), T),
    );
    expect(
      queueShownWait(
        { waiting: 0, inService: 0, waitLowMs: 2 * MIN, waitHighMs: 6 * MIN },
        crowdAt(32),
        T,
      ).waitSource,
    ).toBe("crowd");
  });
});
