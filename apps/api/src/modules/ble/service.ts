import {
  BLE_BINDING_TTL_MS,
  BLE_TOKEN_PREFIX,
  type BleEventBody,
  type BleEventResponse,
  type BleGateState,
  type BleReceiversResponse,
  type BleReceiverView,
  beaconIdBytes,
  bytesToHex,
  type CreateBleReceiverBody,
  type CreateBleReceiverResponse,
  hasBeaconTag,
  QueueSettings,
} from "@qpeer/shared";
import type { Bindings } from "../../env";
import { notFound } from "../../lib/errors";
import { sha256Hex } from "../../lib/hmac";
import { newId } from "../../lib/ids";
import { queueStub, unwrap } from "../queue/do-client";

/*
 * Bluetooth gate (stage 1 demo, owner approved 2026-12-14; architecture
 * doc §12 "Bluetooth gate"). A receiver is a box at a service room's door
 * (the demo: the laptop) that listens for QPeer beacons and posts
 * `arrived` / `seen` / `left` for one queue with its own bearer token. Only
 * the token's SHA-256 is stored, exactly like a crowd counter's.
 *
 * Which ticket a beacon id names is decided in one place, `resolveBeacon`.
 * Stage 2 (2026-12-14): rotating ids derived from a per-ticket secret
 * (resolved by the QueueDO); stage 1's fixed bindings (`ble_bindings`, made
 * by the demo seed) stay as the fallback for the demo.
 */

interface ReceiverRow {
  id: string;
  business_id: string;
  queue_id: string;
  label: string;
  created_at: number;
  revoked_at: number | null;
}

const RECEIVER_COLUMNS =
  "id, business_id, queue_id, label, created_at, revoked_at";

function toView(r: ReceiverRow): BleReceiverView {
  return {
    id: r.id,
    businessId: r.business_id,
    queueId: r.queue_id,
    label: r.label,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
  };
}

/** A new receiver token: `qpb_` + 32 random bytes, base64url (256 bits). */
export function newReceiverToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `${BLE_TOKEN_PREFIX}${b64}`;
}

/** Plausible token shape, checked before any D1 read. */
const TOKEN_RE = /^qpb_[A-Za-z0-9_-]{20,100}$/;

/** The live (not revoked) receiver a token belongs to. */
export interface LiveReceiver {
  id: string;
  businessId: string;
  queueId: string;
}

export async function receiverByToken(
  d1: D1Database,
  token: string,
): Promise<LiveReceiver | null> {
  if (!TOKEN_RE.test(token)) return null;
  const r = await d1
    .prepare(
      "SELECT id, business_id, queue_id FROM ble_receivers WHERE token_hash = ? AND revoked_at IS NULL",
    )
    .bind(await sha256Hex(token))
    .first<{ id: string; business_id: string; queue_id: string }>();
  return r
    ? { id: r.id, businessId: r.business_id, queueId: r.queue_id }
    : null;
}

/** A beacon's ticket; `windowIndex` is null for a static demo id. */
export interface ResolvedBeacon {
  tokenId: string;
  windowIndex: number | null;
}

/**
 * The ticket of `queueId` that `beaconId` names right now, or null. The one
 * place that maps a beacon to a ticket.
 * 1. Stage 2 rotating id (8 bytes starting with the "QP" tag): the queue's
 *    QueueDO compares it with the ids of its active tickets that have a
 *    secret, for windows −3 … +1 of the current one (`acceptedWindows`,
 *    `QueueDO.resolveBeacon`). Only this
 *    queue's tickets are candidates, so another queue's beacon is unknown.
 * 2. Stage 1 static demo binding (fallback): a binding that has not
 *    expired, whose ticket belongs to this queue.
 */
export async function resolveBeacon(
  env: Pick<Bindings, "DB" | "QUEUE">,
  queueId: string,
  beaconId: string,
  now: number,
): Promise<ResolvedBeacon | null> {
  const bytes = beaconIdBytes(beaconId);
  if (!bytes) return null;
  if (hasBeaconTag(bytes)) {
    const hit = await queueStub(env, queueId).resolveBeacon(bytesToHex(bytes));
    if (hit) return hit;
  }
  // Static ids are stored as their ASCII text (`QPDEMO01`).
  if (!/^[A-Z0-9]{8}$/.test(beaconId)) return null;
  const r = await env.DB.prepare(
    `SELECT b.token_id FROM ble_bindings b
       JOIN tokens t ON t.id = b.token_id
       WHERE b.beacon_id = ? AND b.expires_at > ? AND t.queue_id = ?`,
  )
    .bind(beaconId, now, queueId)
    .first<{ token_id: string }>();
  return r ? { tokenId: r.token_id, windowIndex: null } : null;
}

/**
 * Stage 1 (demo seed): binds a beacon id to a ticket until `now + ttl`.
 * The id is the primary key, so it names one ticket at a time: binding it
 * again replaces the row.
 */
export async function bindBeacon(
  d1: D1Database,
  beaconId: string,
  tokenId: string,
  now: number,
  ttlMs = BLE_BINDING_TTL_MS,
): Promise<void> {
  await d1
    .prepare(
      `INSERT INTO ble_bindings (beacon_id, token_id, created_at, expires_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (beacon_id) DO UPDATE SET
         token_id = excluded.token_id,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at`,
    )
    .bind(beaconId, tokenId, now, now + ttlMs)
    .run();
}

/** Beacon ids bound (and not expired) to these tickets, by ticket id. */
export async function bindingsOf(
  d1: D1Database,
  tokenIds: string[],
  now: number,
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (tokenIds.length === 0) return out;
  const { results } = await d1
    .prepare(
      `SELECT beacon_id, token_id FROM ble_bindings
       WHERE expires_at > ? AND token_id IN (${tokenIds.map(() => "?").join(", ")})
       ORDER BY beacon_id`,
    )
    .bind(now, ...tokenIds)
    .all<{ beacon_id: string; token_id: string }>();
  for (const r of results) {
    out.set(r.token_id, [...(out.get(r.token_id) ?? []), r.beacon_id]);
  }
  return out;
}

/**
 * `POST /v1/ble/events`: resolves the beacon to a ticket of the
 * receiver's queue and hands the event to the QueueDO. An unknown beacon
 * (or one of another queue) changes nothing: `unknown_beacon` with the
 * room's state, so the receiver's screen still updates.
 */
export async function postEvent(
  env: Pick<Bindings, "DB" | "QUEUE">,
  receiver: LiveReceiver,
  body: BleEventBody,
  now: number,
): Promise<BleEventResponse> {
  const stub = queueStub(env, receiver.queueId);
  const hit = await resolveBeacon(env, receiver.queueId, body.beaconId, now);
  if (!hit) {
    return {
      outcome: "unknown_beacon",
      label: null,
      served: [],
      called: null,
      state: await stub.gateState(),
    };
  }
  switch (body.type) {
    case "arrived":
      return unwrap(await stub.arrived(hit.tokenId, hit.windowIndex));
    case "seen":
      return unwrap(await stub.seen(hit.tokenId, hit.windowIndex));
    case "left":
      return unwrap(await stub.left(hit.tokenId, hit.windowIndex));
  }
}

/** `GET /v1/ble/state`: the room for the receiver's screen. */
export async function gateState(
  env: Pick<Bindings, "QUEUE">,
  receiver: LiveReceiver,
): Promise<BleGateState> {
  return queueStub(env, receiver.queueId).gateState();
}

// ---------- Admin ----------

/**
 * Tells the queue's DO that its receivers changed: it re-reads them, and
 * only with a live one do its tickets get `beacon` and wake messages (slice
 * 3). Never fails the admin's action, which is already in D1 (a new token
 * is shown only once): the next open reads again.
 */
async function syncQueue(
  env: Pick<Bindings, "QUEUE">,
  queueId: string,
): Promise<void> {
  try {
    await queueStub(env, queueId).syncBleReceiver();
  } catch (e) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        where: "ble.sync-receiver",
        queueId,
        message: e instanceof Error ? e.message : String(e),
      }),
    );
  }
}

/** Admin (or demo seed): a new receiver for a queue of the business; the token once. */
export async function createReceiver(
  env: Pick<Bindings, "DB" | "QUEUE">,
  businessId: string,
  body: CreateBleReceiverBody,
  now: number,
): Promise<CreateBleReceiverResponse> {
  const d1 = env.DB;
  const q = await d1
    .prepare(
      "SELECT 1 AS x FROM queues WHERE id = ? AND business_id = ? AND status = 'active'",
    )
    .bind(body.queueId, businessId)
    .first();
  if (!q) throw notFound();
  const token = newReceiverToken();
  const row: ReceiverRow = {
    id: newId(),
    business_id: businessId,
    queue_id: body.queueId,
    label: body.label,
    created_at: now,
    revoked_at: null,
  };
  await d1
    .prepare(
      `INSERT INTO ble_receivers (id, business_id, queue_id, label, token_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      row.id,
      row.business_id,
      row.queue_id,
      row.label,
      await sha256Hex(token),
      row.created_at,
    )
    .run();
  await syncQueue(env, row.queue_id);
  return { receiver: toView(row), token };
}

/** Admin: the business's active queues (with `autoNext`) and its receivers, newest first. */
export async function listReceivers(
  d1: D1Database,
  businessId: string,
): Promise<BleReceiversResponse> {
  const [biz, qs, list] = await d1.batch([
    d1.prepare("SELECT 1 AS x FROM businesses WHERE id = ?").bind(businessId),
    d1
      .prepare(
        `SELECT id, name, settings_json FROM queues
         WHERE business_id = ? AND status = 'active' ORDER BY created_at, id`,
      )
      .bind(businessId),
    d1
      .prepare(
        `SELECT ${RECEIVER_COLUMNS} FROM ble_receivers WHERE business_id = ?
         ORDER BY created_at DESC, id`,
      )
      .bind(businessId),
  ]);
  if ((biz.results ?? []).length === 0) throw notFound();
  const queues = (
    (qs.results ?? []) as { id: string; name: string; settings_json: string }[]
  ).map((q) => ({
    id: q.id,
    name: q.name,
    autoNext: QueueSettings.parse(JSON.parse(q.settings_json)).autoNext,
  }));
  return {
    queues,
    items: ((list.results ?? []) as ReceiverRow[]).map(toView),
  };
}

/** Admin: revoke a receiver (its token stops working at once). Twice keeps the first time. */
export async function revokeReceiver(
  env: Pick<Bindings, "DB" | "QUEUE">,
  businessId: string,
  receiverId: string,
  now: number,
): Promise<{ receiver: BleReceiverView }> {
  const d1 = env.DB;
  const [, row] = await d1.batch([
    d1
      .prepare(
        "UPDATE ble_receivers SET revoked_at = ? WHERE id = ? AND business_id = ? AND revoked_at IS NULL",
      )
      .bind(now, receiverId, businessId),
    d1
      .prepare(
        `SELECT ${RECEIVER_COLUMNS} FROM ble_receivers WHERE id = ? AND business_id = ?`,
      )
      .bind(receiverId, businessId),
  ]);
  const r = (row.results?.[0] ?? null) as ReceiverRow | null;
  if (!r) throw notFound();
  await syncQueue(env, r.queue_id);
  return { receiver: toView(r) };
}

/**
 * Revokes every live receiver of a queue (demo seed re-runs). D1 only: the
 * seed makes a new receiver right after, and that tells the queue.
 */
export async function revokeQueueReceivers(
  d1: D1Database,
  queueId: string,
  now: number,
): Promise<void> {
  await d1
    .prepare(
      "UPDATE ble_receivers SET revoked_at = ? WHERE queue_id = ? AND revoked_at IS NULL",
    )
    .bind(now, queueId)
    .run();
}
