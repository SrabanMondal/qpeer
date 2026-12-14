import { z } from "zod";
import { EarlyCall, LiveStatus, TokenState } from "./queue";

/*
 * Bluetooth gate (stage 1 demo, owner approved 2026-12-14; architecture
 * doc §12 "Bluetooth gate"). A receiver at the door of a service room
 * listens for QPeer beacons. A phone near the door means its ticket has
 * arrived; gone for a while means it left. The receiver smooths the signal
 * itself and sends only `arrived` / `left` events, never raw readings.
 *
 * Stage 1: the phone runs nRF Connect and advertises a fixed 8-character id
 * (`QPDEMO01`) that the demo seed binds to a ticket. Stage 2: the QPeer app
 * advertises a rotating id; only `resolveBeacon` on the server changes.
 */

/**
 * The QPeer beacon's 128-bit service UUID. The beacon id travels as the
 * service data of this UUID: 8 ASCII bytes, e.g. `QPDEMO01`. The same
 * constant is `QPEER_SERVICE_UUID` in `tools/crowd-counter/ble_gate/`
 * (a test keeps them equal).
 */
export const QPEER_BLE_SERVICE_UUID = "fd32458a-cc90-47d9-917e-7b8c98725d47";

/** A beacon id: 8 characters, A–Z and 0–9 (the receiver upper-cases). */
export const BLE_BEACON_ID_LENGTH = 8;
export const BleBeaconId = z
  .string()
  .regex(/^[A-Z0-9]{8}$/, "Expected 8 characters, A-Z and 0-9");
export type BleBeaconId = z.infer<typeof BleBeaconId>;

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

export const BleEventType = z.enum(["arrived", "left"]);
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
 * - `ignored`: the ticket is in no state the gate acts on (ended, never
 *   arrived, queue closed);
 * - `unknown_beacon`: no ticket of this receiver's queue has this beacon id.
 */
export const BleOutcome = z.enum([
  "arrived",
  "here_waiting",
  "served",
  "duplicate",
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
 */
export const DemoBleSeedBody = z
  .object({
    reset: z.boolean().default(true),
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
