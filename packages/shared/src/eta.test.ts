import { describe, expect, it } from "vitest";
import {
  BE_BACK_BUFFER_MS,
  capInterval,
  EMPTY_EWMA,
  ETA_ALPHA,
  ETA_AVG_MIN_SAMPLES,
  ETA_HINT_WEIGHT,
  estimateWait,
  etaHit,
  etaPriorMinutes,
  ewmaUpdate,
  leaveHomeBy,
  median,
  serviceRate,
} from "./eta";

const MIN = 60_000;
const NOW = Date.UTC(2026, 9, 15, 5, 0);

describe("ETA math (QUE-13/14/15)", () => {
  it("median of odd/even/empty lists", () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("QUE-13: intervals are capped at 5x the median of recent intervals", () => {
    expect(capInterval(100 * MIN, [])).toBe(100 * MIN);
    expect(capInterval(100 * MIN, [2 * MIN, 3 * MIN, 4 * MIN])).toBe(15 * MIN);
    expect(capInterval(4 * MIN, [2 * MIN, 3 * MIN, 4 * MIN])).toBe(4 * MIN);
    expect(capInterval(-5, [MIN])).toBe(0);
  });

  it("QUE-13: EWMA update with alpha 0.3 and matching variance", () => {
    let s = ewmaUpdate(EMPTY_EWMA, 10 * MIN);
    expect(s).toEqual({ mean: 10 * MIN, variance: 0, count: 1 });
    s = ewmaUpdate(s, 20 * MIN);
    expect(s.mean).toBeCloseTo(10 * MIN + ETA_ALPHA * 10 * MIN, 6);
    // var = (1-a)(0 + diff * a*diff)
    expect(s.variance).toBeCloseTo(0.7 * (10 * MIN) * (3 * MIN), 0);
    expect(s.count).toBe(2);
    // identical samples shrink the variance
    const steady = ewmaUpdate(ewmaUpdate(s, s.mean), s.mean);
    expect(steady.variance).toBeLessThan(s.variance);
  });

  it("QUE-13: cold start uses serviceMinutesHint until 3 intervals exist", () => {
    let s = EMPTY_EWMA;
    expect(serviceRate(s, 7)).toMatchObject({
      meanMs: 7 * MIN,
      coldStart: true,
    });
    s = ewmaUpdate(ewmaUpdate(s, 2 * MIN), 2 * MIN);
    expect(serviceRate(s, 7).coldStart).toBe(true);
    s = ewmaUpdate(s, 2 * MIN);
    // Warm: 3 measured intervals of 2 min blended with the hint (weight 5).
    expect(serviceRate(s, 7)).toMatchObject({
      meanMs: (3 * 2 * MIN + ETA_HINT_WEIGHT * 7 * MIN) / (3 + ETA_HINT_WEIGHT),
      coldStart: false,
    });
  });

  it("measured rate follows the EWMA once many intervals exist", () => {
    let s = EMPTY_EWMA;
    for (let i = 0; i < 95; i++) s = ewmaUpdate(s, 4 * MIN);
    // 95 measured vs 5 for the hint of 8 min: 4.2 min.
    expect(serviceRate(s, 8).meanMs).toBeCloseTo(4.2 * MIN, 0);
  });

  it("back-to-back calls can't drag the per-person time to seconds", () => {
    // Call, no-show, call, call within a minute: three ~20 s intervals.
    let s = EMPTY_EWMA;
    for (let i = 0; i < 3; i++) s = ewmaUpdate(s, 20_000);
    const r = serviceRate(s, 8);
    expect(r.meanMs).toBeGreaterThan(5 * MIN);
    // Many of them: the floor (25% of the hint, at least 1 min) holds.
    for (let i = 0; i < 200; i++) s = ewmaUpdate(s, 5_000);
    expect(serviceRate(s, 8).meanMs).toBe(2 * MIN);
    expect(serviceRate(s, 2).meanMs).toBe(MIN);
  });

  it("short history: intervals are capped at 5x the prior, not left uncapped", () => {
    expect(capInterval(510 * MIN, [], 3 * MIN)).toBe(15 * MIN);
    expect(capInterval(510 * MIN, [MIN, 2 * MIN], 3 * MIN)).toBe(15 * MIN);
    expect(capInterval(2 * MIN, [], 3 * MIN)).toBe(2 * MIN);
    // Enough history: the median rules again.
    expect(capInterval(510 * MIN, [MIN, MIN, MIN], 3 * MIN)).toBe(5 * MIN);
  });

  it("demo room, 2026-12-14…18: one 8.5 h first gap kept the range hours wide (reproduction)", () => {
    // The demo room's intervals from analytics_hourly (demo D1; one row per
    // hour, so each hour's average stands for its intervals): the first Next
    // came 30 546 s after the seed's call. The console showed 23 intervals
    // on 2026-12-18; the other 13 are taken as quick test calls (assumed).
    // Prior: 3 min a person.
    const prior = 3;
    const real = [
      30_546_000, 241_000, 241_000, 241_000, 241_000, 241_000, 202_000, 311_000,
      54_000, 54_000,
    ];
    const quick = Array.from({ length: 13 }, () => 1_500);
    const range = (rate: ReturnType<typeof serviceRate>) => {
      const e = estimateWait({
        now: NOW,
        peopleAhead: 5,
        rate,
        intervalStartedAt: null,
        pausedInIntervalMs: 0,
      });
      return e.highMs - NOW;
    };

    // Before the fix: no cap without history, σ unbounded.
    let old = EMPTY_EWMA;
    const recent: number[] = [];
    for (const x of [...real, ...quick]) {
      const c = Math.max(0, x);
      const m = median(recent.slice(-50));
      const capped = m === null || m <= 0 ? c : Math.min(c, 5 * m);
      recent.push(capped);
      old = ewmaUpdate(old, capped);
    }
    const oldRate = {
      ...serviceRate(old, prior),
      sigmaMs: Math.sqrt(old.variance),
    };
    // The demo console showed σ 604 s and a 1-min per-person time today.
    expect(oldRate.meanMs).toBe(MIN);
    expect(oldRate.sigmaMs / 1000).toBeGreaterThan(500);
    // A day earlier (after the 8 real intervals) σ was over 2 hours.
    let early = EMPTY_EWMA;
    for (const x of real.slice(0, 8)) early = ewmaUpdate(early, x);
    expect(Math.sqrt(early.variance)).toBeGreaterThan(2 * 60 * MIN);

    // After: the first gap is capped at 5x the prior, σ ≤ the per-person time.
    let s = EMPTY_EWMA;
    const kept: number[] = [];
    for (const x of [...real, ...quick]) {
      const capped = capInterval(x, kept, prior * MIN);
      kept.push(capped);
      s = ewmaUpdate(s, capped);
    }
    const rate = serviceRate(s, prior);
    expect(rate.sigmaMs).toBeLessThanOrEqual(rate.meanMs);
    // 5 ahead at ~1–3 min a person: the high end is minutes, not hours.
    expect(range(rate)).toBeLessThan(30 * MIN);
    expect(range(oldRate)).toBeGreaterThan(30 * MIN);
  });

  it("σ is never above the per-person time, whatever the variance", () => {
    const huge = { mean: 10_000, variance: (3 * 60 * MIN) ** 2, count: 23 };
    const r = serviceRate(huge, 3);
    expect(r.meanMs).toBe(MIN);
    expect(r.sigmaMs).toBe(MIN);
    // Nobody ahead: about 1 min, not "3:35–7:42 PM".
    const e = estimateWait({
      now: NOW,
      peopleAhead: 0,
      rate: r,
      intervalStartedAt: null,
      pausedInIntervalMs: 0,
    });
    expect(e.highMs - NOW).toBeLessThanOrEqual(3 * MIN);
  });

  it("QUE-14: range is ordered low < expected < high and widens with k", () => {
    const rate = { meanMs: 4 * MIN, sigmaMs: 2 * MIN, coldStart: false };
    const near = estimateWait({
      now: NOW,
      peopleAhead: 0,
      rate,
      intervalStartedAt: null,
      pausedInIntervalMs: 0,
    });
    const far = estimateWait({
      now: NOW,
      peopleAhead: 8,
      rate,
      intervalStartedAt: null,
      pausedInIntervalMs: 0,
    });
    for (const e of [near, far]) {
      expect(e.lowMs).toBeGreaterThanOrEqual(NOW);
      expect(e.lowMs).toBeLessThan(e.highMs);
      expect(e.expectedMs).toBeLessThanOrEqual(e.highMs);
      expect(e.expectedMs).toBeGreaterThanOrEqual(e.lowMs);
    }
    expect(far.expectedMs).toBe(NOW + 9 * 4 * MIN);
    expect(far.highMs - far.lowMs).toBeGreaterThan(near.highMs - near.lowMs);
    // 1.28 * sigma * sqrt(9) = 3.84 * 2 min
    expect(far.highMs - far.expectedMs).toBe(Math.round(1.28 * 2 * MIN * 3));
  });

  it("QUE-14: never a single number even with zero variance; low clamped to now", () => {
    const e = estimateWait({
      now: NOW,
      peopleAhead: 0,
      rate: { meanMs: 30_000, sigmaMs: 0, coldStart: false },
      intervalStartedAt: NOW - 10 * MIN,
      pausedInIntervalMs: 0,
    });
    // A service running long still leaves a quarter of a mean.
    expect(e.expectedMs).toBe(NOW + 7_500);
    expect(e.lowMs).toBe(NOW);
    expect(e.highMs).toBeGreaterThan(e.lowMs);
  });

  it("phone review 3: 3 waiting, last call 40 min ago, nobody with staff", () => {
    // Eye OPD: ~8 min per person. #4 was called and served 40 min ago; #5, #6
    // and #7 wait. Joining now (3 ahead) must not read "under a minute".
    const rate = serviceRate(EMPTY_EWMA, 8);
    const idle = estimateWait({
      now: NOW,
      peopleAhead: 3,
      rate,
      intervalStartedAt: null,
      pausedInIntervalMs: 0,
    });
    expect(idle.expectedMs).toBe(NOW + 4 * 8 * MIN);
    expect(idle.lowMs - NOW).toBeGreaterThan(20 * MIN);
    // Even if someone has been with staff for 40 min, people behind them
    // wait at least (k − 0.75) per-person times.
    const long = estimateWait({
      now: NOW,
      peopleAhead: 2,
      rate,
      intervalStartedAt: NOW - 40 * MIN,
      pausedInIntervalMs: 0,
    });
    expect(long.expectedMs).toBe(NOW + (3 - 0.75) * 8 * MIN);
  });

  it("owner 2026-12-06: the 4-week average is the prior when it has enough samples", () => {
    const avg = { avgMs: 8 * MIN, samples: ETA_AVG_MIN_SAMPLES };
    expect(etaPriorMinutes(3, avg)).toBe(8);
    // Too few served in 28 days, none at all, or a zero average: configured time.
    expect(
      etaPriorMinutes(3, { ...avg, samples: ETA_AVG_MIN_SAMPLES - 1 }),
    ).toBe(3);
    expect(etaPriorMinutes(3, null)).toBe(3);
    expect(etaPriorMinutes(3, { avgMs: 0, samples: 50 })).toBe(3);
  });

  it("owner 2026-12-06: avg 8 min, 2 waiting → joining now ~24 min, a ticket with 2 before it 16–24 min", () => {
    // Configured 3 min, but the queue really takes ~8 min a person.
    const prior = etaPriorMinutes(3, { avgMs: 8 * MIN, samples: 120 });
    const rate = serviceRate(EMPTY_EWMA, prior);
    expect(rate.meanMs).toBe(8 * MIN);
    // Console "joining now": 2 waiting, nobody with staff.
    const joining = estimateWait({
      now: NOW,
      peopleAhead: 2,
      rate,
      intervalStartedAt: null,
      pausedInIntervalMs: 0,
    });
    expect(joining.expectedMs - NOW).toBe(24 * MIN);
    // A ticket with 2 before it, someone with staff for 0–6 min.
    for (const elapsed of [0, 3 * MIN, 6 * MIN]) {
      const t = estimateWait({
        now: NOW,
        peopleAhead: 2,
        rate,
        intervalStartedAt: NOW - elapsed,
        pausedInIntervalMs: 0,
      });
      expect(t.expectedMs - NOW).toBeGreaterThanOrEqual(16 * MIN);
      expect(t.expectedMs - NOW).toBeLessThanOrEqual(24 * MIN);
    }
    // After a few quick calls the blend keeps the average's weight and floor.
    let s = EMPTY_EWMA;
    for (let i = 0; i < 3; i++) s = ewmaUpdate(s, 20_000);
    const blended = serviceRate(s, prior).meanMs;
    expect(blended).toBeGreaterThan(4 * MIN);
    expect(blended).toBeLessThan(8 * MIN);
  });

  it("QUE-07/13: elapsed time of the current interval is subtracted, paused time is not", () => {
    const rate = { meanMs: 10 * MIN, sigmaMs: MIN, coldStart: false };
    const base = {
      now: NOW,
      peopleAhead: 1,
      rate,
      intervalStartedAt: NOW - 6 * MIN,
    };
    const active = estimateWait({ ...base, pausedInIntervalMs: 0 });
    const paused = estimateWait({ ...base, pausedInIntervalMs: 4 * MIN });
    expect(active.expectedMs).toBe(NOW + 20 * MIN - 6 * MIN);
    expect(paused.expectedMs).toBe(NOW + 20 * MIN - 2 * MIN);
  });

  it("QUE-15: be-back-by and leave-home-by", () => {
    const e = estimateWait({
      now: NOW,
      peopleAhead: 4,
      rate: { meanMs: 5 * MIN, sigmaMs: MIN, coldStart: false },
      intervalStartedAt: null,
      pausedInIntervalMs: 0,
    });
    expect(e.beBackByMs).toBe(e.expectedMs - BE_BACK_BUFFER_MS);
    // 10 km at 20 km/h = 30 min, + 10 min buffer
    expect(leaveHomeBy(e.expectedMs, 10_000)).toBe(e.expectedMs - 40 * MIN);
  });

  it("ETA hit is inclusive of both ends", () => {
    expect(etaHit(5, 5, 10)).toBe(true);
    expect(etaHit(10, 5, 10)).toBe(true);
    expect(etaHit(11, 5, 10)).toBe(false);
  });
});
