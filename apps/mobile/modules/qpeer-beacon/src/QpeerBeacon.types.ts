/** One precomputed window: its index and the 8-byte beacon id as hex. */
export type BeaconWindow = {
  /** floor((unix seconds − epochSec) ÷ windowSec), as in shared `bleWindowIndex`. */
  windowIndex: number;
  /** 16 hex characters (8 bytes), e.g. shared `bytesToHex(beaconIdFor(…))`. */
  idHex: string;
};

export type StartOptions = {
  /** The 128-bit service UUID (shared `QPEER_BLE_SERVICE_UUID`). */
  serviceUuid: string;
  /** The current window and the next few (at most 64). */
  ids: BeaconWindow[];
  /** Shown in the notification: "Checking you in at {placeName}". */
  placeName: string;
  /** Echoed back in the status, so JS knows which ticket is advertising. */
  tokenId: string;
  /** Window length in seconds. Default 300 (shared `BLE_WINDOW_SEC`). */
  windowSec?: number;
  /** Window 0 starts at this unix time, seconds. Default 0. */
  epochSec?: number;
};

/**
 * Why the beacon is not advertising:
 * - `bluetooth_off`: Bluetooth is off (the service waits and resumes);
 * - `no_permission`: BLUETOOTH_ADVERTISE is not granted (Android 12+);
 * - `advertiser_unavailable`: the phone cannot advertise (no LE advertiser);
 * - `advertise_failed_<reason>`: Android refused the advertisement
 *   (`data_too_large`, `too_many_advertisers`, `already_started`,
 *   `internal_error`, `feature_unsupported`, `code_<n>`);
 * - `no_id_for_window`: the list has a gap at the current window;
 * - `fgs_not_allowed`: Android did not let the app start a foreground
 *   service now (started from the background without an exemption);
 * - `fgs_failed`: starting the foreground service failed otherwise;
 * - `bad_options`: the service got a malformed schedule.
 */
export type BeaconError =
  | "bluetooth_off"
  | "no_permission"
  | "advertiser_unavailable"
  | `advertise_failed_${string}`
  | "no_id_for_window"
  | "fgs_not_allowed"
  | "fgs_failed"
  | "bad_options";

/** Why the service last stopped. */
export type BeaconStopReason =
  | "stop"
  | "notification"
  | "schedule_ended"
  | "error"
  | "destroyed";

export type BeaconStatus = {
  /** Android confirmed the advertisement is on air. */
  advertising: boolean;
  /** The foreground service runs (it may be waiting for Bluetooth). */
  running: boolean;
  bluetoothOn: boolean;
  permissionGranted: boolean;
  lastError: BeaconError | null;
  /** The window the service is in now (null when stopped). */
  windowIndex: number | null;
  /** The id on air now (null when not advertising). Public by design. */
  idHex: string | null;
  tokenId: string | null;
  /** When the last precomputed window ends (epoch ms). */
  untilMs: number | null;
  stoppedBy: BeaconStopReason | null;
  /**
   * The ticket the person stopped with the notification's Stop action. Kept
   * on disk (JS may not run then) until `clearUserStop()`.
   */
  userStoppedTokenId: string | null;
};

/** Answer of `askAdvertisePermission`; `blocked` = Android asks no more. */
export type AdvertisePermission = "granted" | "denied" | "blocked";

export type QpeerBeaconEvents = {
  onStateChange: (status: BeaconStatus) => void;
};
