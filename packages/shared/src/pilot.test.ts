import { describe, expect, it } from "vitest";
import { HealthResponse } from "./clock";
import { AdminRejectBody, WaitlistBody } from "./pilot";
import { ErrorCode, RateLimitDetails } from "./schemas";

describe("WaitlistBody (pilot)", () => {
  it("trims and lowercases the email; empty optional fields become absent", () => {
    expect(
      WaitlistBody.parse({
        email: "  Asha@Example.COM ",
        city: " ",
        whatsapp: "",
        extra: "ignored",
      }),
    ).toEqual({ email: "asha@example.com", isBusiness: false });
  });

  it("keeps business fields and a WhatsApp number", () => {
    expect(
      WaitlistBody.parse({
        email: "clinic@example.com",
        isBusiness: true,
        businessName: " City Clinic ",
        businessType: "Clinic",
        city: "Jammu",
        whatsapp: "+91 98765 43210",
        source: "for-business",
      }),
    ).toMatchObject({
      businessName: "City Clinic",
      whatsapp: "+91 98765 43210",
      isBusiness: true,
    });
  });

  it("rejects a bad email, a bad number and long fields", () => {
    for (const body of [
      { email: "nope" },
      { email: "a@b.co", whatsapp: "call me" },
      { email: "a@b.co", businessName: "x".repeat(81) },
      { email: `${"x".repeat(250)}@b.co` },
    ]) {
      expect(WaitlistBody.safeParse(body).success).toBe(false);
    }
  });
});

describe("Pilot shared contracts", () => {
  it("AdminRejectBody needs a short reason", () => {
    expect(AdminRejectBody.safeParse({ note: " ok " }).success).toBe(false);
    expect(AdminRejectBody.parse({ note: " Wrong pin " })).toEqual({
      note: "Wrong pin",
    });
  });

  it("payments_off is an error code; rate limits carry retryAt", () => {
    expect(ErrorCode.parse("payments_off")).toBe("payments_off");
    expect(RateLimitDetails.parse({ retryAt: 5 })).toEqual({ retryAt: 5 });
  });

  it("health without paymentsEnabled still parses (older servers)", () => {
    expect(
      HealthResponse.parse({ ok: true, env: "demo", serverTime: 1 })
        .paymentsEnabled,
    ).toBeUndefined();
  });
});
