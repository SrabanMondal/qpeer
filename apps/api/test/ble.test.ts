import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  BleEventResponse,
  BleGateState,
  BleReceiversResponse,
  BleReceiverView,
  ConsoleState,
  CreateBleReceiverResponse,
  QUEUE_SETTINGS_DEFAULTS,
  type QueueSettings,
  TokenView,
} from "@qpeer/shared";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { bindBeacon, resolveBeacon } from "../src/modules/ble/service";
import { pushOverride } from "../src/modules/notifications/expo-push";
import type { GateResult } from "../src/queue/queue-do";
import { expectError, expectOk, makeTestApi } from "./helpers";
import { addDevice, fakePush, MIN, must, seedQueue } from "./queue-helpers";

/*
 * Bluetooth gate, stage 1 (owner approved 2026-12-14): a receiver at the
 * room's door posts `arrived` / `left` for beacons; the Worker resolves a
 * beacon to a ticket of the receiver's queue and the QueueDO marks the
 * ticket at the counter, served, and calls the next person (autoNext).
 * The early call sends "come to the door now" at 20% of the per-person
 * time.
 */

let push: ReturnType<typeof fakePush>;

beforeAll(() => {
  push = fakePush();
  pushOverride.transport = push.transport;
});

type Stub = Awaited<ReturnType<typeof seedQueue>>["stub"];

/** The default hint (5 min) is the per-person time of a fresh queue. */
const PER_PERSON_MS = QUEUE_SETTINGS_DEFAULTS.serviceMinutesHint * MIN;
const EARLY_MS = 0.2 * PER_PERSON_MS;

/** A walk-in with a push device; returns its view. */
async function join(stub: Stub): Promise<TokenView> {
  const user = crypto.randomUUID();
  await addDevice(user, `ExponentPushToken[ble-${user}]`);
  const r = must(
    await stub.allocate({ method: "walkin", userId: user, cls: "regular" }),
  );
  return TokenView.parse(r.token);
}

async function consoleOf(stub: Stub) {
  return ConsoleState.parse(await stub.getState());
}

async function stateOf(stub: Stub, id: string) {
  return TokenView.parse(must(await stub.getToken(id)).token).state;
}

function gate(r: Awaited<ReturnType<Stub["arrived"]>>): GateResult {
  const v = must(r);
  BleGateState.parse(v.state);
  return v;
}

/** A, B, C in line and A called. */
async function room(settings: Partial<QueueSettings> = {}) {
  const q = await seedQueue({ settings });
  const a = await join(q.stub);
  const b = await join(q.stub);
  const c = await join(q.stub);
  must(await q.stub.next(1));
  return { ...q, a, b, c };
}

describe("Bluetooth gate: QueueDO arrived / left", () => {
  it("arrived on a CALLED ticket: at the counter (the ticket check); again is a duplicate", async () => {
    const { stub, a } = await room();
    const r = gate(await stub.arrived(a.id));
    expect(r.outcome).toBe("arrived");
    expect(r.label).toBe(a.label);
    expect(r.served).toEqual([]);
    expect(r.state.current?.tokenId).toBe(a.id);
    expect(r.state.current?.arrivedAt).toBeTypeOf("number");
    const con = await consoleOf(stub);
    expect(con.serving[0]?.id).toBe(a.id);
    expect(con.serving[0]?.arrivedAt).toBe(r.state.current?.arrivedAt);
    // Still CALLED: arriving changes no state.
    expect(await stateOf(stub, a.id)).toBe("CALLED");
    const again = gate(await stub.arrived(a.id));
    expect(again.outcome).toBe("duplicate");
  });

  it("arrived on a WAITING ticket is only noted (here, waiting): no state change, nobody served", async () => {
    const { stub, a, c } = await room();
    const before = TokenView.parse(must(await stub.getToken(c.id)).token);
    const r = gate(await stub.arrived(c.id));
    expect(r.outcome).toBe("here_waiting");
    expect(r.served).toEqual([]);
    const after = TokenView.parse(must(await stub.getToken(c.id)).token);
    expect(after.state).toBe("WAITING");
    expect(after.peopleAhead).toBe(before.peopleAhead);
    expect(await stateOf(stub, a.id)).toBe("CALLED");
    const con = await consoleOf(stub);
    expect(con.waiting.find((t) => t.id === c.id)?.hereAt).toBeTypeOf("number");
    expect(gate(await stub.arrived(c.id)).outcome).toBe("duplicate");
    // Walking away again only drops the note.
    expect(gate(await stub.left(c.id)).outcome).toBe("ignored");
    expect(
      (await consoleOf(stub)).waiting.find((t) => t.id === c.id)?.hereAt,
    ).toBeNull();
  });

  it("called while already near the counter: arrived at once, then left → SERVED; Undo puts the note back", async () => {
    const { stub, b } = await room();
    expect(gate(await stub.arrived(b.id)).outcome).toBe("here_waiting");
    must(await stub.next(1));
    expect((await consoleOf(stub)).serving[0]).toMatchObject({
      id: b.id,
      arrivedAt: expect.any(Number),
      hereAt: null,
    });
    must(await stub.undoNext());
    expect(
      (await consoleOf(stub)).waiting.find((t) => t.id === b.id),
    ).toMatchObject({ arrivedAt: null, hereAt: expect.any(Number) });
    must(await stub.next(1));
    expect(gate(await stub.left(b.id)).outcome).toBe("served");
    expect(await stateOf(stub, b.id)).toBe("SERVED");
  });

  it("left after arriving → SERVED; with autoNext off nobody is called", async () => {
    const { stub, a, b } = await room();
    gate(await stub.arrived(a.id));
    const r = gate(await stub.left(a.id));
    expect(r.outcome).toBe("served");
    expect(r.served).toEqual([a.label]);
    expect(r.called).toBeNull();
    expect(await stateOf(stub, a.id)).toBe("SERVED");
    expect(await stateOf(stub, b.id)).toBe("WAITING");
    expect((await consoleOf(stub)).serving).toHaveLength(0);
  });

  it("left with autoNext on → SERVED and the next person is called at once", async () => {
    const { stub, a, b } = await room({ autoNext: true });
    gate(await stub.arrived(a.id));
    const r = gate(await stub.left(a.id));
    expect(r.outcome).toBe("served");
    expect(r.called).toBe(b.label);
    expect(await stateOf(stub, a.id)).toBe("SERVED");
    expect(await stateOf(stub, b.id)).toBe("CALLED");
    expect(r.state.current?.tokenId).toBe(b.id);
    expect(r.state.current?.arrivedAt).toBeNull();
    // Staff taps still work (Undo of the auto call, then Next again).
    must(await stub.undoNext());
    expect(await stateOf(stub, b.id)).toBe("WAITING");
    must(await stub.next(1));
    expect(await stateOf(stub, b.id)).toBe("CALLED");
  });

  it("left of a called ticket that never arrived is ignored", async () => {
    const { stub, a } = await room({ autoNext: true });
    const r = gate(await stub.left(a.id));
    expect(r.outcome).toBe("ignored");
    expect(await stateOf(stub, a.id)).toBe("CALLED");
  });

  it("an ended ticket and a closed queue are ignored", async () => {
    const { stub, a, b } = await room();
    must(await stub.served(a.id));
    expect(gate(await stub.arrived(a.id)).outcome).toBe("ignored");
    must(await stub.close());
    expect(gate(await stub.arrived(b.id)).outcome).toBe("ignored");
  });
});

describe("Bluetooth gate: early call", () => {
  it("due at arrival + 20% of the per-person time; one `come_now` to the next waiting ticket; no state change", async () => {
    const { stub, a, b, c } = await room();
    const r = gate(await stub.arrived(a.id));
    const arrivedAt = r.state.current?.arrivedAt ?? 0;
    expect(r.state.perPersonMs).toBe(PER_PERSON_MS);
    expect(r.state.earlyCall).toEqual({
      forTokenId: a.id,
      forLabel: a.label,
      dueAt: arrivedAt + EARLY_MS,
      sentAt: null,
      sentTo: null,
    });
    // Just before it is due: nothing.
    await stub.testAdvanceClock(EARLY_MS - 1000);
    await runDurableObjectAlarm(stub);
    await stub.flushOutbox();
    expect(push.kinds(b.id)).not.toContain("come_now");
    // Due: B (next in call order) gets it, once.
    await stub.testAdvanceClock(2000);
    await runDurableObjectAlarm(stub);
    await stub.flushOutbox();
    expect(push.kinds(b.id).filter((k) => k === "come_now")).toHaveLength(1);
    expect(push.kinds(c.id)).not.toContain("come_now");
    const msg = push.sent.find(
      (m) => m.data.tokenId === b.id && m.data.kind === "come_now",
    );
    expect(msg?.title).toBe(`You're next · #${b.label}`);
    expect(msg?.body).toMatch(/^Come to the door now\./);
    // Formal call still at served → next: B is WAITING.
    expect(await stateOf(stub, b.id)).toBe("WAITING");
    const con = await consoleOf(stub);
    expect(con.earlyCall?.sentTo).toBe(b.label);
    expect(con.earlyCall?.sentAt).toBeTypeOf("number");
    const st = BleGateState.parse(await stub.gateState());
    expect(st.next?.tokenId).toBe(b.id);
    expect(st.next?.comeNowAt).toBe(con.earlyCall?.sentAt);
    // Dedupe: later alarms and another arrival of A send nothing new.
    await stub.testAdvanceClock(5 * MIN);
    await runDurableObjectAlarm(stub);
    expect(gate(await stub.arrived(a.id)).outcome).toBe("duplicate");
    await stub.flushOutbox();
    expect(push.kinds(b.id).filter((k) => k === "come_now")).toHaveLength(1);
  });

  it("dedupe per ticket: a second arrival (new early call) does not alert the same ticket twice", async () => {
    const { stub, a, b } = await room();
    gate(await stub.arrived(a.id));
    await stub.testAdvanceClock(EARLY_MS + 1000);
    await runDurableObjectAlarm(stub);
    // Staff serve A by hand, then call B by hand: B arrives.
    must(await stub.next(1)); // A served, B called
    expect(await stateOf(stub, b.id)).toBe("CALLED");
    gate(await stub.arrived(b.id));
    await stub.testAdvanceClock(EARLY_MS + 1000);
    await runDurableObjectAlarm(stub);
    await stub.flushOutbox();
    expect(push.kinds(b.id).filter((k) => k === "come_now")).toHaveLength(1);
  });

  it("dropped when the person at the counter is served before it is due", async () => {
    const { stub, a, b } = await room();
    gate(await stub.arrived(a.id));
    gate(await stub.left(a.id));
    expect((await consoleOf(stub)).earlyCall ?? null).toBeNull();
    await stub.testAdvanceClock(EARLY_MS + 1000);
    await runDurableObjectAlarm(stub);
    await stub.flushOutbox();
    expect(push.kinds(b.id)).not.toContain("come_now");
  });
});

describe("Bluetooth gate: the next person arrives", () => {
  it("after the early call: the earlier one is served, the next is called (autoNext) and already at the counter", async () => {
    const { stub, a, b, c } = await room({ autoNext: true });
    gate(await stub.arrived(a.id));
    await stub.testAdvanceClock(EARLY_MS + 1000);
    await runDurableObjectAlarm(stub);
    const r = gate(await stub.arrived(b.id));
    expect(r.outcome).toBe("arrived");
    expect(r.served).toEqual([a.label]);
    expect(r.called).toBe(b.label);
    expect(await stateOf(stub, a.id)).toBe("SERVED");
    expect(await stateOf(stub, b.id)).toBe("CALLED");
    expect(r.state.current?.tokenId).toBe(b.id);
    expect(r.state.current?.arrivedAt).toBeTypeOf("number");
    // B's own early call now goes to C.
    expect(r.state.earlyCall?.forTokenId).toBe(b.id);
    expect(r.state.next?.tokenId).toBe(c.id);
  });

  it("with autoNext off: the earlier one is served, the arriving one is noted, nobody is called", async () => {
    const { stub, a, b } = await room();
    gate(await stub.arrived(a.id));
    await stub.testAdvanceClock(EARLY_MS + 1000);
    await runDurableObjectAlarm(stub);
    const r = gate(await stub.arrived(b.id));
    expect(r.outcome).toBe("served");
    expect(r.served).toEqual([a.label]);
    expect(r.called).toBeNull();
    expect(await stateOf(stub, a.id)).toBe("SERVED");
    expect(await stateOf(stub, b.id)).toBe("WAITING");
    const con = await consoleOf(stub);
    expect(con.serving).toHaveLength(0);
    expect(con.waiting[0]?.hereAt).toBeTypeOf("number");
  });

  it("a waiting ticket without the early call arriving early serves nobody", async () => {
    const { stub, a, b } = await room({ autoNext: true });
    gate(await stub.arrived(a.id));
    const r = gate(await stub.arrived(b.id));
    expect(r.outcome).toBe("here_waiting");
    expect(await stateOf(stub, a.id)).toBe("CALLED");
  });

  it("a called ticket arriving while an earlier arrived one is still called serves the earlier one", async () => {
    const { stub, a, b } = await room({ counters: 2 });
    gate(await stub.arrived(a.id));
    must(await stub.next(2)); // B called at counter 2; A still at counter 1
    const r = gate(await stub.arrived(b.id));
    expect(r.outcome).toBe("arrived");
    expect(r.served).toEqual([a.label]);
    expect(await stateOf(stub, a.id)).toBe("SERVED");
  });

  it("analytics: arrived and left events are counted per hour (ble_arrived, ble_left)", async () => {
    const { stub, queueId, a, c } = await room();
    gate(await stub.arrived(a.id));
    gate(await stub.arrived(c.id)); // here, waiting
    gate(await stub.left(a.id));
    must(await stub.close());
    await stub.flushOutbox();
    const row = await env.DB.prepare(
      "SELECT SUM(ble_arrived) AS arrived, SUM(ble_left) AS left_, SUM(served) AS served FROM analytics_hourly WHERE queue_id = ?",
    )
      .bind(queueId)
      .first();
    expect(row).toEqual({ arrived: 2, left_: 1, served: 1 });
  });
});

// ---------- Worker: receivers, tokens, beacons ----------

type Api = Awaited<ReturnType<typeof makeTestApi>>;
const ADMIN = "ble-admin@example.com";

describe("Bluetooth gate: POST /v1/ble/events and the admin block", () => {
  let api: Api;
  let admin: string;
  beforeAll(async () => {
    api = await makeTestApi({
      firebaseKeys: true,
      env: { ADMIN_FIREBASE_API_KEY: "test-web-api-key", ADMIN_EMAILS: ADMIN },
    });
    admin = await api.token({
      sub: "ble-admin",
      email: ADMIN,
      emailVerified: true,
    });
  });

  async function receiver(businessId: string, queueId: string) {
    return expectOk(
      await api.call(
        "POST",
        `/admin/api/businesses/${businessId}/ble-receivers`,
        admin,
        { queueId, label: "Room 1 door" },
      ),
      201,
      CreateBleReceiverResponse,
    );
  }
  const post = (token: string | null, body: unknown) =>
    api.call(
      "POST",
      "/v1/ble/events",
      null,
      body,
      token === null ? {} : { Authorization: `Bearer ${token}` },
    );
  async function event(
    token: string,
    beaconId: string,
    type: "arrived" | "left",
  ) {
    return expectOk(
      await post(token, { beaconId, type, rssi: -60, at: Date.now() }),
      200,
      BleEventResponse,
    );
  }
  /** A unique 8-character beacon id. */
  const beacon = () =>
    `QP${crypto.randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;

  it("admin makes a receiver for a queue (token once, hash stored) and lists it", async () => {
    const { businessId, queueId } = await seedQueue();
    const r = await receiver(businessId, queueId);
    expect(r.token).toMatch(/^qpb_[A-Za-z0-9_-]{43}$/);
    const stored = await env.DB.prepare(
      "SELECT token_hash FROM ble_receivers WHERE id = ?",
    )
      .bind(r.receiver.id)
      .first<{ token_hash: string }>();
    expect(stored?.token_hash).not.toContain(r.token);
    const list = await expectOk(
      await api.call(
        "GET",
        `/admin/api/businesses/${businessId}/ble-receivers`,
        admin,
      ),
      200,
      BleReceiversResponse,
    );
    expect(list.items.map((x) => x.id)).toEqual([r.receiver.id]);
    expect(list.queues).toEqual([
      { id: queueId, name: "OPD", autoNext: false },
    ]);
    // A queue of another business: 404.
    const other = await seedQueue();
    await expectError(
      await api.call(
        "POST",
        `/admin/api/businesses/${businessId}/ble-receivers`,
        admin,
        { queueId: other.queueId, label: "x" },
      ),
      404,
      "not_found",
    );
    // Not an admin: 403.
    const user = await api.token({ sub: "ble-user" });
    await expectError(
      await api.call(
        "GET",
        `/admin/api/businesses/${businessId}/ble-receivers`,
        user,
      ),
      403,
      "forbidden",
    );
  });

  it("the admin turns autoNext on and off; the QueueDO takes the new settings", async () => {
    const { businessId, queueId, stub } = await seedQueue();
    const set = async (autoNext: boolean) =>
      expect(
        (
          await api.call(
            "POST",
            `/admin/api/queues/${queueId}/auto-next`,
            admin,
            {
              autoNext,
            },
          )
        ).status,
      ).toBe(200);
    await set(true);
    const list = await expectOk(
      await api.call(
        "GET",
        `/admin/api/businesses/${businessId}/ble-receivers`,
        admin,
      ),
      200,
      BleReceiversResponse,
    );
    expect(list.queues[0]?.autoNext).toBe(true);
    expect(BleGateState.parse(await stub.gateState()).autoNext).toBe(true);
    await set(false);
    expect(BleGateState.parse(await stub.gateState()).autoNext).toBe(false);
  });

  it("a missing, malformed, wrong or revoked receiver token is 401", async () => {
    const { businessId, queueId } = await seedQueue();
    const r = await receiver(businessId, queueId);
    const body = { beaconId: "QPDEMO01", type: "arrived" };
    await expectError(await post(null, body), 401, "unauthorized");
    await expectError(await post("nonsense", body), 401, "unauthorized");
    await expectError(
      await post(`qpb_${"A".repeat(43)}`, body),
      401,
      "unauthorized",
    );
    // A crowd counter's token shape is not a receiver's.
    await expectError(
      await post(`qpc_${"A".repeat(43)}`, body),
      401,
      "unauthorized",
    );
    expect((await post(r.token, body)).status).toBe(200);
    await expectOk(
      await api.call(
        "POST",
        `/admin/api/businesses/${businessId}/ble-receivers/${r.receiver.id}/revoke`,
        admin,
        {},
      ),
      200,
      z.object({ receiver: BleReceiverView }),
    );
    await expectError(await post(r.token, body), 401, "unauthorized");
    await expectError(
      await api.call("GET", "/v1/ble/state", null, undefined, {
        Authorization: `Bearer ${r.token}`,
      }),
      401,
      "unauthorized",
    );
  });

  it("a bad body is 400", async () => {
    const { businessId, queueId } = await seedQueue();
    const r = await receiver(businessId, queueId);
    for (const body of [
      { beaconId: "QPDEMO0", type: "arrived" },
      { beaconId: "qpdemo01", type: "arrived" },
      { beaconId: "QPDEMO01", type: "near" },
      { beaconId: "QPDEMO01", type: "left", mac: "AA:BB" },
    ]) {
      await expectError(await post(r.token, body), 400, "invalid_input");
    }
  });

  it("happy path: the bound beacon arrives at the counter, leaves → served; state for the screen", async () => {
    const q = await seedQueue();
    const r = await receiver(q.businessId, q.queueId);
    const a = await join(q.stub);
    await join(q.stub);
    must(await q.stub.next(1));
    const id = beacon();
    await bindBeacon(env.DB, id, a.id, api.clock.t);
    const arrived = await event(r.token, id, "arrived");
    expect(arrived.outcome).toBe("arrived");
    expect(arrived.label).toBe(a.label);
    expect(arrived.state.roomName).toBe("Test Clinic · OPD");
    const st = await expectOk(
      await api.call("GET", "/v1/ble/state", null, undefined, {
        Authorization: `Bearer ${r.token}`,
      }),
      200,
      BleGateState,
    );
    expect(st.current?.tokenId).toBe(a.id);
    const left = await event(r.token, id, "left");
    expect(left.outcome).toBe("served");
    expect(left.served).toEqual([a.label]);
    // The D1 ticket row follows (outbox, rev rules).
    const row = await env.DB.prepare("SELECT state FROM tokens WHERE id = ?")
      .bind(a.id)
      .first<{ state: string }>();
    expect(row?.state).toBe("SERVED");
  });

  it("an unknown beacon changes nothing (unknown_beacon, with the room's state)", async () => {
    const q = await seedQueue();
    const r = await receiver(q.businessId, q.queueId);
    const a = await join(q.stub);
    must(await q.stub.next(1));
    const res = await event(r.token, beacon(), "arrived");
    expect(res.outcome).toBe("unknown_beacon");
    expect(res.label).toBeNull();
    expect(res.state.current?.tokenId).toBe(a.id);
    expect(res.state.current?.arrivedAt).toBeNull();
  });

  it("a beacon bound to another queue's ticket is ignored by this receiver", async () => {
    const mine = await seedQueue();
    const other = await seedQueue();
    const r = await receiver(mine.businessId, mine.queueId);
    const x = await join(other.stub);
    must(await other.stub.next(1));
    const id = beacon();
    await bindBeacon(env.DB, id, x.id, api.clock.t);
    expect(await resolveBeacon(env, mine.queueId, id, api.clock.t)).toBe(null);
    expect(await resolveBeacon(env, other.queueId, id, api.clock.t)).toEqual({
      tokenId: x.id,
      windowIndex: null,
    });
    const res = await event(r.token, id, "arrived");
    expect(res.outcome).toBe("unknown_beacon");
    expect(res.state.queueId).toBe(mine.queueId);
    // The other queue's ticket did not arrive.
    const st = BleGateState.parse(await other.stub.gateState());
    expect(st.current?.arrivedAt).toBeNull();
  });

  it("an expired binding resolves to nothing; binding again replaces the ticket", async () => {
    const q = await seedQueue();
    const a = await join(q.stub);
    const b = await join(q.stub);
    const id = beacon();
    await bindBeacon(env.DB, id, a.id, api.clock.t, 1000);
    expect(await resolveBeacon(env, q.queueId, id, api.clock.t)).toEqual({
      tokenId: a.id,
      windowIndex: null,
    });
    expect(
      await resolveBeacon(env, q.queueId, id, api.clock.t + 1000),
    ).toBeNull();
    await bindBeacon(env.DB, id, b.id, api.clock.t);
    expect(await resolveBeacon(env, q.queueId, id, api.clock.t)).toEqual({
      tokenId: b.id,
      windowIndex: null,
    });
  });
});
