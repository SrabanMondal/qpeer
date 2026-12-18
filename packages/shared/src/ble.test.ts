import { describe, expect, it } from "vitest";
import {
  acceptedWindows,
  BLE_WINDOW_SEC,
  BleBeaconId,
  BleWakeData,
  beaconIdBytes,
  beaconIdFor,
  bleWindowIndex,
  bleWindowMessage,
  bytesToHex,
  hasBeaconTag,
  hexToBytes,
  matchRotatingBeacon,
} from "./ble";

const SECRET = "00112233445566778899aabbccddeeff";
const W = 1000 * BLE_WINDOW_SEC;

describe("rotating beacon ids (stage 2)", () => {
  it("known vector: tag 5150 + the first 6 bytes of HMAC-SHA256(secret, window as u64 BE)", () => {
    // Checked against node:crypto createHmac (2026-12-14). The app (slice 3)
    // must produce the same bytes.
    expect(bytesToHex(beaconIdFor(hexToBytes(SECRET), 5_901_234))).toBe(
      "5150bb9a1704acca",
    );
  });

  it("deterministic, tagged, a new id per window", () => {
    const s = hexToBytes(SECRET);
    const ids = new Set<string>();
    for (let w = 100; w < 120; w++) {
      const id = beaconIdFor(s, w);
      expect(hasBeaconTag(id)).toBe(true);
      expect(bytesToHex(beaconIdFor(s, w))).toBe(bytesToHex(id));
      ids.add(bytesToHex(id));
    }
    expect(ids.size).toBe(20);
    // Another secret, same window: another id.
    expect(bytesToHex(beaconIdFor(hexToBytes("ff".repeat(16)), 100))).not.toBe(
      bytesToHex(beaconIdFor(s, 100)),
    );
  });

  it("window index and message", () => {
    expect(BLE_WINDOW_SEC).toBe(300);
    expect(bleWindowIndex(0)).toBe(0);
    expect(bleWindowIndex(W - 1)).toBe(0);
    expect(bleWindowIndex(W)).toBe(1);
    expect(bytesToHex(bleWindowMessage(0x0102))).toBe("0000000000000102");
    expect(bytesToHex(bleWindowMessage(2 ** 40 + 5))).toBe("0000010000000005");
    expect(() => bleWindowMessage(-1)).toThrow();
  });

  it("acceptedWindows: current first, then outward, from −3 to +1", () => {
    expect(acceptedWindows(100)).toEqual([100, 99, 101, 98, 97]);
    expect(acceptedWindows(100, 1, 1)).toEqual([100, 99, 101]);
  });

  it("matchRotatingBeacon: windows −3 … +1 match; −4, +2 and untagged ids don't", async () => {
    const now = 5_000 * W + W / 2;
    const w = bleWindowIndex(now);
    const cands = [
      { tokenId: "other", secretHex: "ff".repeat(16) },
      { tokenId: "mine", secretHex: SECRET },
    ];
    const idOf = (s: string, win: number) =>
      bytesToHex(beaconIdFor(hexToBytes(s), win));
    for (const d of [-3, -2, -1, 0, 1]) {
      expect(
        await matchRotatingBeacon(idOf(SECRET, w + d), cands, now, idOf),
      ).toEqual({ tokenId: "mine", windowIndex: w + d });
    }
    for (const d of [-4, 2]) {
      expect(
        await matchRotatingBeacon(idOf(SECRET, w + d), cands, now, idOf),
      ).toBeNull();
    }
    expect(
      await matchRotatingBeacon("0000aabbccddeeff", cands, now, idOf),
    ).toBeNull();
  });

  it("receiver wire format: ASCII static ids or 16 lowercase hex characters", () => {
    expect(BleBeaconId.safeParse("QPDEMO01").success).toBe(true);
    expect(BleBeaconId.safeParse("5150bb9a1704acca").success).toBe(true);
    for (const bad of ["qpdemo01", "5150BB9A1704ACCA", "5150bb9a1704ac", ""]) {
      expect(BleBeaconId.safeParse(bad).success).toBe(false);
    }
    expect(bytesToHex(beaconIdBytes("QPDEMO01") ?? new Uint8Array())).toBe(
      "515044454d4f3031",
    );
    expect(hasBeaconTag(beaconIdBytes("QPDEMO01") ?? new Uint8Array())).toBe(
      true,
    );
    expect(beaconIdBytes("nope")).toBeNull();
  });

  it("wake payloads parse", () => {
    expect(
      BleWakeData.parse({
        kind: "ble_start",
        v: 1,
        tokenId: "t",
        queueId: "q",
        placeName: "OPD, Clinic",
      }).kind,
    ).toBe("ble_start");
    expect(
      BleWakeData.safeParse({
        kind: "ble_stop",
        v: 1,
        tokenId: "t",
        queueId: "q",
        state: "WAITING_X",
      }).success,
    ).toBe(false);
  });
});
