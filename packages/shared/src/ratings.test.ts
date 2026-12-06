import { describe, expect, it } from "vitest";
import {
  BUSINESS_NOTE_MAX,
  BusinessNoteBody,
  ClaimBody,
  formatStars,
  laneRating,
  RATE_WITHIN_MS,
  RatingBody,
  rateUntilOf,
  ratingLaneOf,
  ratingLines,
  starsLabel,
  visitsText,
} from "./ratings";

describe("RatingBody (RAT-01, 1–5 stars)", () => {
  it("takes 1–5 stars for both", () => {
    expect(RatingBody.parse({ experience: 1, service: 5 })).toEqual({
      experience: 1,
      service: 5,
    });
  });
  it("rejects 0, 6, fractions, text and extra keys", () => {
    for (const bad of [
      { experience: 0, service: 3 },
      { experience: 3, service: 6 },
      { experience: 2.5, service: 3 },
      { experience: 3 },
      { experience: 3, service: 3, comment: "slow" },
    ]) {
      expect(RatingBody.safeParse(bad).success).toBe(false);
    }
  });
});

describe("BusinessNoteBody (one public note)", () => {
  it("trims and caps at 280; empty text (clears the note) is allowed", () => {
    expect(BusinessNoteBody.parse({ text: "  Open till 8  " }).text).toBe(
      "Open till 8",
    );
    expect(BusinessNoteBody.parse({ text: "   " }).text).toBe("");
    expect(
      BusinessNoteBody.safeParse({ text: "x".repeat(BUSINESS_NOTE_MAX) })
        .success,
    ).toBe(true);
    expect(
      BusinessNoteBody.safeParse({ text: "x".repeat(BUSINESS_NOTE_MAX + 1) })
        .success,
    ).toBe(false);
    expect(BusinessNoteBody.safeParse({}).success).toBe(false);
  });
});

describe("ClaimBody (EXT-01, code alone)", () => {
  it("takes the code alone and trims it", () => {
    expect(ClaimBody.parse({ checkCode: " k7p2 " })).toEqual({
      checkCode: "k7p2",
    });
  });
  it("still accepts (and ignores) an old build's number", () => {
    expect(ClaimBody.parse({ number: "#7", checkCode: "K7P2" }).checkCode).toBe(
      "K7P2",
    );
  });
  it("rejects short codes, a missing code and extra keys", () => {
    expect(ClaimBody.safeParse({ checkCode: "K7" }).success).toBe(false);
    expect(ClaimBody.safeParse({ number: "7" }).success).toBe(false);
    expect(
      ClaimBody.safeParse({ checkCode: "K7P2", queueId: "x" }).success,
    ).toBe(false);
  });
});

describe("laneRating (RT2: hidden under 5)", () => {
  it("hides the averages until 5 ratings", () => {
    expect(laneRating(4, 20, 20)).toEqual({
      count: 4,
      experienceAvg: null,
      serviceAvg: null,
    });
  });
  it("averages to one decimal from 5", () => {
    expect(laneRating(5, 21, 19)).toEqual({
      count: 5,
      experienceAvg: 4.2,
      serviceAvg: 3.8,
    });
    expect(laneRating(3 * 7, 3 * 7 * 4 + 1, 84)).toEqual({
      count: 21,
      experienceAvg: 4,
      serviceAvg: 4,
    });
  });
});

describe("words and numbers", () => {
  it("formats stars with one decimal", () => {
    expect(formatStars(4)).toBe("4.0");
    expect(formatStars(4.25)).toBe("4.3");
    expect(formatStars(3.04)).toBe("3.0");
  });
  it("says stars and visits plainly", () => {
    expect(starsLabel(1)).toBe("1 of 5 star");
    expect(starsLabel(3)).toBe("3 of 5 stars");
    expect(visitsText(1)).toBe("from 1 visit");
    expect(visitsText(38)).toBe("from 38 visits");
  });
  it("lane of a ticket: priority class or regular", () => {
    expect(ratingLaneOf("priority")).toBe("priority");
    expect(ratingLaneOf("regular")).toBe("regular");
    expect(ratingLaneOf("triage")).toBe("regular");
    expect(ratingLaneOf(undefined)).toBe("regular");
  });
  it("rate window is 3 days from serving", () => {
    expect(rateUntilOf(1000)).toBe(1000 + RATE_WITHIN_MS);
    expect(RATE_WITHIN_MS).toBe(3 * 24 * 3_600_000);
  });
});

describe("ratingLines (RT1 split by lane)", () => {
  const reg = laneRating(38, 38 * 4.2, 38 * 4);
  const pri = laneRating(9, 9 * 4.6, 9 * 4.4);
  const few = laneRating(3, 15, 15);

  it("no pass, regular shown: one 'Customers' line", () => {
    expect(ratingLines({ regular: reg, priority: null }, false)).toEqual([
      {
        lane: "regular",
        label: "Customers",
        experience: "4.2",
        service: "4.0",
        count: 38,
      },
    ]);
  });
  it("with a pass and both lanes: two labelled lines", () => {
    const lines = ratingLines({ regular: reg, priority: pri }, true);
    expect(lines.map((l) => `${l.label} ${l.experience}`)).toEqual([
      "Regular customers 4.2",
      "Priority customers 4.6",
    ]);
  });
  it("with a pass, only one lane qualifies: that one, labelled", () => {
    expect(
      ratingLines({ regular: reg, priority: few }, true).map((l) => l.label),
    ).toEqual(["Regular customers"]);
    expect(
      ratingLines({ regular: few, priority: pri }, true).map((l) => l.label),
    ).toEqual(["Priority customers"]);
  });
  it("nothing under 5 per lane", () => {
    expect(ratingLines({ regular: few, priority: few }, true)).toEqual([]);
    expect(ratingLines(null, true)).toEqual([]);
  });
  it("pass switched off but priority ratings stand: still split", () => {
    expect(
      ratingLines({ regular: reg, priority: pri }, false).map((l) => l.label),
    ).toEqual(["Regular customers", "Priority customers"]);
  });
});
