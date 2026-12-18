import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  AddPersonResponse,
  BLE_WINDOW_SEC,
  BleEventResponse,
  BleWakeData,
  BusinessView,
  beaconIdFor,
  beaconIdWith,
  bleWindowIndex,
  bytesToHex,
  ClaimResponse,
  ConsoleState,
  hexToBytes,
  portableHmacSha256,
  QPEER_BLE_SERVICE_UUID,
  QueueView,
  TokenView,
} from "@qpeer/shared";
import { beforeAll, describe, expect, it } from "vitest";
import { webCryptoHmacSha256 } from "../src/lib/beacon";
import {
  bindBeacon,
  createReceiver,
  resolveBeacon,
  revokeReceiver,
} from "../src/modules/ble/service";
import { pushOverride } from "../src/modules/notifications/expo-push";
import type { QueueDO } from "../src/queue/queue-do";
import { approveBusiness, expectOk, makeTestApi } from "./helpers";
import {
  addDevice,
  collect,
  fakePush,
  JAMMU,
  MIN,
  must,
  seedQueue as seedPlainQueue,
  stubFor,
  waitFor,
} from "./queue-helpers";

/** A queue with a live receiver: only those give beacons and wakes (slice 3). */
const seedQueue: typeof seedPlainQueue = (opts = {}) =>
  seedPlainQueue({ receiver: true, ...opts });

/*
 * Bluetooth gate stage 2, slice 1 (server, owner approved 2026-12-14):
 * per-ticket beacon secrets, rotating ids resolved in windows −3 … +1, and the
 * silent `ble_start` / `ble_stop` wake messages.
 */

type Api = Awaited<ReturnType<typeof makeTestApi>>;
type Stub = Awaited<ReturnType<typeof seedQueue>>["stub"];

let push: ReturnType<typeof fakePush>;
let api: Api;

beforeAll(async () => {
  api = await makeTestApi();
  push = fakePush();
  pushOverride.transport = push.transport;
});

const WINDOW_MS = BLE_WINDOW_SEC * 1000;
const NEAR = { lat: JAMMU.lat, lng: JAMMU.lng, accuracyM: 20, mocked: false };

/** A walk-in (with a push device unless `device: false`). */
async function join(
  stub: Stub,
  opts: { device?: boolean; userId?: string } = {},
): Promise<TokenView> {
  const user = opts.userId ?? crypto.randomUUID();
  if (opts.device !== false) {
    await addDevice(user, `ExponentPushToken[s2-${user}]`);
  }
  return TokenView.parse(
    must(
      await stub.allocate({ method: "walkin", userId: user, cls: "regular" }),
    ).token,
  );
}

/** The ticket's secret in the DO and in D1 (after the outbox). */
async function secretsOf(stub: Stub, id: string) {
  let inDo: string | null = null;
  await runInDurableObject(stub, (_i: QueueDO, state) => {
    const r = state.storage.sql
      .exec<{ s: string | null }>(
        "SELECT beacon_secret AS s FROM tokens WHERE id = ?",
        id,
      )
      .toArray()[0];
    inDo = r?.s ?? null;
  });
  await stub.flushOutbox();
  const row = await env.DB.prepare(
    "SELECT beacon_secret AS s FROM tokens WHERE id = ?",
  )
    .bind(id)
    .first<{ s: string | null }>();
  return { inDo: inDo as string | null, inD1: row?.s ?? null };
}

/** Moves the DO clock to the middle of the next rotating window; returns (now, window). */
async function midWindow(stub: Stub) {
  const now = await stub.testAdvanceClock(0);
  const next = (bleWindowIndex(now) + 1) * WINDOW_MS + WINDOW_MS / 2;
  const at = await stub.testAdvanceClock(next - now);
  return { now: at, w: bleWindowIndex(at) };
}

const idHex = (secret: string, w: number) =>
  bytesToHex(beaconIdFor(hexToBytes(secret), w));

function wakeData(tokenId: string) {
  return push.wakes(tokenId).map((m) => BleWakeData.parse(m.data));
}

// =====================================================================
// beaconIdFor (shared, portable) vs Web Crypto
// =====================================================================

describe("beaconIdFor", () => {
  it("is deterministic, starts with the QP tag, differs per window, and matches Web Crypto", async () => {
    const secret = hexToBytes("00112233445566778899aabbccddeeff");
    const a = beaconIdFor(secret, 5_901_234);
    expect(a).toHaveLength(8);
    expect([a[0], a[1]]).toEqual([0x51, 0x50]);
    expect(bytesToHex(beaconIdFor(secret, 5_901_234))).toBe(bytesToHex(a));
    expect(bytesToHex(beaconIdFor(secret, 5_901_235))).not.toBe(bytesToHex(a));
    for (const w of [0, 1, 255, 256, 5_901_234, 2 ** 40]) {
      const viaWeb = await beaconIdWith(webCryptoHmacSha256, secret, w);
      const viaPortable = await beaconIdWith(portableHmacSha256, secret, w);
      expect(bytesToHex(viaWeb)).toBe(bytesToHex(beaconIdFor(secret, w)));
      expect(bytesToHex(viaPortable)).toBe(bytesToHex(viaWeb));
    }
  });
});

// =====================================================================
// Secrets on every allocate path, only for the owner
// =====================================================================

describe("Beacon secret: every allocate path", () => {
  it("walk-in, reservation: a 16-byte secret in the DO and in D1, and in the owner's answer", async () => {
    const { stub } = await seedQueue();
    const w = await join(stub);
    expect(w.beacon).toEqual({
      secret: expect.stringMatching(/^[0-9a-f]{32}$/),
      epochSec: 0,
      windowSec: BLE_WINDOW_SEC,
      serviceUuid: QPEER_BLE_SERVICE_UUID,
    });
    expect(await secretsOf(stub, w.id)).toEqual({
      inDo: w.beacon?.secret,
      inD1: w.beacon?.secret,
    });
    const r = TokenView.parse(
      must(
        await stub.allocate({
          method: "remote",
          userId: crypto.randomUUID(),
          cls: "regular",
          paymentOrderId: `order_${crypto.randomUUID()}`,
          paymentId: crypto.randomUUID(),
        }),
      ).token,
    );
    expect(r.beacon?.secret).toMatch(/^[0-9a-f]{32}$/);
    expect(r.beacon?.secret).not.toBe(w.beacon?.secret);
  });

  it("Priority Pass: a secret at booking, kept through check-in", async () => {
    const { stub } = await seedQueue({ settings: { priorityEnabled: true } });
    const userId = crypto.randomUUID();
    const booked = TokenView.parse(
      must(
        await stub.book({
          userId,
          paymentOrderId: `order_${crypto.randomUUID()}`,
          paymentId: crypto.randomUUID(),
          deviceHash: null,
        }),
      ).token,
    );
    expect(booked.beacon?.secret).toMatch(/^[0-9a-f]{32}$/);
    const checked = TokenView.parse(
      must(await stub.checkIn(booked.id, userId)),
    );
    expect(checked.state).toBe("WAITING");
    expect(checked.beacon?.secret).toBe(booked.beacon?.secret);
  });

  it("staff add / urgent case: no secret until claimed; the claim gives one", async () => {
    const { stub } = await seedQueue();
    const added = must(await stub.addPerson("Ravi"));
    expect(added.token.beacon).toBeUndefined();
    expect(await secretsOf(stub, added.token.id)).toEqual({
      inDo: null,
      inD1: null,
    });
    const triage = must(await stub.insertTriage());
    expect(triage.token.beacon).toBeUndefined();
    expect((await secretsOf(stub, triage.token.id)).inDo).toBeNull();

    const claimed = TokenView.parse(
      must(await stub.claim(added.token.checkCode ?? "", crypto.randomUUID())),
    );
    expect(claimed.beacon?.secret).toMatch(/^[0-9a-f]{32}$/);
    expect(await secretsOf(stub, added.token.id)).toEqual({
      inDo: claimed.beacon?.secret,
      inD1: claimed.beacon?.secret,
    });
  });

  it("carry-over keeps the ticket's secret", async () => {
    const { stub } = await seedQueue({ settings: { ticketValidityMin: 600 } });
    const t = await join(stub);
    must(await stub.close());
    must(await stub.open());
    const after = TokenView.parse(must(await stub.getToken(t.id)).token);
    expect(after.carriedOver).toBe(true);
    expect(must(await stub.getToken(t.id)).beacon?.secret).toBe(
      t.beacon?.secret,
    );
  });
});

describe("Beacon secret: only the owner sees it", () => {
  let owner: string;
  let customer: string;

  beforeAll(async () => {
    owner = await api.token({ sub: "s2-owner" });
    customer = await api.token({ sub: "s2-customer" });
    for (const t of [owner, customer]) await api.call("GET", "/v1/me", t);
  });

  it("join answer, GET /v1/tokens/:id and the socket: owner yes; staff, console and add-person no", async () => {
    const biz = await expectOk(
      await api.call("POST", "/v1/businesses", owner, {
        name: "Beacon Clinic",
        category: "clinic",
        location: JAMMU,
      }),
      201,
      BusinessView,
    );
    await approveBusiness(biz.id);
    const queue = await expectOk(
      await api.call("POST", `/v1/businesses/${biz.id}/queues`, owner, {
        name: "OPD",
      }),
      201,
      QueueView,
    );
    const q = queue.id;
    await expectOk(
      await api.call("POST", `/v1/queues/${q}/open`, owner),
      200,
      ConsoleState,
    );
    await createReceiver(
      env,
      biz.id,
      { queueId: q, label: "Door" },
      Date.now(),
    );
    const joined = await expectOk(
      await api.call("POST", `/v1/queues/${q}/join`, customer, NEAR),
      201,
      TokenView,
    );
    const secret = joined.beacon?.secret ?? "";
    expect(secret).toMatch(/^[0-9a-f]{32}$/);

    const mine = await expectOk(
      await api.call("GET", `/v1/tokens/${joined.id}`, customer),
      200,
      TokenView,
    );
    expect(mine.beacon?.secret).toBe(secret);

    // Staff of the business (the owner here) read the same ticket: no beacon.
    const staffRes = await api.call("GET", `/v1/tokens/${joined.id}`, owner);
    const staffText = await staffRes.text();
    expect(staffRes.status).toBe(200);
    expect(staffText).not.toContain(secret);
    expect(TokenView.parse(JSON.parse(staffText)).beacon).toBeUndefined();
    // …and nothing about it either: only an owner view says "none".
    expect(staffText).not.toContain("beaconOff");

    const con = await api.call("GET", `/v1/queues/${q}/console`, owner);
    expect(await con.text()).not.toContain(secret);
    const add = await api.call("POST", `/v1/queues/${q}/add-person`, owner, {
      name: "Asha",
    });
    expect(add.status).toBe(201);
    const addText = await add.text();
    expect(addText).not.toContain(secret);
    expect(AddPersonResponse.parse(JSON.parse(addText)).token.beacon).toBe(
      undefined,
    );
    const map = await api.call(
      "GET",
      `/v1/map?lat=${JAMMU.lat}&lng=${JAMMU.lng}`,
      customer,
    );
    expect(await map.text()).not.toContain(secret);

    // The owner's socket carries it.
    const sock = collect(
      await stubFor(q).fetch(
        new Request(`https://queue-do/live?tokenId=${joined.id}`, {
          headers: { Upgrade: "websocket" },
        }),
      ),
    );
    const first = await waitFor(() =>
      sock.messages.find((m) => m.type === "token"),
    );
    expect(first.type === "token" && first.token.beacon?.secret).toBe(secret);
    sock.ws.close();

    // The claimed slip: the claimer gets the secret.
    const slip = AddPersonResponse.parse(JSON.parse(addText));
    const other = await api.token({ sub: "s2-claimer" });
    await api.call("GET", "/v1/me", other);
    const claimed = await expectOk(
      await api.call("POST", `/v1/queues/${q}/claim`, other, {
        checkCode: slip.token.checkCode,
      }),
      200,
      ClaimResponse,
    );
    expect(claimed.token.beacon?.secret).toMatch(/^[0-9a-f]{32}$/);
  });

  it("an ended ticket carries no beacon any more", async () => {
    const { stub } = await seedQueue();
    const t = await join(stub);
    must(await stub.leave(t.id, null));
    expect(must(await stub.getToken(t.id)).beacon).toBeNull();
  });
});

// =====================================================================
// Resolver: rotating ids, windows −3 … +1, other queues, static fallback
// =====================================================================

describe("resolveBeacon: rotating ids", () => {
  it("resolves in windows −3 … +1 and not at −4 or +2", async () => {
    const { stub, queueId } = await seedQueue();
    const t = await join(stub);
    const secret = t.beacon?.secret ?? "";
    const { w } = await midWindow(stub);
    for (const d of [-3, -2, -1, 0, 1]) {
      expect(await stub.resolveBeacon(idHex(secret, w + d))).toEqual({
        tokenId: t.id,
        windowIndex: w + d,
      });
      expect(
        await resolveBeacon(env, queueId, idHex(secret, w + d), Date.now()),
      ).toEqual({ tokenId: t.id, windowIndex: w + d });
    }
    for (const d of [-4, 2]) {
      expect(await stub.resolveBeacon(idHex(secret, w + d))).toBeNull();
    }
    // The window moves on: the old "current" id is now −3, then −4.
    await stub.testAdvanceClock(3 * WINDOW_MS);
    expect((await stub.resolveBeacon(idHex(secret, w)))?.windowIndex).toBe(w);
    expect((await stub.resolveBeacon(idHex(secret, w + 2)))?.tokenId).toBe(
      t.id,
    );
    await stub.testAdvanceClock(WINDOW_MS);
    expect(await stub.resolveBeacon(idHex(secret, w))).toBeNull();
  });

  it("a late id switch: a 15-minute-old id still checks in, and its `left` after the new id is ignored", async () => {
    const q = await seedQueue();
    const a = await join(q.stub);
    await join(q.stub);
    must(await q.stub.next(1));
    const secret = a.beacon?.secret ?? "";
    const { w } = await midWindow(q.stub);
    const r = await createReceiver(
      env,
      q.businessId,
      { queueId: q.queueId, label: "Door" },
      Date.now(),
    );
    const post = async (type: "arrived" | "left", window: number) =>
      expectOk(
        await api.call(
          "POST",
          "/v1/ble/events",
          null,
          { beaconId: idHex(secret, window), type },
          { Authorization: `Bearer ${r.token}` },
        ),
        200,
        BleEventResponse,
      );
    // The phone's switch stalled: it still sends window w at w + 3.
    await q.stub.testAdvanceClock(3 * WINDOW_MS);
    expect((await post("arrived", w)).outcome).toBe("arrived");
    // It catches up and jumps to the current window.
    expect((await post("arrived", w + 3)).outcome).toBe("duplicate");
    // The stale id goes quiet: an id switch, not a leave.
    expect((await post("left", w)).outcome).toBe("ignored");
    expect(must(await q.stub.getToken(a.id)).token.state).toBe("CALLED");
    // The newest window is the id's own, not "now": a stale `left` for a
    // window between the two is ignored too.
    expect((await post("left", w + 2)).outcome).toBe("ignored");
    expect((await post("left", w + 3)).outcome).toBe("served");
  });

  it("a beacon of another queue's ticket is unknown here; an ended ticket resolves to nothing", async () => {
    const mine = await seedQueue();
    const other = await seedQueue();
    const x = await join(other.stub);
    const { w } = await midWindow(mine.stub);
    await other.stub.testAdvanceClock(
      (await mine.stub.testAdvanceClock(0)) -
        (await other.stub.testAdvanceClock(0)),
    );
    const id = idHex(x.beacon?.secret ?? "", w);
    expect(await resolveBeacon(env, mine.queueId, id, Date.now())).toBeNull();
    expect(
      (await resolveBeacon(env, other.queueId, id, Date.now()))?.tokenId,
    ).toBe(x.id);
    must(await other.stub.leave(x.id, null));
    expect(await other.stub.resolveBeacon(id)).toBeNull();
  });

  it("POST /v1/ble/events with a rotating id (hex): the called ticket arrives; a random tagged id is unknown", async () => {
    const q = await seedQueue();
    const a = await join(q.stub);
    await join(q.stub);
    must(await q.stub.next(1));
    const { w } = await midWindow(q.stub);
    const r = await createReceiver(
      env,
      q.businessId,
      { queueId: q.queueId, label: "Door" },
      Date.now(),
    );
    const post = (beaconId: string) =>
      api.call(
        "POST",
        "/v1/ble/events",
        null,
        { beaconId, type: "arrived" },
        { Authorization: `Bearer ${r.token}` },
      );
    const ok = await expectOk(
      await post(idHex(a.beacon?.secret ?? "", w)),
      200,
      BleEventResponse,
    );
    expect(ok.outcome).toBe("arrived");
    expect(ok.label).toBe(a.label);
    const unknown = await expectOk(
      await post(`5150${"0".repeat(12)}`),
      200,
      BleEventResponse,
    );
    expect(unknown.outcome).toBe("unknown_beacon");
    // Upper-case hex and 7 bytes are not beacon ids.
    expect((await post("5150AABBCCDDEEFF")).status).toBe(400);
    expect((await post("5150aabbccddee")).status).toBe(400);
  });

  it("an id switch is not a leave: `left` for the old id is ignored once the new id was heard", async () => {
    const q = await seedQueue();
    const a = await join(q.stub);
    const b = await join(q.stub);
    must(await q.stub.next(1));
    const secret = a.beacon?.secret ?? "";
    const { w } = await midWindow(q.stub);
    const r = await createReceiver(
      env,
      q.businessId,
      { queueId: q.queueId, label: "Door" },
      Date.now(),
    );
    const post = async (
      type: "arrived" | "left",
      window: number,
      of = secret,
    ) =>
      expectOk(
        await api.call(
          "POST",
          "/v1/ble/events",
          null,
          { beaconId: idHex(of, window), type },
          { Authorization: `Bearer ${r.token}` },
        ),
        200,
        BleEventResponse,
      );
    const stateOf = async (id: string) =>
      must(await q.stub.getToken(id)).token.state;

    expect((await post("arrived", w)).outcome).toBe("arrived");
    await q.stub.testAdvanceClock(WINDOW_MS);
    expect((await post("arrived", w + 1)).outcome).toBe("duplicate");
    const old = await post("left", w);
    expect(old.outcome).toBe("ignored");
    expect(old.served).toEqual([]);
    expect(await stateOf(a.id)).toBe("CALLED");

    // Really gone: the newest id is lost.
    const gone = await post("left", w + 1);
    expect(gone.outcome).toBe("served");
    expect(await stateOf(a.id)).toBe("SERVED");

    // A waiting ticket keeps its "here, waiting" note over a switch too.
    const bs = b.beacon?.secret ?? "";
    expect((await post("arrived", w + 1, bs)).outcome).toBe("here_waiting");
    await q.stub.testAdvanceClock(WINDOW_MS);
    expect((await post("arrived", w + 2, bs)).outcome).toBe("duplicate");
    await post("left", w + 1, bs);
    expect((await post("arrived", w + 2, bs)).outcome).toBe("duplicate");
  });

  /** A queue with a receiver: posts events like the laptop does, reads tickets. */
  async function gateFor() {
    const q = await seedQueue();
    const r = await createReceiver(
      env,
      q.businessId,
      { queueId: q.queueId, label: "Door" },
      Date.now(),
    );
    const post = async (
      type: "arrived" | "seen" | "left",
      of: TokenView,
      window: number,
    ) =>
      expectOk(
        await api.call(
          "POST",
          "/v1/ble/events",
          null,
          { beaconId: idHex(of.beacon?.secret ?? "", window), type },
          { Authorization: `Bearer ${r.token}` },
        ),
        200,
        BleEventResponse,
      );
    /** Everything the gate could change: tickets, meta (early call), counts. */
    const snapshot = () =>
      runInDurableObject(q.stub, (_i: QueueDO, state) => {
        const all = (sql: string) => state.storage.sql.exec(sql).toArray();
        return {
          tokens: all("SELECT * FROM tokens ORDER BY id"),
          early: all("SELECT * FROM meta WHERE key = 'early_call'"),
          outbox: all("SELECT COUNT(*) AS n FROM outbox"),
        };
      });
    const stateOf = async (id: string) =>
      must(await q.stub.getToken(id)).token.state;
    return { ...q, post, snapshot, stateOf };
  }

  it("a weak phone at the counter: `seen` keeps the place over the switch; its own `left` serves", async () => {
    const g = await gateFor();
    const a = await join(g.stub);
    must(await g.stub.next(1));
    const { w } = await midWindow(g.stub);
    expect((await g.post("arrived", a, w)).outcome).toBe("arrived");
    await g.stub.testAdvanceClock(WINDOW_MS);

    const before = await g.snapshot();
    const seen = await g.post("seen", a, w + 1);
    expect(seen).toMatchObject({
      outcome: "present",
      label: a.label,
      served: [],
      called: null,
    });
    // Only the window is noted: no state, early call, count or outbox row.
    const after = await g.snapshot();
    expect(after).toEqual({
      ...before,
      tokens: before.tokens.map((t) => ({ ...t, beacon_window: w + 1 })),
    });

    expect((await g.post("left", a, w)).outcome).toBe("ignored");
    expect(await g.stateOf(a.id)).toBe("CALLED");
    // A late `seen` of the old id does not bring it back.
    expect((await g.post("seen", a, w)).outcome).toBe("ignored");
    // The signal gets strong: nothing new.
    expect((await g.post("arrived", a, w + 1)).outcome).toBe("duplicate");
    // Walked away with the new id.
    expect((await g.post("left", a, w + 1)).served).toEqual([a.label]);
    expect(await g.stateOf(a.id)).toBe("SERVED");
  });

  it("here, waiting with a weak phone: the note survives the switch and goes with the new id", async () => {
    const g = await gateFor();
    const a = await join(g.stub);
    const { w } = await midWindow(g.stub);
    const hereAt = async () => (await g.snapshot()).tokens[0]?.here_at;
    expect((await g.post("arrived", a, w)).outcome).toBe("here_waiting");
    await g.stub.testAdvanceClock(WINDOW_MS);
    expect((await g.post("seen", a, w + 1)).outcome).toBe("present");
    await g.post("left", a, w);
    expect(await hereAt()).not.toBeNull();
    await g.post("left", a, w + 1);
    expect(await hereAt()).toBeNull();
    expect(await g.stateOf(a.id)).toBe("WAITING");
  });

  it("`seen` and `left` of someone not present change nothing (called or waiting)", async () => {
    const g = await gateFor();
    const called = await join(g.stub);
    const waiting = await join(g.stub);
    must(await g.stub.next(1));
    const { w } = await midWindow(g.stub);
    const before = await g.snapshot();
    for (const t of [called, waiting]) {
      for (const type of ["seen", "left"] as const) {
        expect(await g.post(type, t, w)).toMatchObject({
          outcome: "ignored",
          label: t.label,
          served: [],
          called: null,
        });
      }
    }
    expect(await g.snapshot()).toEqual(before);
    // They can still arrive with that id.
    expect((await g.post("arrived", called, w)).outcome).toBe("arrived");
  });

  it("walked away over the switch: served by the new id if it was seen, else by the old one", async () => {
    for (const heardNew of [true, false]) {
      const g = await gateFor();
      const a = await join(g.stub);
      must(await g.stub.next(1));
      const { w } = await midWindow(g.stub);
      await g.post("arrived", a, w);
      await g.stub.testAdvanceClock(WINDOW_MS);
      if (heardNew) await g.post("seen", a, w + 1);
      const old = await g.post("left", a, w);
      expect(old.outcome).toBe(heardNew ? "ignored" : "served");
      if (heardNew) {
        expect((await g.post("left", a, w + 1)).outcome).toBe("served");
      }
      expect(await g.stateOf(a.id)).toBe("SERVED");
    }
  });

  it("stage 1 static demo bindings still work (fallback)", async () => {
    const q = await seedQueue();
    const a = await join(q.stub);
    must(await q.stub.next(1));
    await bindBeacon(env.DB, "QPDEMO42", a.id, Date.now());
    expect(await resolveBeacon(env, q.queueId, "QPDEMO42", Date.now())).toEqual(
      {
        tokenId: a.id,
        windowIndex: null,
      },
    );
    // A static id without the QP tag works too (not sent to the DO).
    await bindBeacon(env.DB, "ZZDEMO01", a.id, Date.now());
    expect(await resolveBeacon(env, q.queueId, "ZZDEMO01", Date.now())).toEqual(
      {
        tokenId: a.id,
        windowIndex: null,
      },
    );
    expect(must(await q.stub.arrived(a.id)).outcome).toBe("arrived");
  });
});

// =====================================================================
// Wake messages
// =====================================================================

describe("ble_start / ble_stop wake messages", () => {
  it("ble_start once when ≤ 3 ahead: silent, high priority, data only", async () => {
    const { stub, queueId } = await seedQueue();
    const t = [];
    for (let i = 0; i < 6; i++) t.push(await join(stub));
    await stub.flushOutbox();
    // 0–3 people ahead → started; 4 and 5 ahead → not yet.
    for (const x of t.slice(0, 4)) {
      expect(wakeData(x.id).map((d) => d.kind)).toEqual(["ble_start"]);
    }
    expect(push.wakes(t[4].id)).toHaveLength(0);
    expect(push.wakes(t[5].id)).toHaveLength(0);
    const msg = push.wakes(t[0].id)[0];
    expect(msg).toEqual({
      to: expect.stringMatching(/^ExponentPushToken\[/),
      priority: "high",
      contentAvailable: true,
      data: {
        kind: "ble_start",
        v: 1,
        tokenId: t[0].id,
        queueId,
        placeName: "OPD, Test Clinic",
      },
    });
    expect(msg).not.toHaveProperty("title");
    expect(msg).not.toHaveProperty("body");
    expect(msg).not.toHaveProperty("sound");
    expect(msg).not.toHaveProperty("channelId");
    // One call moves t[4] to 3 ahead: it starts; nobody gets a second one.
    must(await stub.next(1));
    await stub.flushOutbox();
    expect(wakeData(t[4].id).map((d) => d.kind)).toEqual(["ble_start"]);
    expect(push.wakes(t[5].id)).toHaveLength(0);
    for (const x of t.slice(0, 4)) {
      expect(wakeData(x.id).filter((d) => d.kind === "ble_start")).toHaveLength(
        1,
      );
    }
    // Push tickets are recorded like other alerts.
    const n = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM push_tickets WHERE token_id = ? AND kind = 'ble_start'",
    )
      .bind(t[0].id)
      .first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("ble_start on call when the call comes first: a slip claimed after it was called", async () => {
    const { stub } = await seedQueue();
    const added = must(await stub.addPerson("Ravi"));
    must(await stub.next(1)); // the slip is called; no owner, no secret yet
    await stub.flushOutbox();
    expect(push.wakes(added.token.id)).toHaveLength(0);
    const userId = crypto.randomUUID();
    await addDevice(userId, `ExponentPushToken[s2c-${userId}]`);
    must(await stub.claim(added.token.checkCode ?? "", userId));
    await stub.flushOutbox();
    expect(wakeData(added.token.id).map((d) => d.kind)).toEqual(["ble_start"]);
    // Still once: more changes send nothing new.
    must(await stub.noShow(added.token.id));
    must(await stub.admit(added.token.id));
    await stub.flushOutbox();
    expect(wakeData(added.token.id).map((d) => d.kind)).toEqual(["ble_start"]);
  });

  it("a ticket far back gets ble_start only when it reaches 3 ahead", async () => {
    const { stub } = await seedQueue();
    for (let i = 0; i < 5; i++) await join(stub, { device: false });
    const t = await join(stub); // 5 ahead
    await stub.flushOutbox();
    expect(push.wakes(t.id)).toHaveLength(0);
    must(await stub.next(1)); // 4 ahead
    await stub.flushOutbox();
    expect(push.wakes(t.id)).toHaveLength(0);
    must(await stub.next(1)); // 3 ahead
    await stub.flushOutbox();
    expect(wakeData(t.id).map((d) => d.kind)).toEqual(["ble_start"]);
    const con = ConsoleState.parse(await stub.getState());
    expect(con.waiting.findIndex((w) => w.id === t.id)).toBe(3);
  });

  it("ble_stop on each ending: served, left, cancelled, expired at close", async () => {
    const { stub, queueId } = await seedQueue();
    const served = await join(stub);
    const left = await join(stub);
    const closed = await join(stub);
    const payer = crypto.randomUUID();
    await addDevice(payer, `ExponentPushToken[s2p-${payer}]`);
    const paid = TokenView.parse(
      must(
        await stub.allocate({
          method: "remote",
          userId: payer,
          cls: "regular",
          paymentOrderId: `order_${crypto.randomUUID()}`,
          paymentId: crypto.randomUUID(),
        }),
      ).token,
    );
    must(await stub.next(1));
    must(await stub.served(served.id));
    must(await stub.leave(left.id, (await ownerOf(stub, left.id)) ?? ""));
    must(await stub.cancel(paid.id, null)); // a paid ticket → CANCELLED
    must(await stub.close()); // the rest → EXPIRED
    await stub.flushOutbox();
    const stopOf = (id: string) =>
      wakeData(id).filter((d) => d.kind === "ble_stop");
    expect(stopOf(served.id)).toEqual([
      { kind: "ble_stop", v: 1, tokenId: served.id, queueId, state: "SERVED" },
    ]);
    expect(stopOf(left.id)[0]?.state).toBe("LEFT");
    expect(stopOf(paid.id)[0]?.state).toBe("CANCELLED");
    expect(stopOf(closed.id)[0]?.state).toBe("EXPIRED");
    for (const x of [served, left, paid, closed]) {
      expect(stopOf(x.id)).toHaveLength(1);
      expect(push.wakes(x.id).at(-1)).toMatchObject({
        priority: "high",
        contentAvailable: true,
      });
    }
    // Nothing more on later alarms.
    await stub.testAdvanceClock(10 * MIN);
    await stub.flushOutbox();
    expect(stopOf(served.id)).toHaveLength(1);
  });

  it("ble_stop when a missed ticket expires (second miss)", async () => {
    const { stub } = await seedQueue({ settings: { graceMinutes: 1 } });
    const t = await join(stub);
    await join(stub, { device: false });
    must(await stub.next(1));
    must(await stub.noShow(t.id));
    await stub.testAdvanceClock(2 * MIN);
    await runAlarm(stub);
    expect(TokenView.parse(must(await stub.getToken(t.id)).token).state).toBe(
      "MISSED",
    );
    // MISSED is not an ending: no stop yet.
    await stub.flushOutbox();
    expect(wakeData(t.id).map((d) => d.kind)).toEqual(["ble_start"]);
    must(await stub.rejoin(t.id, (await ownerOf(stub, t.id)) ?? ""));
    // Called again, misses again → EXPIRED.
    for (let i = 0; i < 3; i++) {
      const v = TokenView.parse(must(await stub.getToken(t.id)).token);
      if (v.state === "CALLED") break;
      must(await stub.next(1));
    }
    must(await stub.noShow(t.id));
    await stub.testAdvanceClock(2 * MIN);
    await runAlarm(stub);
    await stub.flushOutbox();
    expect(TokenView.parse(must(await stub.getToken(t.id)).token).state).toBe(
      "EXPIRED",
    );
    expect(wakeData(t.id).map((d) => d.kind)).toEqual([
      "ble_start",
      "ble_stop",
    ]);
  });

  it("undo of a served sends ble_start again, and ble_stop again at the next ending", async () => {
    const { stub } = await seedQueue();
    const a = await join(stub);
    await join(stub);
    must(await stub.next(1)); // a called
    must(await stub.next(1)); // a served, b called
    await stub.flushOutbox();
    expect(wakeData(a.id).map((d) => d.kind)).toEqual([
      "ble_start",
      "ble_stop",
    ]);
    must(await stub.undoNext()); // a CALLED again
    await stub.flushOutbox();
    expect(wakeData(a.id).map((d) => d.kind)).toEqual([
      "ble_start",
      "ble_stop",
      "ble_start",
    ]);
    must(await stub.served(a.id));
    await stub.flushOutbox();
    expect(wakeData(a.id).map((d) => d.kind)).toEqual([
      "ble_start",
      "ble_stop",
      "ble_start",
      "ble_stop",
    ]);
  });

  it("no wake goes to tickets without a device, without an owner, or without a secret", async () => {
    const { stub } = await seedQueue();
    const noDevice = await join(stub, { device: false });
    const added = must(await stub.addPerson("Ravi"));
    const triage = must(await stub.insertTriage());
    must(await stub.next(1));
    must(await stub.next(1));
    must(await stub.next(1));
    must(await stub.close());
    await stub.flushOutbox();
    for (const id of [noDevice.id, added.token.id, triage.token.id]) {
      expect(push.sent.filter((m) => m.data.tokenId === id)).toHaveLength(0);
    }
    // The DO did queue wakes for the owner without a device (the push step
    // found no device), but none for the ownerless tickets.
    const n = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM push_tickets WHERE token_id IN (?, ?, ?)`,
    )
      .bind(noDevice.id, added.token.id, triage.token.id)
      .first<{ n: number }>();
    expect(n?.n).toBe(0);
  });
});

// =====================================================================
// Slice 3: only queues with a live receiver
// =====================================================================

describe("only a queue with a live receiver gives beacons and wakes", () => {
  const kinds = (id: string) => wakeData(id).map((d) => d.kind);
  const viewOf = async (stub: Stub, id: string) =>
    must(await stub.getToken(id)).beacon;
  const addReceiver = (q: { businessId: string; queueId: string }) =>
    createReceiver(
      env,
      q.businessId,
      { queueId: q.queueId, label: "Door" },
      Date.now(),
    );

  it("no receiver: the secret is made, but no beacon in views and no wakes", async () => {
    const q = await seedPlainQueue();
    const t = await join(q.stub);
    expect(t.beacon).toBeUndefined();
    expect(t.beaconOff).toBe(true);
    expect(await viewOf(q.stub, t.id)).toBeNull();
    expect((await secretsOf(q.stub, t.id)).inDo).toMatch(/^[0-9a-f]{32}$/);
    must(await q.stub.next(1));
    must(await q.stub.served(t.id));
    const u = await join(q.stub);
    must(await q.stub.close());
    await q.stub.flushOutbox();
    expect(push.wakes(t.id)).toHaveLength(0);
    expect(push.wakes(u.id)).toHaveLength(0);
  });

  it("an owner without a beacon gets `beaconOff`, never `beacon: null` (older apps refuse a null)", async () => {
    const q = await seedPlainQueue();
    const me = await api.token({ sub: "s3-owner" });
    await api.call("GET", "/v1/me", me);
    const row = await env.DB.prepare(
      "SELECT id FROM users WHERE firebase_uid = ?",
    )
      .bind("s3-owner")
      .first<{ id: string }>();
    const t = await join(q.stub, { device: false, userId: row?.id });
    const json = (await (
      await api.call("GET", `/v1/tokens/${t.id}`, me)
    ).json()) as Record<string, unknown>;
    expect(json).not.toHaveProperty("beacon");
    expect(json.beaconOff).toBe(true);
    await addReceiver(q);
    const after = (await (
      await api.call("GET", `/v1/tokens/${t.id}`, me)
    ).json()) as Record<string, unknown>;
    expect(after.beacon).toMatchObject({ windowSec: BLE_WINDOW_SEC });
    expect(after).not.toHaveProperty("beaconOff");
  });

  it("added while people wait: beacon on the next view and on the open socket, start only for ≤ 3 ahead", async () => {
    const q = await seedPlainQueue();
    const t = [];
    for (let i = 0; i < 5; i++) t.push(await join(q.stub));
    const sock = collect(
      await q.stub.fetch(
        new Request(`https://queue-do/live?tokenId=${t[4].id}`, {
          headers: { Upgrade: "websocket" },
        }),
      ),
    );
    await addReceiver(q);
    await waitFor(() =>
      sock.messages.find((m) => m.type === "token" && m.token.beacon),
    );
    sock.ws.close();
    await q.stub.flushOutbox();
    for (const x of t) {
      expect((await viewOf(q.stub, x.id))?.secret).toMatch(/^[0-9a-f]{32}$/);
    }
    for (const x of t.slice(0, 4)) expect(kinds(x.id)).toEqual(["ble_start"]);
    expect(kinds(t[4].id)).toEqual([]);
  });

  it("the last receiver revoked: started tickets stop, views lose the beacon; a new one starts them again", async () => {
    const q = await seedPlainQueue();
    const one = await addReceiver(q);
    const two = await addReceiver(q);
    const t = [];
    for (let i = 0; i < 5; i++) t.push(await join(q.stub));
    const revoke = (id: string) =>
      revokeReceiver(env, q.businessId, id, Date.now());

    await revoke(one.receiver.id);
    await q.stub.flushOutbox();
    expect(kinds(t[0].id)).toEqual(["ble_start"]); // the other still lives
    expect(await viewOf(q.stub, t[0].id)).not.toBeNull();

    await revoke(two.receiver.id);
    await revoke(two.receiver.id); // twice: nothing more
    await q.stub.flushOutbox();
    expect(wakeData(t[0].id).at(-1)).toMatchObject({
      kind: "ble_stop",
      state: "WAITING",
    });
    expect(kinds(t[0].id)).toEqual(["ble_start", "ble_stop"]);
    expect(kinds(t[4].id)).toEqual([]); // never started
    expect(await viewOf(q.stub, t[0].id)).toBeNull();
    // An ending without a receiver sends nothing.
    must(await q.stub.leave(t[1].id, null));
    await q.stub.flushOutbox();
    expect(kinds(t[1].id)).toEqual(["ble_start", "ble_stop"]);

    await addReceiver(q);
    await q.stub.flushOutbox();
    expect(kinds(t[0].id)).toEqual(["ble_start", "ble_stop", "ble_start"]);
  });

  it("close stops a started ticket that is carried over; the next open starts it again", async () => {
    const q = await seedQueue({ settings: { ticketValidityMin: 600 } });
    const t = [];
    for (let i = 0; i < 5; i++) t.push(await join(q.stub));
    await q.stub.flushOutbox();
    must(await q.stub.close());
    await q.stub.flushOutbox();
    expect(kinds(t[0].id)).toEqual(["ble_start", "ble_stop"]);
    expect(kinds(t[4].id)).toEqual([]);
    expect(must(await q.stub.getToken(t[0].id)).token.state).toBe("WAITING");
    // Nothing starts while it is closed.
    await q.stub.testAdvanceClock(10 * MIN);
    await runAlarm(q.stub);
    await q.stub.flushOutbox();
    expect(kinds(t[0].id)).toHaveLength(2);
    must(await q.stub.open());
    await q.stub.flushOutbox();
    expect(kinds(t[0].id)).toEqual(["ble_start", "ble_stop", "ble_start"]);
    expect(kinds(t[4].id)).toEqual([]);
    // Its real end still stops it.
    must(await q.stub.leave(t[0].id, null));
    await q.stub.flushOutbox();
    expect(kinds(t[0].id).at(-1)).toBe("ble_stop");
  });

  it("a queue that was open before the flag existed reads its receiver once at the next start", async () => {
    const q = await seedQueue();
    const t = await join(q.stub);
    // The state of a DO from before slice 3: no stored flag.
    await runInDurableObject(q.stub, (_i: QueueDO, state) => {
      state.storage.sql.exec("DELETE FROM meta WHERE key = 'ble_receiver'");
    });
    await evictDurableObject(q.stub);
    expect(await viewOf(q.stub, t.id)).not.toBeNull();
  });

  it("open heals a flag that missed a change", async () => {
    const q = await seedPlainQueue({ open: false });
    // Only D1 knows about this one (the call to the queue failed).
    await env.DB.prepare(
      "INSERT INTO ble_receivers (id, business_id, queue_id, label, token_hash, created_at) VALUES (?, ?, ?, 'Door', ?, ?)",
    )
      .bind(
        crypto.randomUUID(),
        q.businessId,
        q.queueId,
        crypto.randomUUID(),
        Date.now(),
      )
      .run();
    must(await q.stub.open());
    expect((await join(q.stub)).beacon).toBeDefined();
  });
});

/** The ticket's owner (user id) from the DO. */
async function ownerOf(stub: Stub, id: string): Promise<string | null> {
  return must(await stub.getToken(id)).userId;
}

/** Runs due alarms (grace expiry etc.). */
async function runAlarm(stub: Stub) {
  await runDurableObjectAlarm(stub);
}
