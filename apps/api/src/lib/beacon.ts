import {
  BLE_SECRET_BYTES,
  beaconIdWith,
  bytesToHex,
  type HmacSha256,
  hexToBytes,
} from "@qpeer/shared";

/*
 * Bluetooth gate stage 2 on the server: rotating beacon ids with Web Crypto.
 * The shared `beaconIdFor` (pure JS, @noble/hashes) is what the app uses;
 * both give the same bytes (`ble-stage2.test.ts` checks). Secrets are never
 * logged.
 */

/** HMAC-SHA256 with Web Crypto (Workers runtime). */
export const webCryptoHmacSha256: HmacSha256 = async (key, message) => {
  const k = await crypto.subtle.importKey(
    "raw",
    new Uint8Array(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await crypto.subtle.sign("HMAC", k, new Uint8Array(message)),
  );
};

/** A new ticket's beacon secret: 16 random bytes, hex. */
export function newBeaconSecret(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(BLE_SECRET_BYTES)));
}

/** The rotating id (16 hex characters) of a secret in a window, via Web Crypto. */
export async function beaconIdHex(
  secretHex: string,
  windowIndex: number,
): Promise<string> {
  return bytesToHex(
    await beaconIdWith(webCryptoHmacSha256, hexToBytes(secretHex), windowIndex),
  );
}

/**
 * Per-window id cache: an id of (secret, window) never changes, so it is
 * computed once. Windows older than the oldest one still accepted are
 * dropped as time moves on. One per QueueDO instance (memory only).
 */
export class BeaconIdCache {
  private readonly byWindow = new Map<number, Map<string, string>>();

  async idOf(secretHex: string, windowIndex: number): Promise<string> {
    let m = this.byWindow.get(windowIndex);
    if (!m) {
      m = new Map();
      this.byWindow.set(windowIndex, m);
    }
    const hit = m.get(secretHex);
    if (hit) return hit;
    const id = await beaconIdHex(secretHex, windowIndex);
    m.set(secretHex, id);
    return id;
  }

  /** Forgets windows before `oldest`. */
  prune(oldest: number): void {
    for (const w of this.byWindow.keys()) {
      if (w < oldest) this.byWindow.delete(w);
    }
  }
}
