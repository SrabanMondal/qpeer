import { describe, expect, it } from "vitest";
import type { MapBusiness, MapQueue } from "./map";
import {
  closedReasons,
  kindCounts,
  matchingKinds,
  placeMatches,
  placeNoun,
  rankByName,
  searchKind,
  searchPlaces,
  searchWords,
} from "./place-search";

const MIN = 60_000;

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
    address: "Gandhi Nagar, Jammu",
    location: { lat: 32.7266, lng: 74.857 },
    isOpenNow: true,
    opensAt: null,
    summary: {
      waiting: 3,
      waitLowMs: 10 * MIN,
      waitHighMs: 20 * MIN,
      anyOpen: queues.some((q) => q.isOpen),
    },
    ...over,
    queues,
  };
}

const closedQueue = queue({
  isOpen: false,
  waiting: 0,
  waitLowMs: null,
  waitHighMs: null,
});

describe("searchWords", () => {
  it("lower-cases, drops accents and splits on punctuation", () => {
    expect(searchWords("Dr. Mehta's  Clinic")).toEqual([
      "dr",
      "mehta",
      "s",
      "clinic",
    ]);
    expect(searchWords("Café–Salon")).toEqual(["cafe", "salon"]);
    expect(searchWords("   ")).toEqual([]);
  });
});

describe("placeMatches", () => {
  const sapna = biz({
    id: "s",
    name: "Sapna Beauty Salon",
    category: "salon",
    address: "Trikuta Nagar, Jammu",
    queues: [queue({ name: "Haircut" })],
  });

  it("matches word starts of the name, address and queue names", () => {
    expect(placeMatches(sapna, "sap")).toBe(true);
    expect(placeMatches(sapna, "trikuta")).toBe(true);
    expect(placeMatches(sapna, "haircut")).toBe(true);
    expect(placeMatches(sapna, "apna")).toBe(false);
  });

  it("needs every word typed", () => {
    expect(placeMatches(sapna, "sapna salon")).toBe(true);
    expect(placeMatches(sapna, "sapna clinic")).toBe(false);
  });

  it("matches the kind and its everyday words", () => {
    expect(placeMatches(sapna, "salon")).toBe(true);
    expect(placeMatches(sapna, "barber")).toBe(true);
    expect(placeMatches(sapna, "parlour")).toBe(true);
    const clinic = biz({ id: "c", name: "Dr. Mehta" });
    expect(placeMatches(clinic, "doctor")).toBe(true);
    expect(placeMatches(clinic, "OPD")).toBe(true);
    const office = biz({ id: "g", name: "RTO Jammu", category: "government" });
    expect(placeMatches(office, "passport")).toBe(true);
    expect(placeMatches(office, "tehsil")).toBe(true);
  });

  it("matches nothing for an empty search", () => {
    expect(placeMatches(sapna, "  ")).toBe(false);
  });
});

describe("searchPlaces / rankByName", () => {
  const items = [
    biz({ id: "a", name: "Glam Studio", category: "salon" }),
    biz({ id: "b", name: "Sapna Beauty Salon", category: "salon" }),
    biz({ id: "c", name: "Saini Auto Service", category: "service_centre" }),
    biz({ id: "d", name: "City Lab", category: "lab" }),
  ];

  it("keeps the given order", () => {
    expect(searchPlaces(items, "salon").map((b) => b.id)).toEqual(["a", "b"]);
    expect(searchPlaces(items, "").map((b) => b.id)).toEqual([]);
  });

  it("puts names that start with the search first", () => {
    expect(rankByName(items, "sa").map((b) => b.id)).toEqual(["b", "c", "a"]);
  });
});

describe("matchingKinds / searchKind", () => {
  it("lists every kind a partial search could mean", () => {
    expect(matchingKinds("sa")).toEqual(["salon"]);
    expect(matchingKinds("s")).toEqual(["service_centre", "salon"]);
    expect(matchingKinds("atm")).toEqual(["bank"]);
    expect(matchingKinds("")).toEqual([]);
  });

  it("names one kind only for whole words", () => {
    expect(searchKind("salon")).toBe("salon");
    expect(searchKind("Barber")).toBe("salon");
    expect(searchKind("passport office")).toBe("government");
    expect(searchKind("sal")).toBeNull();
    expect(searchKind("Sapna")).toBeNull();
  });
});

describe("placeNoun", () => {
  it("is singular for one", () => {
    expect(placeNoun("salon", 1)).toBe("salon");
    expect(placeNoun("salon", 6)).toBe("salons");
    expect(placeNoun("government", 2)).toBe("government offices");
    expect(placeNoun(null, 0)).toBe("places");
    expect(placeNoun("other", 1)).toBe("place");
  });
});

describe("kindCounts", () => {
  it("counts places and the ones someone can join now", () => {
    const counts = kindCounts([
      biz({ id: "a" }),
      biz({ id: "b", queues: [closedQueue] }),
      biz({ id: "c", category: "bank" }),
    ]);
    expect(counts.clinic).toEqual({ total: 2, open: 1 });
    expect(counts.bank).toEqual({ total: 1, open: 1 });
    expect(counts.salon).toEqual({ total: 0, open: 0 });
  });
});

describe("closedReasons", () => {
  it("says only what the data knows", () => {
    const r = closedReasons([
      biz({ id: "a", queues: [closedQueue], isOpenNow: true }),
      biz({
        id: "b",
        queues: [closedQueue],
        isOpenNow: false,
        opensAt: 2000,
      }),
      biz({
        id: "c",
        queues: [closedQueue],
        isOpenNow: false,
        opensAt: 1000,
      }),
      biz({ id: "d", queues: [queue({ isPaused: true })] }),
      biz({ id: "e" }),
    ]);
    expect(r).toEqual({
      open: 1,
      notOpenYet: 1,
      paused: 1,
      outsideHours: 2,
      firstOpensAt: 1000,
    });
  });
});
