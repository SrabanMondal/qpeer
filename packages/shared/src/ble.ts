import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { z } from "zod";
import { type BleBeacon, EarlyCall, LiveStatus, TokenState } from "./queue";

/*
 * Bluetooth gate (stage 1 demo, owner approved 2026-12-14; architecture
 * doc §12 "Bluetooth gate"). A receiver at the door of a service room
 * listens for QPeer beacons. A phone near the door means its ticket has
 * arrived; gone for a while means it left. The receiver smooths the signal
 * itself and sends only events (`BleEventType`), never raw readings.
 *
 * Stage 1: the phone runs nRF Connect and advertises a fixed 8-character id
 * (`QPDEMO01`) that the demo seed binds to a ticket. Stage 2 (server slice
 * 1, 2026-12-14): the QPeer app advertises a rotating id made from a
 * per-ticket secret (`beaconIdFor`); `resolveBeacon` on the server tries
 * rotating ids first and the static demo bindings after.
 */

/**
 * The QPeer beacon's 128-bit service UUID. The beacon id travels as the
 * service data of this UUID: 8 ASCII bytes, e.g. `QPDEMO01`. The same
 * constant is `QPEER_SERVICE_UUID` in `tools/crowd-counter/ble_gate/`
 * (a test keeps them equal).
 */
export const QPEER_BLE_SERVICE_UUID = "fd32458a-cc90-47d9-917e-7b8c98725d47";

/** A beacon id is 8 bytes of service data. */
export const BLE_BEACON_ID_LENGTH = 8;

/**
 * A beacon id as the receiver sends it (`POST /v1/ble/events`):
 * - stage 1 static demo id: the 8 bytes as ASCII, A–Z and 0–9 (`QPDEMO01`);
 * - stage 2 rotating id: the 8 bytes as 16 lowercase hex characters
 *   (`5150` + 12 more, see `beaconIdFor`).
 * The receiver sends ASCII only when all 8 bytes are A–Z / 0–9, else hex.
 */
export const BleBeaconId = z
  .string()
  .regex(
    /^(?:[A-Z0-9]{8}|[0-9a-f]{16})$/,
    "Expected 8 characters A-Z/0-9, or 16 lowercase hex characters",
  );
export type BleBeaconId = z.infer<typeof BleBeaconId>;

// ---------- Stage 2: rotating ids (owner approved 2026-12-14) ----------

/**
 * Rotating beacon id format (stage 2). 8 bytes of service data under
 * `QPEER_BLE_SERVICE_UUID`:
 *
 *   byte 0–1  0x51 0x50  ("QP"), a fixed tag so receivers can filter
 *   byte 2–7  the first 6 bytes of HMAC-SHA256(secret, window)
 *
 * - `secret`: 16 random bytes per ticket, made by the server when the ticket
 *   gets an owner; sent only to the owner (`TokenView.beacon`).
 * - `window`: floor((unix seconds − epochSec) ÷ windowSec), written as an
 *   8-byte big-endian unsigned integer (the HMAC message).
 * - `windowSec` = 300 (my estimate, to be tuned): the id changes every
 *   5 minutes, so a stranger can't follow one phone for long.
 * The server accepts windows from 3 before to 1 after the current one
 * (`BLE_WINDOWS_BEHIND`, `BLE_WINDOWS_AHEAD`): one either way for clock
 * skew, and two more behind for a phone whose id switch runs late (Oppo
 * phones paused the switch for 18 minutes on 2026-12-18 by taking the wake
 * lock away).
 *
 * The stage 1 demo ids (`QPDEMO01`) also start with "QP" (ASCII 0x51 0x50),
 * so one receiver filter takes both.
 */
export const BLE_BEACON_TAG = Uint8Array.of(0x51, 0x50);
/** Bytes of the per-ticket secret. */
export const BLE_SECRET_BYTES = 16;
/** Length of a rotating window, seconds (my estimate; tune it). */
export const BLE_WINDOW_SEC = 300;
/** Window 0 starts at this unix time (seconds). */
export const BLE_EPOCH_SEC = 0;
/**
 * Older windows the server still accepts: a 15-minute-old id still resolves
 * (the orchestrator's choice, an estimate). Each one costs one HMAC per
 * candidate ticket the first time (then cached).
 */
export const BLE_WINDOWS_BEHIND = 3;
/** Newer windows the server still accepts (a phone clock running ahead). */
export const BLE_WINDOWS_AHEAD = 1;

/** The window index at `nowMs` (epoch ms). */
export function bleWindowIndex(
  nowMs: number,
  windowSec = BLE_WINDOW_SEC,
  epochSec = BLE_EPOCH_SEC,
): number {
  return Math.floor((nowMs / 1000 - epochSec) / windowSec);
}

/** The HMAC message of a window: 8 bytes, big-endian unsigned. */
export function bleWindowMessage(windowIndex: number): Uint8Array {
  if (!Number.isSafeInteger(windowIndex) || windowIndex < 0) {
    throw new RangeError("windowIndex must be a non-negative safe integer");
  }
  const out = new Uint8Array(8);
  let v = windowIndex;
  for (let i = 7; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  return out;
}

/** The beacon id from an HMAC-SHA256 output: the tag + its first 6 bytes. */
export function beaconIdFromMac(mac: Uint8Array): Uint8Array {
  const out = new Uint8Array(BLE_BEACON_ID_LENGTH);
  out.set(BLE_BEACON_TAG, 0);
  out.set(mac.subarray(0, BLE_BEACON_ID_LENGTH - BLE_BEACON_TAG.length), 2);
  return out;
}

/**
 * HMAC-SHA256 as a function, so the server can use Web Crypto (async) and
 * the app the portable one. Both give the same bytes (a test checks).
 */
export type HmacSha256 = (
  key: Uint8Array,
  message: Uint8Array,
) => Uint8Array | Promise<Uint8Array>;

/** Portable HMAC-SHA256 (@noble/hashes, pure JS: runs in React Native). */
export const portableHmacSha256: HmacSha256 = (key, message) =>
  hmac(sha256, key, message);

/**
 * The rotating beacon id of a ticket in a window (8 bytes). Synchronous and
 * portable (pure JS): this is the one the app calls (slice 3).
 */
export function beaconIdFor(
  secret: Uint8Array,
  windowIndex: number,
): Uint8Array {
  return beaconIdFromMac(hmac(sha256, secret, bleWindowMessage(windowIndex)));
}

/** The same with any HMAC implementation (the Worker passes Web Crypto). */
export async function beaconIdWith(
  mac: HmacSha256,
  secret: Uint8Array,
  windowIndex: number,
): Promise<Uint8Array> {
  return beaconIdFromMac(await mac(secret, bleWindowMessage(windowIndex)));
}

/** True when the 8 bytes start with the QPeer tag ("QP"). */
export function hasBeaconTag(id: Uint8Array): boolean {
  return (
    id.length === BLE_BEACON_ID_LENGTH &&
    id[0] === BLE_BEACON_TAG[0] &&
    id[1] === BLE_BEACON_TAG[1]
  );
}

/**
 * The 8 bytes of a beacon id as the receiver sent it (ASCII or hex, see
 * `BleBeaconId`); null when malformed.
 */
export function beaconIdBytes(id: string): Uint8Array | null {
  if (/^[0-9a-f]{16}$/.test(id)) return hexToBytes(id);
  if (/^[A-Z0-9]{8}$/.test(id)) {
    return Uint8Array.from(id, (ch) => ch.charCodeAt(0));
  }
  return null;
}

/** The owner's `TokenView.beacon` for a secret (schema `BleBeacon` in queue.ts). */
export function bleBeaconFor(secretHex: string): BleBeacon {
  return {
    secret: secretHex,
    epochSec: BLE_EPOCH_SEC,
    windowSec: BLE_WINDOW_SEC,
    serviceUuid: QPEER_BLE_SERVICE_UUID,
  };
}

/** Lowercase hex of bytes. */
export function bytesToHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

/** Bytes of an even-length hex string (throws when malformed). */
export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new RangeError("Expected hex");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  }
  return out;
}

/**
 * The windows the server accepts at window `w`, most likely first: `w`,
 * then outward (`w − 1`, `w + 1`, `w − 2`, …), from `w − behind` to
 * `w + ahead`.
 */
export function acceptedWindows(
  w: number,
  behind = BLE_WINDOWS_BEHIND,
  ahead = BLE_WINDOWS_AHEAD,
): number[] {
  const out = [w];
  for (let d = 1; d <= Math.max(behind, ahead); d++) {
    if (d <= behind) out.push(w - d);
    if (d <= ahead) out.push(w + d);
  }
  return out;
}

/**
 * The ticket a rotating id names: each candidate's id for the windows
 * `window − behind … window + ahead` (`acceptedWindows`) is compared with
 * `idHex`. `idOf` may cache. Null when no candidate matches. The answer's
 * `windowIndex` is the window the id belongs to, not the current one.
 */
export async function matchRotatingBeacon(
  idHex: string,
  candidates: readonly { tokenId: string; secretHex: string }[],
  nowMs: number,
  idOf: (secretHex: string, windowIndex: number) => Promise<string> | string,
  behind = BLE_WINDOWS_BEHIND,
  ahead = BLE_WINDOWS_AHEAD,
): Promise<{ tokenId: string; windowIndex: number } | null> {
  if (!/^5150[0-9a-f]{12}$/.test(idHex)) return null;
  const windows = acceptedWindows(bleWindowIndex(nowMs), behind, ahead);
  for (const win of windows) {
    if (win < 0) continue;
    for (const c of candidates) {
      if ((await idOf(c.secretHex, win)) === idHex)
        return { tokenId: c.tokenId, windowIndex: win };
    }
  }
  return null;
}

/** Wake when a ticket has at most this many people ahead (or is called). */
export const BLE_START_PEOPLE_AHEAD = 3;

/**
 * Bluetooth wake messages (stage 2). Silent, high-priority data-only pushes
 * through the Expo push service: no `title`, no `body`, no sound, no
 * channel; `priority: "high"` (Android: FCM high priority, wakes a sleeping
 * phone) and `contentAvailable: true` (iOS background). The app's
 * background notification task (slice 3) reads `data` and decides what to
 * show; the push itself shows nothing.
 *
 * Only a queue with a live receiver sends them.
 * - `ble_start`: the ticket has a beacon secret and an owner, and it is
 *   `BLE_START_PEOPLE_AHEAD` (3) or fewer from the front, or it was called,
 *   whichever comes first. Once per ticket.
 * - `ble_stop`: the ticket ended (served, left, cancelled, expired). Once.
 *   Sent for every ticket with a secret and an owner (even when no start
 *   was sent: the app may have started advertising from the screen). Also to
 *   started tickets that stay active when the queue closes (carry-over) or
 *   loses its last receiver; those can get `ble_start` again later.
 */
export const BleWakeKind = z.enum(["ble_start", "ble_stop"]);
export type BleWakeKind = z.infer<typeof BleWakeKind>;

/** "Eye OPD, Residency Road Eye Care", or just one name when they match. */
export function placeName(queueName: string, businessName: string): string {
  const q = queueName.trim();
  const b = businessName.trim();
  if (!b || q.toLowerCase() === b.toLowerCase()) return q || b;
  if (!q) return b;
  return `${q}, ${b}`;
}

/** Version of the wake payload. */
export const BLE_WAKE_VERSION = 1;

/** `data` of a wake message (Expo puts it in the FCM data payload). */
export const BleWakeData = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("ble_start"),
    v: z.literal(BLE_WAKE_VERSION),
    tokenId: z.string(),
    queueId: z.string(),
    /** "Eye OPD, Residency Road Eye Care" (for the foreground notification). */
    placeName: z.string(),
  }),
  z.object({
    kind: z.literal("ble_stop"),
    v: z.literal(BLE_WAKE_VERSION),
    tokenId: z.string(),
    queueId: z.string(),
    /**
     * SERVED, LEFT, CANCELLED or EXPIRED; still an active state when the
     * queue closed (carry-over) or lost its receiver.
     */
    state: TokenState,
  }),
]);
export type BleWakeData = z.infer<typeof BleWakeData>;

/** Receiver tokens start with this, so a leaked one is easy to recognise. */
export const BLE_TOKEN_PREFIX = "qpb_";
export const BLE_LABEL_MAX = 60;

/**
 * Early call: when the person at the counter has been there this share of
 * the queue's per-person time, the next person gets "come to the door now".
 */
export const BLE_EARLY_CALL_FRACTION = 0.2;

/** A stage 1 binding lasts this long (a demo day); a new seed replaces it. */
export const BLE_BINDING_TTL_MS = 12 * 60 * 60_000;

// ---------- POST /v1/ble/events (the receiver) ----------

/**
 * - `arrived`: the beacon is near (strong signal).
 * - `seen`: a rotating id is heard, but not near (weak signal). Checks nobody
 *   in: it only tells the server that a person who is already present now has
 *   this id, so the old id going quiet is not a leave. Older receivers never
 *   send it.
 * - `left`: a beacon that arrived or was seen is gone.
 */
export const BleEventType = z.enum(["arrived", "seen", "left"]);
export type BleEventType = z.infer<typeof BleEventType>;

/** POST /v1/ble/events body (`Authorization: Bearer <receiver token>`). */
export const BleEventBody = z
  .object({
    beaconId: BleBeaconId,
    type: BleEventType,
    /** Smoothed signal strength when the receiver decided (dBm). Not stored. */
    rssi: z.number().int().min(-127).max(20).optional(),
    /** When the receiver decided (epoch ms, its own clock). Not stored. */
    at: z.number().int().min(0).optional(),
  })
  .strict();
export type BleEventBody = z.infer<typeof BleEventBody>;

/**
 * What an event did:
 * - `arrived`: a called ticket is at the counter now (the ticket check);
 * - `here_waiting`: a waiting ticket is near the door (noted only);
 * - `served`: the ticket at the counter was served (it left, or the next
 *   person came in), see `served` and `called`;
 * - `duplicate`: nothing new (already arrived, already noted);
 * - `present`: `seen` named a ticket that is already at the counter, or noted
 *   near the door: its new id is known now, nothing else changed;
 * - `ignored`: the ticket is in no state the gate acts on (ended, never
 *   arrived, queue closed), `seen` named a ticket that is not present, or the
 *   event named an older rotating id of a ticket already heard with a newer
 *   one (for `left`: an id switch, not a leave);
 * - `unknown_beacon`: no ticket of this receiver's queue has this beacon id.
 */
export const BleOutcome = z.enum([
  "arrived",
  "here_waiting",
  "served",
  "duplicate",
  "present",
  "ignored",
  "unknown_beacon",
]);
export type BleOutcome = z.infer<typeof BleOutcome>;

/** A ticket as the gate's screen shows it. */
export const BleGateTicket = z.object({
  tokenId: z.string(),
  label: z.string(),
  /** The name staff typed for a person without a phone; null for app users. */
  name: z.string().nullable(),
  state: TokenState,
  calledAt: z.number().int().nullable(),
  /** At the counter since (a called ticket the gate heard). */
  arrivedAt: z.number().int().nullable(),
  /** Near the door while still waiting ("here, waiting"). */
  hereAt: z.number().int().nullable(),
  /** The "come to the door now" alert went to this ticket at. */
  comeNowAt: z.number().int().nullable(),
});
export type BleGateTicket = z.infer<typeof BleGateTicket>;

/** The room as the gate sees it; also every event answer's `state`. */
export const BleGateState = z.object({
  queueId: z.string(),
  roomName: z.string(),
  status: LiveStatus,
  /** The queue setting: a served-from-the-gate calls the next person. */
  autoNext: z.boolean(),
  /** The queue's per-person time now (§9.6), ms. */
  perPersonMs: z.number().int(),
  /** The ticket called last (at the counter once `arrivedAt` is set). */
  current: BleGateTicket.nullable(),
  /** Who the next call takes. */
  next: BleGateTicket.nullable(),
  /** The early call of the person at the counter (see `EarlyCall`). */
  earlyCall: EarlyCall.nullable(),
  updatedAt: z.number().int(),
});
export type BleGateState = z.infer<typeof BleGateState>;

export const BleEventResponse = z.object({
  outcome: BleOutcome,
  /** The ticket the beacon names (null for `unknown_beacon`). */
  label: z.string().nullable(),
  /** Labels this event marked served. */
  served: z.array(z.string()),
  /** The label auto-next called, if any. */
  called: z.string().nullable(),
  state: BleGateState,
});
export type BleEventResponse = z.infer<typeof BleEventResponse>;

// ---------- Admin: receivers of a business ----------

/** POST /admin/api/businesses/:id/ble-receivers. */
export const CreateBleReceiverBody = z
  .object({
    queueId: z.string().min(1).max(100),
    label: z.string().trim().min(1).max(BLE_LABEL_MAX),
  })
  .strict();
export type CreateBleReceiverBody = z.infer<typeof CreateBleReceiverBody>;

export const BleReceiverView = z.object({
  id: z.string(),
  businessId: z.string(),
  queueId: z.string(),
  label: z.string(),
  createdAt: z.number().int(),
  revokedAt: z.number().int().nullable(),
});
export type BleReceiverView = z.infer<typeof BleReceiverView>;

/** The token is in this answer only: the server keeps its hash. */
export const CreateBleReceiverResponse = z.object({
  receiver: BleReceiverView,
  token: z.string(),
});
export type CreateBleReceiverResponse = z.infer<
  typeof CreateBleReceiverResponse
>;

/** GET /admin/api/businesses/:id/ble-receivers: the queues and their receivers. */
export const BleReceiversResponse = z.object({
  queues: z.array(
    z.object({ id: z.string(), name: z.string(), autoNext: z.boolean() }),
  ),
  items: z.array(BleReceiverView),
});
export type BleReceiversResponse = z.infer<typeof BleReceiversResponse>;

/** POST /admin/api/queues/:id/auto-next. */
export const AdminAutoNextBody = z.object({ autoNext: z.boolean() }).strict();
export type AdminAutoNextBody = z.infer<typeof AdminAutoNextBody>;

// ---------- Demo seed ----------

/**
 * POST /v1/demo/ble/seed (demo key). `reset` (default): the room starts
 * over (queue closed and opened again, new tickets, the first one called,
 * a new receiver token). `bind`: beacon id → ticket number of the current
 * session; without `reset` only the bindings change (one phone playing
 * both people).
 * Stage demo (2026-12-19), used with `reset` only:
 * - `people`: how many made-up people the room starts with (#1 called, the
 *   rest waiting); the stage demo uses 2, so two phones join as #3 and #4.
 * - `place`: pins the room here instead of the catalogue's place (MIET),
 *   for a rehearsal elsewhere. Never logged.
 * A reset also forgets the room's learned per-person time, so the early
 * call always comes at 20% of the configured time.
 */
export const DemoBleSeedBody = z
  .object({
    reset: z.boolean().default(true),
    people: z.number().int().min(1).max(4).default(4),
    place: z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
      })
      .strict()
      .optional(),
    bind: z
      .array(
        z
          .object({
            beaconId: BleBeaconId,
            number: z.number().int().min(1).max(10_000),
          })
          .strict(),
      )
      .max(4)
      .default([]),
  })
  .strict();
export type DemoBleSeedBody = z.infer<typeof DemoBleSeedBody>;

export const DemoBleSeedResponse = z.object({
  businessId: z.string(),
  businessName: z.string(),
  queueId: z.string(),
  /** Shown once (null when the room was not reset: the old token stays). */
  token: z.string().nullable(),
  tickets: z.array(
    z.object({
      label: z.string(),
      name: z.string().nullable(),
      state: TokenState,
      /** Beacon ids bound to this ticket now, sorted. */
      beaconIds: z.array(z.string()),
    }),
  ),
});
export type DemoBleSeedResponse = z.infer<typeof DemoBleSeedResponse>;
