import { describe, expect, it } from "vitest";
import { bleBeaconFor } from "./ble";
import {
  BLE_SCHEDULE_WINDOWS,
  type BleTicket,
  bleNote,
  bleScheduleCount,
  bleScheduleEnd,
  bleStanding,
  chooseBleTicket,
  decideBle,
  parseBleWake,
  strictBatteryMenu,
} from "./ble-checkin";
import { newerTokenView, TokenView } from "./queue";

const SECRET = "00112233445566778899aabbccddeeff";
const MIN = 60_000;
const NOW = 5_901_234 * 5 * MIN + 2 * MIN; // 2 min into a window

const START = {
  kind: "ble_start",
  v: 1,
  tokenId: "t1",
  queueId: "q1",
  placeName: "OPD, Test Clinic",
} as const;
const STOP = {
  kind: "ble_stop",
  v: 1,
  tokenId: "t1",
  queueId: "q1",
  state: "SERVED",
} as const;

function ticket(
  id: string,
  view: Partial<BleTicket["view"]> = {},
  rest: Partial<Omit<BleTicket, "view">> = {},
): BleTicket {
  return {
    view: {
      id,
      state: "WAITING",
      queueStatus: "open",
      peopleAhead: 2,
      joinedAt: 1000,
      expiresAt: null,
      beacon: bleBeaconFor(SECRET),
      ...view,
    },
    savedAt: NOW - MIN,
    ...rest,
  };
}

describe("parseBleWake", () => {
  it("the real Android payload: our data as a JSON string in data.body and data.dataString", () => {
    const json = JSON.stringify(START);
    expect(
      parseBleWake({
        collapseKey: null,
        data: {
          dataString: json,
          body: json,
          experienceId: "@sraban/qpeer",
          scopeKey: "@sraban/qpeer",
          projectId: "x",
        },
        from: "1234",
        messageId: "0:1",
        messageType: null,
        notification: null,
        originalPriority: 1,
        priority: 1,
        sentTime: 1,
        to: null,
        ttl: 1,
      }),
    ).toEqual(START);
    expect(parseBleWake({ data: { body: json }, notification: null })).toEqual(
      START,
    );
  });

  it("other nestings: plain, data as an object or a string, data.data, a notification's content", () => {
    expect(parseBleWake(START)).toEqual(START);
    expect(parseBleWake({ data: STOP })).toEqual(STOP);
    expect(parseBleWake({ data: JSON.stringify(STOP) })).toEqual(STOP);
    expect(parseBleWake({ data: { data: JSON.stringify(STOP) } })).toEqual(
      STOP,
    );
    expect(
      parseBleWake({ notification: { request: { content: { data: START } } } }),
    ).toEqual(START);
  });

  it("anything else is null and never throws", () => {
    const loop: Record<string, unknown> = {};
    loop.data = loop;
    for (const x of [
      undefined,
      null,
      "",
      "{broken",
      "hello",
      7,
      [],
      {},
      loop,
      { data: { body: "{broken", dataString: null } },
      { data: { body: JSON.stringify({ kind: "called", tokenId: "t1" }) } },
      { data: { ...START, v: 2 } },
      { data: { ...START, tokenId: undefined } },
    ]) {
      expect(parseBleWake(x)).toBeNull();
    }
  });
});

describe("bleStanding", () => {
  const of = (
    v: Partial<BleTicket["view"]>,
    r: Partial<Omit<BleTicket, "view">> = {},
  ) => bleStanding(ticket("a", v, r));

  it("starts when called, in grace, or waiting with at most 3 before it", () => {
    expect(of({ state: "CALLED" })).toBe("start");
    expect(of({ state: "GRACE" })).toBe("start");
    expect(of({ peopleAhead: 3 })).toBe("start");
    expect(of({ peopleAhead: 3, queueStatus: "paused" })).toBe("start");
    expect(of({ peopleAhead: 4 })).toBe("keep");
    expect(of({ state: "MISSED", peopleAhead: 0 })).toBe("keep");
  });

  it("never without a beacon, when ended, booked, or while the queue is closed", () => {
    expect(of({ state: "CALLED", beacon: undefined })).toBe("no");
    expect(of({ state: "CALLED", beacon: null })).toBe("no");
    for (const state of [
      "SERVED",
      "LEFT",
      "EXPIRED",
      "CANCELLED",
      "BOOKED",
    ] as const) {
      expect(of({ state })).toBe("no");
    }
    expect(of({ queueStatus: "closed", peopleAhead: 0 })).toBe("no");
  });

  it("a wake newer than the saved view wins; an older one does not", () => {
    const far = { peopleAhead: 9 };
    expect(of(far, { wake: { kind: "ble_start", at: NOW } })).toBe("start");
    expect(of(far, { wake: { kind: "ble_start", at: NOW - 5 * MIN } })).toBe(
      "keep",
    );
    expect(
      of({ queueStatus: "closed" }, { wake: { kind: "ble_start", at: NOW } }),
    ).toBe("start");
    expect(
      of({ state: "CALLED" }, { wake: { kind: "ble_stop", at: NOW } }),
    ).toBe("no");
    expect(
      of(
        { state: "CALLED" },
        { wake: { kind: "ble_stop", at: NOW - 5 * MIN } },
      ),
    ).toBe("start");
    expect(
      of({ beacon: undefined }, { wake: { kind: "ble_start", at: NOW } }),
    ).toBe("no");
  });
});

describe("chooseBleTicket", () => {
  const pick = (
    ts: BleTicket[],
    running: string | null = null,
    muted: string[] = [],
  ) => chooseBleTicket(ts, running, muted)?.view.id ?? null;

  it("called first, then the fewest people before it", () => {
    const a = ticket("a", { peopleAhead: 0 });
    const b = ticket("b", { state: "GRACE" });
    const c = ticket("c", { peopleAhead: 1 });
    expect(pick([c, a, b])).toBe("b");
    expect(pick([c, a])).toBe("a");
    expect(pick([c, a, b], "a")).toBe("b"); // a call takes over
    expect(pick([])).toBeNull();
  });

  it("a tie stays with the one already sent, else the older ticket", () => {
    const a = ticket("a", { joinedAt: 2000 });
    const b = ticket("b", { joinedAt: 1000 });
    expect(pick([a, b])).toBe("b");
    expect(pick([a, b], "a")).toBe("a");
  });

  it("`keep` counts only for the running ticket; muted tickets never", () => {
    const far = ticket("far", { peopleAhead: 6 });
    expect(pick([far])).toBeNull();
    expect(pick([far], "far")).toBe("far");
    expect(pick([far, ticket("near")], "far")).toBe("near");
    expect(
      pick([ticket("m", { state: "MISSED", peopleAhead: 0 }), far], "m"),
    ).toBe("m");
    expect(
      pick([ticket("a"), ticket("b", { peopleAhead: 3 })], null, ["a"]),
    ).toBe("b");
    expect(pick([ticket("a")], null, ["a"])).toBeNull();
  });

  it("a start wake puts an old view at most 3 back", () => {
    const woken = ticket(
      "w",
      { peopleAhead: 9 },
      { wake: { kind: "ble_start", at: NOW } },
    );
    expect(pick([woken, ticket("a", { peopleAhead: 2 })])).toBe("a");
    expect(pick([woken, ticket("a", { peopleAhead: 5 })], "a")).toBe("w");
  });
});

describe("schedule length", () => {
  it("3 hours of windows, capped at the window the ticket's validity ends in", () => {
    const count = (expiresAt: number | null, state: "WAITING" | "CALLED") =>
      bleScheduleCount(ticket("a", { expiresAt, state }).view, NOW);
    expect(BLE_SCHEDULE_WINDOWS).toBe(36);
    expect(count(null, "WAITING")).toBe(36);
    expect(count(NOW + 600 * MIN, "WAITING")).toBe(36);
    expect(count(NOW + 3 * MIN, "WAITING")).toBe(1); // ends with this window
    expect(count(NOW + 3 * MIN + 1, "WAITING")).toBe(2);
    expect(count(NOW + 60 * MIN, "WAITING")).toBe(13);
    expect(count(NOW, "WAITING")).toBe(0);
    expect(count(NOW - MIN, "CALLED")).toBe(36); // called: no validity end
  });

  it("bleScheduleEnd is the end of the last window", () => {
    expect(bleScheduleEnd(ticket("a").view, NOW, 1)).toBe(NOW + 3 * MIN);
    expect(bleScheduleEnd(ticket("a").view, NOW, 36)).toBe(NOW + 178 * MIN);
  });
});

describe("decideBle", () => {
  const decide = (
    tickets: BleTicket[],
    running: { tokenId: string | null; untilMs: number | null } | null = null,
    muted: string[] = [],
  ) => {
    const d = decideBle({ tickets, running, muted, nowMs: NOW });
    return d.do === "start" ? `start ${d.ticket.view.id} ${d.windows}` : d.do;
  };
  const full = NOW + 178 * MIN;

  it("starts, leaves alone, switches, extends and stops", () => {
    const a = ticket("a");
    expect(decide([a])).toBe("start a 36");
    expect(decide([a], { tokenId: "a", untilMs: full })).toBe("nothing");
    expect(decide([a], { tokenId: "a", untilMs: full - 20 * MIN })).toBe(
      "nothing",
    );
    expect(decide([a], { tokenId: "a", untilMs: full - 30 * MIN })).toBe(
      "start a 36",
    );
    expect(
      decide([a, ticket("b", { state: "CALLED" })], {
        tokenId: "a",
        untilMs: full,
      }),
    ).toBe("start b 36");
    expect(decide([], { tokenId: "a", untilMs: full })).toBe("stop");
    expect(
      decide([ticket("a", { state: "SERVED" })], {
        tokenId: "a",
        untilMs: full,
      }),
    ).toBe("stop");
    expect(decide([a], null, ["a"])).toBe("nothing");
    expect(decide([])).toBe("nothing");
  });

  it("a stop wake for one ticket leaves the other one's beacon, or hands over to it", () => {
    const stopped = { wake: { kind: "ble_stop", at: NOW } } as const;
    const a = ticket("a", { state: "CALLED" }, stopped);
    const b = ticket("b", { peopleAhead: 3 });
    expect(decide([a, b], { tokenId: "b", untilMs: full })).toBe("nothing");
    expect(decide([a, b], { tokenId: "a", untilMs: full })).toBe("start b 36");
    expect(decide([a], { tokenId: "a", untilMs: full })).toBe("stop");
  });

  it("a ticket whose validity is over is not sent", () => {
    const a = ticket("a", { expiresAt: NOW - 1 });
    expect(decide([a])).toBe("nothing");
    expect(decide([a], { tokenId: "a", untilMs: full })).toBe("stop");
  });
});

describe("bleNote", () => {
  const good = {
    running: true,
    advertising: true,
    bluetoothOn: true,
    permissionGranted: true,
    lastError: null as string | null,
    tokenId: "a" as string | null,
  };
  const off = { ...good, running: false, advertising: false, tokenId: null };
  const note = (
    over: Partial<Omit<Parameters<typeof bleNote>[0], "status">> & {
      status?: Partial<typeof good>;
    } = {},
    base: typeof good = off,
  ) =>
    bleNote({
      ticket: ticket("a"),
      muted: false,
      blocked: false,
      unsupported: false,
      batteryLimited: false,
      ...over,
      status: { ...base, ...over.status },
    });

  it("says what is missing, one thing at a time: permission, then Bluetooth", () => {
    const none = { permissionGranted: false, bluetoothOn: false };
    expect(note({ status: none })).toBe("ask");
    expect(note({ status: none, blocked: true })).toBe("blocked");
    expect(note({ status: { bluetoothOn: false } })).toBe("bluetooth_off");
    expect(note({ muted: true, status: none })).toBe("stopped");
    expect(note({ unsupported: true })).toBe("failed");
  });

  it("on, starting, busy with the other ticket, failed", () => {
    expect(note({}, good)).toBe("on");
    expect(note()).toBeNull(); // just starting
    expect(note({ status: { advertising: false } }, good)).toBeNull();
    expect(note({ status: { tokenId: "b" } }, good)).toBe("other");
    expect(
      note(
        {
          status: {
            advertising: false,
            lastError: "advertise_failed_internal_error",
          },
        },
        good,
      ),
    ).toBe("failed");
    expect(note({ status: { lastError: "fgs_failed" } })).toBe("failed");
  });

  it("silent when it does not matter yet or any more", () => {
    const none = { permissionGranted: false };
    expect(note({ ticket: null, status: none })).toBeNull();
    for (const v of [
      { peopleAhead: 4 },
      { queueStatus: "closed" },
      { beacon: null },
      { state: "MISSED" },
      { state: "SERVED" },
    ] as Partial<BleTicket["view"]>[]) {
      expect(note({ ticket: ticket("a", v), status: none })).toBeNull();
    }
    // Skipped back while it is on: still true, so still said.
    expect(note({ ticket: ticket("a", { peopleAhead: 5 }) }, good)).toBe("on");
  });

  it("a strict phone that may freeze the app: `background` instead of on or starting", () => {
    const limited = { batteryLimited: true };
    expect(note(limited, good)).toBe("background");
    expect(note(limited)).toBe("background"); // about to start
    expect(note({ ...limited, ticket: ticket("a", { state: "CALLED" }) })).toBe(
      "background",
    );
    expect(
      note({ ...limited, ticket: ticket("a", { peopleAhead: 5 }) }, good),
    ).toBe("background");
    // Once exempt, the normal line.
    expect(note({ batteryLimited: false }, good)).toBe("on");
  });

  it("`background` waits for permission and Bluetooth, and never speaks out of turn", () => {
    const limited = { batteryLimited: true };
    expect(note({ ...limited, status: { permissionGranted: false } })).toBe(
      "ask",
    );
    expect(
      note({ ...limited, status: { permissionGranted: false }, blocked: true }),
    ).toBe("blocked");
    expect(note({ ...limited, status: { bluetoothOn: false } })).toBe(
      "bluetooth_off",
    );
    expect(note({ ...limited, muted: true })).toBe("stopped");
    expect(note({ ...limited, unsupported: true })).toBe("failed");
    expect(note({ ...limited, status: { tokenId: "b" } }, good)).toBe("other");
    expect(note({ ...limited, status: { lastError: "fgs_failed" } })).toBe(
      "failed",
    );
    // Not near yet, ended, missed, no beacon: nothing to say.
    for (const v of [
      { peopleAhead: 4 },
      { state: "SERVED" },
      { state: "MISSED" },
      { beacon: null },
    ] as Partial<BleTicket["view"]>[]) {
      expect(note({ ...limited, ticket: ticket("a", v) })).toBeNull();
    }
  });
});

describe("strictBatteryMenu", () => {
  it("strict brands by manufacturer or brand, any case; Oppo's family shares the menu", () => {
    expect(strictBatteryMenu({ manufacturer: "OPPO", brand: "OPPO" })).toBe(
      "coloros",
    );
    expect(strictBatteryMenu({ manufacturer: "realme" })).toBe("coloros");
    expect(strictBatteryMenu({ manufacturer: "OnePlus" })).toBe("coloros");
    expect(strictBatteryMenu({ manufacturer: "Xiaomi", brand: "Redmi" })).toBe(
      "other",
    );
    expect(strictBatteryMenu({ manufacturer: "vivo", brand: "iQOO" })).toBe(
      "other",
    );
    expect(strictBatteryMenu({ manufacturer: "HUAWEI" })).toBe("other");
    expect(strictBatteryMenu({ manufacturer: "unknown", brand: "POCO" })).toBe(
      "other",
    );
    expect(strictBatteryMenu({ manufacturer: "HONOR" })).toBe("other");
  });

  it("others, Samsung included, and missing values are not strict", () => {
    expect(
      strictBatteryMenu({ manufacturer: "samsung", brand: "samsung" }),
    ).toBeNull();
    expect(
      strictBatteryMenu({ manufacturer: "Google", brand: "google" }),
    ).toBeNull();
    expect(strictBatteryMenu({})).toBeNull();
    expect(strictBatteryMenu({ manufacturer: null, brand: "" })).toBeNull();
    expect(strictBatteryMenu({ manufacturer: "toString" })).toBeNull();
  });
});

describe("newerTokenView keeps the beacon", () => {
  const view = (over: Partial<TokenView> = {}): TokenView =>
    TokenView.parse({
      id: "t1",
      queueId: "q1",
      businessId: "b1",
      businessName: "Test Clinic",
      queueName: "OPD",
      number: 1,
      series: "R",
      label: "1",
      method: "walkin",
      state: "WAITING",
      queueStatus: "open",
      peopleAhead: 2,
      nowServing: null,
      etaLowMs: null,
      etaHighMs: null,
      beBackByMs: null,
      leaveHomeByMs: null,
      counter: null,
      joinedAt: 1,
      calledAt: null,
      graceUntil: null,
      endedAt: null,
      endReason: null,
      paid: false,
      rev: 1,
      ...over,
    });
  const beacon = bleBeaconFor(SECRET);
  const known = view({ beacon });

  it("a view that omits it keeps it while the ticket is active", () => {
    expect(newerTokenView(known, view({ rev: 2 })).beacon).toEqual(beacon);
    expect(
      newerTokenView(known, view({ rev: 2, state: "CALLED" })).beacon,
    ).toEqual(beacon);
    expect(
      newerTokenView(known, view({ rev: 2, state: "SERVED" })).beacon,
    ).toBeUndefined();
  });

  it("null or `beaconOff` drops it, also at the same rev; a new one replaces it", () => {
    expect(newerTokenView(known, view({ beacon: null })).beacon).toBeNull();
    const off = newerTokenView(known, view({ beaconOff: true }));
    expect(off.beacon).toBeUndefined();
    // …and the next view that says nothing does not bring it back.
    expect(newerTokenView(off, view({ rev: 2 })).beacon).toBeUndefined();
    const other = bleBeaconFor("ff".repeat(16));
    expect(newerTokenView(off, view({ beacon: other })).beacon).toEqual(other);
  });

  it("another ticket's beacon never moves over", () => {
    expect(newerTokenView(known, view({ id: "t2" })).beacon).toBeUndefined();
  });
});
