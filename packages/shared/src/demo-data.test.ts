import { describe, expect, it } from "vitest";
import {
  type DemoQueueProfile,
  demoCrowdProfile,
  generateDemoHistory,
  makeDemoRng,
} from "./demo-data";
import { istLocalTime, type WeeklyHours } from "./hours";
import { buildAnalytics } from "./insights";

const HOUR = 3_600_000;

function ist(y: number, mo: number, d: number, h = 0, mi = 0): number {
  return Date.UTC(y, mo - 1, d, h, mi) - 5.5 * HOUR;
}

const NOW = ist(2026, 11, 12, 15, 30);

const clinicHours: WeeklyHours = {
  mon: [
    { from: "09:00", to: "13:00" },
    { from: "17:00", to: "20:30" },
  ],
  tue: [
    { from: "09:00", to: "13:00" },
    { from: "17:00", to: "20:30" },
  ],
  wed: [{ from: "09:00", to: "18:00" }],
  thu: [{ from: "09:00", to: "18:00" }],
  fri: [{ from: "09:00", to: "18:00" }],
  sat: [{ from: "09:00", to: "14:00" }],
  sun: [],
};

const clinic: DemoQueueProfile = {
  queueId: "q-clinic",
  businessId: "b-clinic",
  category: "clinic",
  hours: clinicHours,
  baseJoinsPerHour: 6,
  serviceMin: 5,
  reservationFeePaise: 2000,
  priorityFeePaise: 10000,
  priorityCancelRefundPct: 50,
};

/** The first analytics hour of a history (what the API reads as `firstDataAt`). */
function firstHour(rows: readonly { hourStart: number }[]): number | null {
  return rows.length > 0 ? Math.min(...rows.map((r) => r.hourStart)) : null;
}

const opts = {
  now: NOW,
  weeks: 6,
  seed: "test",
  businessSharePct: 70,
  paymentIdPrefix: "pay-",
  customerUserId: "demo-customer",
};

describe("demo history generator (DEM-02, DEM-03)", () => {
  const h = generateDemoHistory([clinic], opts);

  it("is deterministic for the same seed and different for another", () => {
    expect(generateDemoHistory([clinic], opts)).toEqual(h);
    expect(
      generateDemoHistory([clinic], { ...opts, seed: "other" }).analytics,
    ).not.toEqual(h.analytics);
    const a = makeDemoRng("x");
    const b = makeDemoRng("x");
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it("only finished hours inside the opening hours, 6 weeks back", () => {
    const currentHour = ist(2026, 11, 12, 15);
    expect(h.analytics.length).toBeGreaterThan(200);
    for (const r of h.analytics) {
      expect(r.hourStart + HOUR).toBeLessThanOrEqual(currentHour);
      // IST hour starts (UTC+05:30)
      expect((r.hourStart + 5.5 * HOUR) % HOUR).toBe(0);
      const { day, time } = istLocalTime(r.hourStart);
      expect(day).not.toBe("sun");
      const hour = Number(time.slice(0, 2));
      expect(
        clinicHours[day].some(
          (x) => Number(x.from.slice(0, 2)) <= hour && x.to > time,
        ),
      ).toBe(true);
      expect(r.served + r.noShows + r.leaves + r.cancels).toBe(r.joins);
      expect(r.etaHits).toBeLessThanOrEqual(r.etaTotal);
    }
    const first = Math.min(...h.analytics.map((r) => r.hourStart));
    expect(NOW - first).toBeGreaterThan(41 * 24 * HOUR);
    expect(NOW - first).toBeLessThan(43 * 24 * HOUR);
  });

  it("trends up slowly and peaks on weekday mornings with a lunch dip", () => {
    const joinsBy = (pred: (hour: number, day: string) => boolean) =>
      h.analytics
        .filter((r) => {
          const { day, time } = istLocalTime(r.hourStart);
          return pred(Number(time.slice(0, 2)), day);
        })
        .reduce((s, r) => s + r.joins, 0);
    const morning = joinsBy((hr, d) => d === "wed" && hr >= 10 && hr < 12) / 2;
    const lunch = joinsBy((hr, d) => d === "wed" && hr >= 13 && hr < 15) / 2;
    expect(morning).toBeGreaterThan(lunch * 2);
    const weekMs = 7 * 24 * HOUR;
    const inWeek = (k: number) =>
      h.analytics
        .filter(
          (r) =>
            r.hourStart >= NOW - k * weekMs &&
            r.hourStart < NOW - (k - 1) * weekMs,
        )
        .reduce((s, r) => s + r.joins, 0);
    expect(inWeek(2)).toBeGreaterThan(inWeek(6));
  });

  it("payments and ledger follow the money rules (70/30, refunds, forfeits)", () => {
    expect(h.payments.length).toBeGreaterThan(10);
    const kinds = new Set(h.payments.map((p) => p.status));
    expect(kinds).toEqual(new Set(["allocated", "refunded", "forfeited"]));
    for (const p of h.payments) {
      const rows = h.ledger.filter((l) => l.paymentId === p.id);
      const sum = (k: string) =>
        rows.filter((l) => l.kind === k).reduce((s, l) => s + l.amountPaise, 0);
      const net = sum("capture") + sum("refund");
      expect(sum("business_share") + sum("platform_share")).toBe(net);
      expect(sum("capture")).toBe(p.amountPaise);
      expect(rows.every((l) => l.at <= NOW && l.at >= p.createdAt)).toBe(true);
      if (p.status === "refunded") {
        expect(-sum("refund")).toBe(p.refundPaise);
        if (p.kind === "priority") expect(p.refundPaise).toBe(5000);
      }
      if (p.status === "forfeited") {
        expect(
          rows.some((l) => l.kind === "forfeit" && l.amountPaise === 0),
        ).toBe(true);
        expect(sum("business_share")).toBe(Math.floor(p.amountPaise * 0.7));
      }
    }
    expect(new Set(h.ledger.map((l) => l.id)).size).toBe(h.ledger.length);
  });

  it("gives the owner something to read on the Insights tab", () => {
    const r = buildAnalytics(h.analytics, {
      now: NOW,
      rangeDays: 28,
      firstDataAt: firstHour(h.analytics),
    });
    expect(r.totals.avgWaitMs).not.toBeNull();
    expect(r.totals.etaAccuracyPct).toBeGreaterThanOrEqual(70);
    expect(r.totals.etaAccuracyPct).toBeLessThanOrEqual(90);
    expect(r.insights.length).toBeGreaterThan(0);
    expect(r.insights[0]?.kind).toBe("busiest");
  });

  it("6 weeks of history: 7 days compare, 28 days do not (no false jump)", () => {
    const firstDataAt = firstHour(h.analytics);
    const week = buildAnalytics(h.analytics, {
      now: NOW,
      rangeDays: 7,
      firstDataAt,
    });
    expect(week.previous.served).toBeGreaterThan(0);
    const month = buildAnalytics(h.analytics, {
      now: NOW,
      rangeDays: 28,
      firstDataAt,
    });
    expect(month.previous.served).toBe(0);
    expect(month.insights.every((i) => i.kind === "busiest")).toBe(true);
  });

  it("gives every open hour its open time (the opening ranges)", () => {
    for (const r of h.analytics) {
      const { day, time } = istLocalTime(r.hourStart);
      // Mon/Tue 20:00–20:30 is half an hour; every other open hour is whole.
      const half = (day === "mon" || day === "tue") && time === "20:00";
      expect(r.openMs).toBe(half ? 30 * 60_000 : HOUR);
    }
    const r = buildAnalytics(h.analytics, {
      now: NOW,
      rangeDays: 28,
      firstDataAt: firstHour(h.analytics),
    });
    expect(r.utilisation?.busyPct).toBeGreaterThan(20);
    expect(r.utilisation?.busyPct).toBeLessThan(100);
  });
});

describe("demo crowd history (2026-12-18)", () => {
  const camera = demoCrowdProfile("b-clinic", "clinic", [5]);
  const h = generateDemoHistory([clinic], { ...opts, crowd: [camera] });

  it("leaves the queue history exactly as without a camera", () => {
    const plain = generateDemoHistory([clinic], opts);
    expect(h.analytics).toEqual(plain.analytics);
    expect(h.payments).toEqual(plain.payments);
    expect(plain.crowd).toEqual([]);
  });

  it("one camera hour per open hour, at least as many people as in the queue", () => {
    expect(h.crowd.length).toBe(h.analytics.length);
    for (const c of h.crowd) {
      const q = h.analytics.find((r) => r.hourStart === c.hourStart);
      expect(q).toBeDefined();
      expect(c.samples).toBe(Math.round((q?.openMs ?? 0) / 60_000));
      expect(c.peakCount).toBeGreaterThanOrEqual(c.sumCount / c.samples);
      expect(c.openSumCount).toBeGreaterThanOrEqual(c.openSumWaiting);
      expect(c.peakWaitMin).toBeGreaterThanOrEqual(0);
    }
  });

  it("has the queue's daily shape and a believable QPeer share", () => {
    const r = buildAnalytics(h.analytics, {
      now: NOW,
      rangeDays: 28,
      crowd: h.crowd,
      firstDataAt: firstHour(h.analytics),
    });
    const c = r.crowd;
    expect(c).not.toBeNull();
    const wed = c?.strip.days.find((d) => d.weekday === "wed")?.avgPresent;
    // Morning peak above the lunch dip, like the joins.
    expect(wed?.[10] ?? 0).toBeGreaterThan(wed?.[14] ?? 0);
    // Clinic: 1.5 people per customer, 45 % in QPeer → about 3 in 10.
    expect(c?.queueSharePct).toBeGreaterThanOrEqual(20);
    expect(c?.queueSharePct).toBeLessThanOrEqual(40);
    expect(c?.visitorsPerDay).toBeGreaterThan(0);
    expect(r.weeks?.every((w) => w.avgPresent !== null)).toBe(true);
  });

  it("is deterministic", () => {
    expect(
      generateDemoHistory([clinic], { ...opts, crowd: [camera] }).crowd,
    ).toEqual(h.crowd);
  });
});
