import {
  BLE_EPOCH_SEC,
  BLE_START_PEOPLE_AHEAD,
  BLE_WINDOW_SEC,
  BleWakeData,
  bleWindowIndex,
} from "./ble";
import type { TokenView } from "./queue";

/*
 * Bluetooth check-in on the phone (Bluetooth gate stage 2, slice 3;
 * architecture doc §12). The pure decisions of the app: which ticket the
 * beacon sends, when it starts and stops, and what the ticket screen says.
 * The app's `src/lib/ble-checkin.ts` carries them out. Here, not in the app,
 * because the app has no test runner.
 */

// ---------- the wake message ----------

/**
 * The wake message in a background task payload, or null for anything else.
 *
 * expo-notifications 57 on Android (`RemoteMessageSerializer.toBundle`)
 * hands the task the raw FCM message: `{ notification: null, data: {
 * dataString, body, experienceId, … }, … }`. Expo's push service puts our
 * `data` as a JSON string in the FCM key `body`, and expo-notifications
 * copies it to `data.dataString`. The other places are looked at too, in
 * case a version nests it differently: `data` itself, a JSON string for
 * `data`, `data.data`, and a notification's `request.content`.
 */
export function parseBleWake(payload: unknown): BleWakeData | null {
  const seen = new Set<unknown>();
  const visit = (value: unknown, depth: number): BleWakeData | null => {
    if (depth > 6 || value === null || value === undefined) return null;
    if (typeof value === "string") {
      if (!value.trimStart().startsWith("{")) return null;
      try {
        return visit(JSON.parse(value), depth + 1);
      } catch {
        return null;
      }
    }
    if (typeof value !== "object" || seen.has(value)) return null;
    seen.add(value);
    const direct = BleWakeData.safeParse(value);
    if (direct.success) return direct.data;
    const o = value as Record<string, unknown>;
    for (const key of [
      "data",
      "dataString",
      "body",
      "notification",
      "request",
      "content",
    ]) {
      const hit = visit(o[key], depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  return visit(payload, 0);
}

// ---------- which ticket ----------

/** The last wake message of a ticket, and when the phone got it. */
export interface BleWakeNote {
  kind: BleWakeData["kind"];
  /** Phone time (epoch ms). */
  at: number;
}

/** A ticket saved on the phone, as the choice sees it. */
export interface BleTicket {
  view: Pick<
    TokenView,
    | "id"
    | "state"
    | "queueStatus"
    | "peopleAhead"
    | "joinedAt"
    | "expiresAt"
    | "beacon"
  >;
  /** Phone time when the view arrived (epoch ms). */
  savedAt: number;
  wake?: BleWakeNote;
}

/**
 * How a ticket stands for the beacon: `start` = it should be sent; `keep` =
 * go on if it is already sent (skipped back to 5th, or missed: not over
 * yet); `no` = never.
 *
 * A wake newer than the saved view wins over it: the app was closed, so the
 * view is old. `peopleAhead` is the low end of the range, which is the
 * ticket's place in the server's predicted call order: the same meaning as
 * the server's start wake. A closed queue has no check-in, also for a ticket
 * carried over to the next day.
 */
export function bleStanding(t: BleTicket): "start" | "keep" | "no" {
  const v = t.view;
  if (!v.beacon) return "no";
  const wake = t.wake && t.wake.at > t.savedAt ? t.wake.kind : null;
  if (wake === "ble_stop") return "no";
  const called = v.state === "CALLED" || v.state === "GRACE";
  if (!called && v.state !== "WAITING" && v.state !== "MISSED") return "no";
  if (wake === "ble_start") return "start";
  if (v.queueStatus === "closed") return "no";
  if (called) return "start";
  return v.state === "WAITING" && v.peopleAhead <= BLE_START_PEOPLE_AHEAD
    ? "start"
    : "keep";
}

/**
 * The one ticket the beacon sends (the service sends one id): called first,
 * then the fewest people before it, then the one already sent (no needless
 * switch), then the oldest. `muted`: tickets the person stopped from the
 * notification. Null = send nothing.
 */
export function chooseBleTicket<T extends BleTicket>(
  tickets: readonly T[],
  runningId: string | null,
  muted: readonly string[] = [],
): T | null {
  const rank = (t: T): number => {
    if (t.view.state === "CALLED" || t.view.state === "GRACE") return -1;
    // Off the line until "I'm here": behind every waiting ticket.
    if (t.view.state === "MISSED") return Number.MAX_SAFE_INTEGER;
    // A start wake newer than the view: it is at most this far back now.
    return t.wake?.kind === "ble_start" && t.wake.at > t.savedAt
      ? Math.min(t.view.peopleAhead, BLE_START_PEOPLE_AHEAD)
      : t.view.peopleAhead;
  };
  const able = tickets.filter((t) => {
    if (muted.includes(t.view.id)) return false;
    const s = bleStanding(t);
    return s === "start" || (s === "keep" && t.view.id === runningId);
  });
  able.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      Number(b.view.id === runningId) - Number(a.view.id === runningId) ||
      a.view.joinedAt - b.view.joinedAt,
  );
  return able[0] ?? null;
}

// ---------- the schedule ----------

/**
 * Windows handed to the service at once: 36 × 5 min = 3 hours (the
 * orchestrator's estimate). The app may be dead, so nobody extends it.
 */
export const BLE_SCHEDULE_WINDOWS = 36;
/** A running schedule is replaced when the new one lasts this much longer. */
export const BLE_EXTEND_MIN_MS = 30 * 60_000;

/**
 * How many windows to precompute for a ticket from `nowMs`: up to
 * `BLE_SCHEDULE_WINDOWS`, ending with the window its validity ends in. A
 * called ticket has no such cap: the server's validity end applies to
 * waiting tickets only. 0 = its time is over.
 */
export function bleScheduleCount(v: BleTicket["view"], nowMs: number): number {
  const until = v.expiresAt ?? null;
  if (until === null || v.state === "CALLED" || v.state === "GRACE") {
    return BLE_SCHEDULE_WINDOWS;
  }
  if (until <= nowMs) return 0;
  const { windowSec, epochSec } = windowOf(v);
  const first = bleWindowIndex(nowMs, windowSec, epochSec);
  const last = bleWindowIndex(until - 1, windowSec, epochSec);
  return Math.min(BLE_SCHEDULE_WINDOWS, last - first + 1);
}

/** When a schedule of `count` windows from `nowMs` ends (epoch ms). */
export function bleScheduleEnd(
  v: BleTicket["view"],
  nowMs: number,
  count: number,
): number {
  const { windowSec, epochSec } = windowOf(v);
  const first = bleWindowIndex(nowMs, windowSec, epochSec);
  return (epochSec + (first + count) * windowSec) * 1000;
}

function windowOf(v: BleTicket["view"]) {
  return {
    windowSec: v.beacon?.windowSec ?? BLE_WINDOW_SEC,
    epochSec: v.beacon?.epochSec ?? BLE_EPOCH_SEC,
  };
}

// ---------- what to do now ----------

export type BleAction<T extends BleTicket> =
  | { do: "nothing" }
  | { do: "stop" }
  /** Also replaces a running schedule (another ticket, or a longer one). */
  | { do: "start"; ticket: T; windows: number };

/** The next step, from the saved tickets and what the service does now. */
export function decideBle<T extends BleTicket>(input: {
  tickets: readonly T[];
  muted: readonly string[];
  /** The running service (null = it does not run). */
  running: { tokenId: string | null; untilMs: number | null } | null;
  nowMs: number;
}): BleAction<T> {
  const { running, nowMs } = input;
  const alive = input.tickets.filter((t) => bleScheduleCount(t.view, nowMs));
  const pick = chooseBleTicket(alive, running?.tokenId ?? null, input.muted);
  if (!pick) return running ? { do: "stop" } : { do: "nothing" };
  const windows = bleScheduleCount(pick.view, nowMs);
  if (running && running.tokenId === pick.view.id) {
    const end = bleScheduleEnd(pick.view, nowMs, windows);
    if (end - (running.untilMs ?? 0) < BLE_EXTEND_MIN_MS) {
      return { do: "nothing" };
    }
  }
  return { do: "start", ticket: pick, windows };
}

// ---------- strict phones ----------

/**
 * Brands whose battery manager freezes a background app with the screen off,
 * unless the person allows it in the app's battery settings. Only Oppo is
 * measured (CPH2757, Android 16, ColorOS, 2026-12-18): with the default
 * "Smart mode" the beacon id stopped changing and the phone went silent for
 * 21 s; with "Allow background activity" it passed. The rest is common
 * knowledge about these brands, not tested. Samsung passed with defaults, so
 * it is not here. `coloros`: the same battery menu as the tested
 * Oppo (Oppo, Realme and OnePlus share ColorOS); `other`: its menu names
 * were not checked.
 */
export const STRICT_BATTERY_BRANDS: ReadonlyMap<string, "coloros" | "other"> =
  new Map([
    ["oppo", "coloros"],
    ["realme", "coloros"],
    ["oneplus", "coloros"],
    ["vivo", "other"],
    ["iqoo", "other"],
    ["xiaomi", "other"],
    ["redmi", "other"],
    ["poco", "other"],
    ["huawei", "other"],
    ["honor", "other"],
  ]);

/**
 * Whether this phone is a strict brand, from Android's `Build.MANUFACTURER`
 * and `Build.BRAND` (case-insensitive), and which battery menu it has. Null =
 * not a strict brand.
 */
export function strictBatteryMenu(phone: {
  manufacturer?: string | null;
  brand?: string | null;
}): "coloros" | "other" | null {
  for (const name of [phone.manufacturer, phone.brand]) {
    const menu = STRICT_BATTERY_BRANDS.get(name?.trim().toLowerCase() ?? "");
    if (menu) return menu;
  }
  return null;
}

// ---------- the ticket screen ----------

/**
 * What the ticket screen says about the check-in:
 * - `ask` / `blocked`: the permission is missing / refused for good;
 * - `bluetooth_off`, `stopped` (from the notification): one tap fixes it;
 * - `background`: a strict phone (above) may freeze the app with the screen
 *   off; it says so instead of `on` until the app may run in the background;
 * - `on`; `other`: the beacon is busy with this person's other ticket;
 * - `failed`: this phone cannot do it now (the counter code still works);
 * - null: nothing to say (no beacon, not near yet, or just starting).
 */
export type BleNote =
  | "ask"
  | "blocked"
  | "bluetooth_off"
  | "stopped"
  | "background"
  | "on"
  | "other"
  | "failed"
  | null;

export function bleNote(input: {
  ticket: BleTicket | null;
  muted: boolean;
  /** The permission was refused for good (Android shows no dialog any more). */
  blocked: boolean;
  /** This phone cannot advertise at all. */
  unsupported: boolean;
  /**
   * A strict brand (`strictBatteryMenu`) and the app is not exempt from
   * battery optimisation: the phone may freeze it with the screen off.
   */
  batteryLimited: boolean;
  status: {
    running: boolean;
    advertising: boolean;
    bluetoothOn: boolean;
    permissionGranted: boolean;
    lastError: string | null;
    tokenId: string | null;
  };
}): BleNote {
  const { ticket, status } = input;
  if (!ticket) return null;
  const mine = status.running && status.tokenId === ticket.view.id;
  const standing = bleStanding(ticket);
  if (standing === "no" || ticket.view.state === "MISSED") return null;
  if (standing === "keep" && !mine) return null;
  if (input.unsupported) return "failed";
  if (input.muted) return "stopped";
  if (!status.permissionGranted) return input.blocked ? "blocked" : "ask";
  if (!status.bluetoothOn) return "bluetooth_off";
  if (status.running && !mine) return "other";
  const ready = input.batteryLimited ? "background" : null;
  if (mine && status.advertising) return ready ?? "on";
  // "bluetooth_off" here is the moment before the service resumes.
  return status.lastError !== null && status.lastError !== "bluetooth_off"
    ? "failed"
    : ready;
}
