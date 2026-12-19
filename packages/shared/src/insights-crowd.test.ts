import { describe, expect, it } from "vitest";
import {
  type AnalyticsHourRow,
  AnalyticsResponse,
  BUSY_MIN_OPEN_MS,
  buildAnalytics,
  busyShare,
  CROWD_INSIGHT_MIN_SAMPLES,
  type CrowdHourRow,
  crowdQueueShare,
  emptySums,
  inTenText,
  isIdlePattern,
  visitorsPerDay,
} from "./insights";

/*
 * Insights for crowd footfall, week trends and counter usage (2026-12-18).
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MIN = 60_000;

/** Epoch ms of an IST wall-clock time. Month is 1-based. */
function ist(y: number, mo: number, d: number, h = 0, mi = 0): number {
  return Date.UTC(y, mo - 1, d, h, mi) - 5.5 * HOUR;
}

/** Thursday 12 Nov 2026, 3:30 PM IST. 7 days start Fri 6 Nov. */
const NOW = ist(2026, 11, 12, 15, 30);

function row(
  hourStart: number,
  r: Partial<Omit<AnalyticsHourRow, "hourStart">> = {},
): AnalyticsHourRow {
  return { ...emptySums(), hourStart, ...r };
}

/** `n` served, each with a 4 min gap between calls and a 10 min wait. */
function served(hourStart: number, n: number, openMs?: number | null) {
  return row(hourStart, {
    joins: n,
    served: n,
    waits: n,
    sumWaitMs: n * 10 * MIN,
    intervals: n,
    sumIntervalMs: n * 4 * MIN,
    openMs,
  });
}

function cam(
  hourStart: number,
  present: number,
  o: { samples?: number; waiting?: number; peak?: number; open?: boolean } = {},
): CrowdHourRow {
  const samples = o.samples ?? 60;
  const open = o.open ?? true;
  return {
    hourStart,
    samples,
    sumCount: present * samples,
    peakCount: o.peak ?? present,
    sumWaitMin: present * 2 * samples,
    peakWaitMin: (o.peak ?? present) * 2,
    openSamples: open ? samples : 0,
    openSumCount: open ? present * samples : 0,
    openSumWaiting: open ? (o.waiting ?? 0) * samples : 0,
  };
}

function full(
  rows: AnalyticsHourRow[],
  crowd: CrowdHourRow[] = [],
  rangeDays: 7 | 28 = 7,
) {
  const r = buildAnalytics(rows, {
    now: NOW,
    rangeDays,
    crowd,
    firstDataAt: ist(2026, 1, 1),
  });
  AnalyticsResponse.parse({
    ...r,
    businessId: "b",
    queueId: null,
    rangeDays,
    hasData: true,
    firstDataAt: null,
    queues: [],
  });
  return r;
}

describe("shared math", () => {
  it("busy share = served × time per person ÷ open time, capped at 100", () => {
    // 6 served × 5 min in 1 h open → 50 %.
    expect(busyShare(6, 5 * MIN, HOUR)).toBe(50);
    // Two queues open the same hour count twice the open time.
    expect(busyShare(6, 5 * MIN, 2 * HOUR)).toBe(25);
    expect(busyShare(30, 5 * MIN, HOUR)).toBe(100);
    expect(busyShare(0, 5 * MIN, HOUR)).toBe(0);
    // Unknown time per person, or less than an hour open: no number.
    expect(busyShare(6, null, HOUR)).toBeNull();
    expect(busyShare(6, 5 * MIN, BUSY_MIN_OPEN_MS - 1)).toBeNull();
  });

  it("QPeer share of people present, at the same samples", () => {
    expect(crowdQueueShare(240, 600, 60)).toBe(40);
    expect(crowdQueueShare(700, 600, 60)).toBe(100);
    expect(crowdQueueShare(240, 600, 29)).toBeNull();
    expect(crowdQueueShare(0, 0, 60)).toBeNull();
    expect(inTenText(40)).toBe("about 4 in 10");
    expect(inTenText(3)).toBe("about 1 in 10");
    expect(inTenText(0)).toBe("about 0 in 10");
    expect(inTenText(100)).toBe("about 10 in 10");
  });

  it("visitors a day: person-minutes ÷ stay ÷ days (an estimate)", () => {
    // 10 people present for 3 h = 1,800 person-minutes; 15 min stay → 120.
    expect(visitorsPerDay(10 * 180, 180, 15 * MIN, 1)).toBe(120);
    expect(visitorsPerDay(10 * 180, 180, 15 * MIN, 2)).toBe(60);
    expect(visitorsPerDay(10 * 180, 179, 15 * MIN, 1)).toBeNull();
    expect(visitorsPerDay(10 * 180, 180, null, 1)).toBeNull();
    expect(visitorsPerDay(10 * 180, 180, 15 * MIN, 0)).toBeNull();
  });
});

describe("week by week", () => {
  it("groups 28 days in 4 blocks of 7, oldest first", () => {
    const from = ist(2026, 10, 16); // the 28-day range start
    const r = full(
      [
        served(from + 9 * HOUR, 25), // week 1
        served(from + 8 * DAY + 9 * HOUR, 10), // week 2 (too few for an average)
        served(from + 27 * DAY + 9 * HOUR, 30), // week 4 (today)
        served(from - DAY + 9 * HOUR, 99), // before the range
      ],
      [cam(from + 9 * HOUR, 8), cam(from + 22 * DAY + 10 * HOUR, 4)],
      28,
    );
    expect(r.weeks?.map((w) => w.date)).toEqual([
      "2026-10-16",
      "2026-10-23",
      "2026-10-30",
      "2026-11-06",
    ]);
    expect(r.weeks?.map((w) => w.served)).toEqual([25, 10, 0, 30]);
    expect(r.weeks?.map((w) => w.avgWaitMs)).toEqual([
      10 * MIN,
      null,
      null,
      10 * MIN,
    ]);
    expect(r.weeks?.map((w) => w.avgPresent)).toEqual([8, null, null, 4]);
  });

  it("7 days is one block", () => {
    const r = full([served(ist(2026, 11, 9, 9), 3)]);
    expect(r.weeks).toHaveLength(1);
    expect(r.weeks?.[0]?.weekStart).toBe(ist(2026, 11, 6));
  });
});

describe("counter usage", () => {
  it("is null when no hour has a known open time (old rows)", () => {
    const r = full([served(ist(2026, 11, 9, 9), 6, null)]);
    expect(r.utilisation).toBeNull();
  });

  it("uses only hours with a known open time, and lists idle hours", () => {
    const mon = (h: number) => ist(2026, 11, 9, h);
    const r = full([
      served(mon(9), 6, HOUR), // 6 × 4 min = 24 of 60 min
      served(mon(10), 9, HOUR), // 36 of 60 min
      row(mon(11), { openMs: HOUR }), // open, nobody served
      row(ist(2026, 11, 10, 11), { openMs: 45 * MIN }), // Tue, idle too
      row(mon(12), { openMs: 20 * MIN }), // under 30 min: not an open hour
      served(mon(13), 30, null), // unknown open time: left out
    ]);
    const u = r.utilisation;
    expect(u?.openMs).toBe(3 * HOUR + 65 * MIN);
    // (6 + 9) served × 4 min ÷ 245 min.
    expect(u?.busyPct).toBe(Math.round((15 * 4 * 100) / 245));
    expect(u?.openHours).toBe(4);
    expect(u?.idleHours).toBe(2);
    // Each was idle once only: a one-off, not a pattern, so not listed.
    expect(u?.quietest).toEqual([]);
  });

  it("puts the slot most often idle first", () => {
    const rows: AnalyticsHourRow[] = [];
    // 28 days: Fridays 16, 23, 30 Oct idle at 3 PM, 6 Nov served.
    for (const d of [16, 23, 30]) {
      rows.push(row(ist(2026, 10, d, 15), { openMs: HOUR }));
    }
    rows.push(served(ist(2026, 11, 6, 15), 2, HOUR));
    // Mondays 26 Oct and 2 Nov idle at 4 PM, 9 Nov too: 3 of 3.
    for (const [m, d] of [
      [10, 26],
      [11, 2],
      [11, 9],
    ] as const) {
      rows.push(row(ist(2026, m, d, 16), { openMs: HOUR }));
    }
    const r = full(rows, [], 28);
    expect(r.utilisation?.quietest).toEqual([
      { weekday: "mon", hour: 16, idle: 3, open: 3 },
      { weekday: "fri", hour: 15, idle: 3, open: 4 },
    ]);
  });

  it("lists a slot only when idle at least twice and at least half the times open", () => {
    const rows: AnalyticsHourRow[] = [];
    // Fri 11 PM: open once, idle once ("1 of 1"): too few.
    rows.push(row(ist(2026, 11, 6, 23), { openMs: HOUR }));
    // Fri 7 PM: open 4 times, idle once ("1 of 4"): too few.
    rows.push(row(ist(2026, 10, 16, 19), { openMs: HOUR }));
    for (const d of [23, 30]) {
      rows.push(served(ist(2026, 10, d, 19), 2, HOUR));
    }
    rows.push(served(ist(2026, 11, 6, 19), 2, HOUR));
    // Tue 10 AM: open 4 times, idle twice ("2 of 4"): exactly half, listed.
    for (const d of [20, 27]) {
      rows.push(row(ist(2026, 10, d, 10), { openMs: HOUR }));
    }
    rows.push(served(ist(2026, 11, 3, 10), 2, HOUR));
    rows.push(served(ist(2026, 11, 10, 10), 2, HOUR));
    // Wed 2 PM: open twice, idle once ("1 of 2"): half, but only once.
    rows.push(row(ist(2026, 11, 4, 14), { openMs: HOUR }));
    rows.push(served(ist(2026, 11, 11, 14), 2, HOUR));
    const r = full(rows, [], 28);
    expect(r.utilisation?.idleHours).toBe(5);
    expect(r.utilisation?.quietest).toEqual([
      { weekday: "tue", hour: 10, idle: 2, open: 4 },
    ]);

    // Nothing qualifies: an empty list (the app shows nothing).
    const none = full(
      [
        row(ist(2026, 11, 6, 23), { openMs: HOUR }),
        row(ist(2026, 11, 9, 9), { openMs: HOUR }),
      ],
      [],
      28,
    );
    expect(none.utilisation?.quietest).toEqual([]);
  });

  it("the idle rule: at least twice and at least half the times open", () => {
    const slot = (idle: number, open: number) =>
      isIdlePattern({ weekday: "mon", hour: 9, idle, open });
    expect(slot(1, 1)).toBe(false);
    expect(slot(1, 4)).toBe(false);
    expect(slot(2, 4)).toBe(true);
    expect(slot(2, 5)).toBe(false);
    expect(slot(3, 5)).toBe(true);
  });
});

describe("crowd section", () => {
  it("is null without camera data in the range", () => {
    const r = full(
      [served(ist(2026, 11, 9, 9), 3)],
      [
        cam(ist(2026, 10, 1, 9), 5), // long before the range
      ],
    );
    expect(r.crowd).toBeNull();
  });

  it("averages over the camera's minutes, peaks over every post", () => {
    const r = full(
      [served(ist(2026, 11, 9, 9), 25)],
      [
        cam(ist(2026, 11, 9, 9), 10, { waiting: 4, peak: 18 }),
        cam(ist(2026, 11, 9, 10), 4, { samples: 30, waiting: 1, peak: 6 }),
        cam(ist(2026, 11, 9, 22), 2, { open: false }),
      ],
    );
    const c = r.crowd;
    expect(c).not.toBeNull();
    // (600 + 120 + 120) ÷ 150 samples.
    expect(c?.avgPresent).toBe(5.6);
    expect(c?.peakPresent).toBe(18);
    expect(c?.peakAt).toBe(ist(2026, 11, 9, 9));
    expect(c?.cameraHours).toBe(2.5);
    // Waiting ÷ present only while a queue was open: (240 + 30) ÷ (600 + 120).
    expect(c?.queueSharePct).toBe(38);
    // Strip: Monday 9 AM 10, 10 AM 4, 10 PM 2; other hours null.
    const mon = c?.strip.days.find((d) => d.weekday === "mon");
    expect(mon?.avgPresent[9]).toBe(10);
    expect(mon?.avgPresent[10]).toBe(4);
    expect(mon?.avgPresent[11]).toBeNull();
    expect(c?.strip.fromHour).toBe(9);
    expect(c?.strip.toHour).toBe(23);
    expect(c?.strip.max).toBe(10);
  });

  it("estimates visitors a day only when the stay is known", () => {
    // 25 served: average wait 10 min + time per person 4 min = 14 min stay.
    const r = full(
      [served(ist(2026, 11, 9, 9), 25)],
      [0, 1, 2].map((h) => cam(ist(2026, 11, 9, 9 + h), 7)),
    );
    // 7 × 180 person-minutes ÷ 14 min, one day.
    expect(r.crowd?.visitorsPerDay).toBe(90);
    const thin = full(
      [served(ist(2026, 11, 9, 9), 5)], // under 20 waits: no average wait
      [0, 1, 2].map((h) => cam(ist(2026, 11, 9, 9 + h), 7)),
    );
    expect(thin.crowd?.visitorsPerDay).toBeNull();
  });

  it("says one sentence on the most crowded hours, only with enough data", () => {
    const rows: CrowdHourRow[] = [];
    // Every day of the 7, 9 AM–6 PM: 3 people, Saturdays 11 AM–1 PM: 12.
    for (let d = 0; d < 7; d++) {
      const day = ist(2026, 11, 6) + d * DAY;
      for (let h = 9; h < 18; h++) {
        if (day + h * HOUR > NOW) continue;
        const sat = d === 1 && (h === 11 || h === 12);
        rows.push(cam(day + h * HOUR, sat ? 12 : 3));
      }
    }
    const r = full([served(ist(2026, 11, 9, 9), 3)], rows);
    expect(r.crowd?.insight).toEqual({
      tone: "neutral",
      text: "Saturday 11 AM–1 PM was your most crowded time, about 12 people here",
    });
    // Under 10 camera hours: nothing to say.
    const few = rows.slice(0, CROWD_INSIGHT_MIN_SAMPLES / 60 - 1);
    expect(full([], few).crowd?.insight).toBeNull();
    // A flat day: nothing stands out.
    const flat = rows.map((x) => cam(x.hourStart, 3));
    expect(full([], flat).crowd?.insight).toBeNull();
  });
});

describe("compatibility", () => {
  it("an app that does not know the new fields still parses the answer", () => {
    const r = full(
      [served(ist(2026, 11, 9, 9), 6, HOUR)],
      [cam(ist(2026, 11, 9, 9), 5)],
    );
    const answer = {
      ...r,
      businessId: "b",
      queueId: null,
      rangeDays: 7,
      hasData: true,
      firstDataAt: null,
      queues: [],
    };
    // App 1.0.0's schema: the same object without the 2026-12-18 fields
    // (zod objects drop keys they do not know).
    const old = AnalyticsResponse.omit({
      weeks: true,
      utilisation: true,
      crowd: true,
    });
    const parsed = old.parse(answer);
    expect("crowd" in parsed).toBe(false);
    // And a saved answer from before parses with the new schema.
    const { weeks, utilisation, crowd, ...before } = answer;
    expect(AnalyticsResponse.parse(before).crowd).toBeUndefined();
  });
});
