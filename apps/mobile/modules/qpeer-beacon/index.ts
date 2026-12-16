import {
  BLE_EPOCH_SEC,
  BLE_WINDOW_SEC,
  beaconIdFor,
  bleWindowIndex,
  bytesToHex,
  hexToBytes,
} from "@qpeer/shared";
import { PermissionsAndroid, Platform } from "react-native";

import type {
  AdvertisePermission,
  BeaconStatus,
  BeaconWindow,
  StartOptions,
} from "./src/QpeerBeacon.types";
import Native from "./src/QpeerBeaconModule";

export type {
  AdvertisePermission,
  BeaconError,
  BeaconStatus,
  BeaconStopReason,
  BeaconWindow,
  StartOptions,
} from "./src/QpeerBeacon.types";

export type BeaconSubscription = { remove(): void };

/** Windows `windowsFor` precomputes by default: 6 × 300 s = 30 minutes. */
export const DEFAULT_WINDOW_COUNT = 6;

const STOPPED: BeaconStatus = {
  advertising: false,
  running: false,
  bluetoothOn: false,
  permissionGranted: false,
  lastError: null,
  windowIndex: null,
  idHex: null,
  tokenId: null,
  untilMs: null,
  stoppedBy: null,
  userStoppedTokenId: null,
};

/** True when this build has the native beacon (Android APKs from 1.0.1). */
export function isAvailable(): boolean {
  return Native != null;
}

function native() {
  if (!Native) throw new Error("The Bluetooth beacon is not in this build");
  return Native;
}

/**
 * The ids of the current window and the next `count − 1`, from the ticket's
 * secret (`TokenView.beacon.secret`), with the shared `beaconIdFor`.
 */
export function windowsFor(
  secretHex: string,
  {
    nowMs = Date.now(),
    count = DEFAULT_WINDOW_COUNT,
    windowSec = BLE_WINDOW_SEC,
    epochSec = BLE_EPOCH_SEC,
  }: {
    nowMs?: number;
    count?: number;
    windowSec?: number;
    epochSec?: number;
  } = {},
): BeaconWindow[] {
  const secret = hexToBytes(secretHex);
  const first = bleWindowIndex(nowMs, windowSec, epochSec);
  const out: BeaconWindow[] = [];
  for (let i = 0; i < count; i++) {
    const windowIndex = first + i;
    out.push({
      windowIndex,
      idHex: bytesToHex(beaconIdFor(secret, windowIndex)),
    });
  }
  return out;
}

/**
 * Starts the foreground service, or replaces its schedule when it runs (the
 * id on air does not blink when the current window's id is unchanged).
 * Returns at once; follow `addStateListener` or `status()` for the result.
 * Rejects only for malformed options or a build without the module.
 */
export async function start(options: StartOptions): Promise<BeaconStatus> {
  return native().start({
    windowSec: BLE_WINDOW_SEC,
    epochSec: BLE_EPOCH_SEC,
    ...options,
  });
}

/** Stops advertising and the service. Safe when nothing runs. */
export async function stop(): Promise<void> {
  if (Native) await Native.stop();
}

/** Forgets `status().userStoppedTokenId`, once JS has stored it itself. */
export function clearUserStop(): void {
  Native?.clearUserStop();
}

export function isAdvertising(): boolean {
  return Native?.isAdvertising() ?? false;
}

export function status(): BeaconStatus {
  return Native?.status() ?? STOPPED;
}

/** Every state change: start, window switch, Bluetooth on/off, errors, stop. */
export function addStateListener(
  listener: (status: BeaconStatus) => void,
): BeaconSubscription {
  if (!Native) return { remove() {} };
  return Native.addListener("onStateChange", listener);
}

export function isBluetoothOn(): boolean {
  return Native?.isBluetoothOn() ?? false;
}

/**
 * Shows the system "turn on Bluetooth" dialog; true when Bluetooth is on
 * after it. Android 12+ needs BLUETOOTH_CONNECT first
 * (`requestAdvertisePermission` asks for both).
 */
export async function requestEnableBluetooth(): Promise<boolean> {
  return native().requestEnableBluetooth();
}

export function hasAdvertisePermission(): boolean {
  return Native?.hasAdvertisePermission() ?? false;
}

/**
 * Asks for "Nearby devices" (BLUETOOTH_ADVERTISE + BLUETOOTH_CONNECT, one
 * system dialog) on Android 12+. Older Android grants Bluetooth at install.
 * Needs an activity: call it from a screen, never from a background task.
 */
export async function requestAdvertisePermission(): Promise<boolean> {
  return (await askAdvertisePermission()) === "granted";
}

/**
 * The same, and whether Android will ask again: `blocked` = refused for
 * good, only the app's settings page can change it.
 */
export async function askAdvertisePermission(): Promise<AdvertisePermission> {
  if (Platform.OS !== "android") return "denied";
  if (Platform.Version < 31) return "granted";
  const result = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE,
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
  ]);
  const answer = result[PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE];
  if (answer === PermissionsAndroid.RESULTS.GRANTED) return "granted";
  return answer === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN
    ? "blocked"
    : "denied";
}

export function isIgnoringBatteryOptimizations(): boolean {
  return Native?.isIgnoringBatteryOptimizations() ?? false;
}

/** Opens Android's battery optimisation list (else the app's settings). */
export async function openBatteryOptimizationSettings(): Promise<void> {
  await native().openBatteryOptimizationSettings();
}
