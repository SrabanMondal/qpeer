# qpeer-beacon

A local Expo module (Kotlin, Android only) that makes the phone a QPeer
Bluetooth beacon for the Bluetooth gate (stage 2). A foreground service
advertises the ticket's rotating id, so a receiver at the counter knows the
ticket has arrived. The id format is in `packages/shared/src/ble.ts`
(`beaconIdFor`); the server side is in the architecture doc §12.

Expo autolinks it from `apps/mobile/modules/`. It needs a native build; an
APK without it gets `isAvailable() === false` and every call is a no-op or
rejects (see below).

## JS API

Import from `apps/mobile/modules/qpeer-beacon` (`index.ts`).

| Call | What it does |
|---|---|
| `windowsFor(secretHex, { nowMs?, count? = 6, windowSec? = 300, epochSec? = 0 })` | The ids of the current window and the next `count − 1`, with the shared `beaconIdFor`. Pure JS. |
| `start({ serviceUuid, ids, placeName, tokenId, windowSec?, epochSec? })` | Starts the foreground service, or replaces the schedule of the running one. `ids` is `{ windowIndex, idHex }[]` (at most 64, `idHex` 16 hex characters). Returns the status at once; the result of the start arrives as an event. Rejects only for malformed options or a build without the module. |
| `stop()` | Stops advertising and the service. Safe when nothing runs. |
| `isAdvertising()` | Android confirmed the advertisement is on air. |
| `status()` | `{ advertising, running, bluetoothOn, permissionGranted, lastError, windowIndex, idHex, tokenId, untilMs, stoppedBy, userStoppedTokenId }`. `userStoppedTokenId`: the ticket whose notification Stop was tapped, kept on disk (SharedPreferences) because JS, or the whole process, may be gone by then. |
| `clearUserStop()` | Forgets `userStoppedTokenId`, once JS has stored it itself. |
| `addStateListener(fn)` | The `onStateChange` event, with the same object as `status()`. Fires on start, each window switch, Bluetooth on/off, errors and stop. Returns `{ remove() }`. |
| `isBluetoothOn()` | |
| `requestEnableBluetooth()` | Shows the system "turn on Bluetooth" dialog; resolves `true` when Bluetooth is on after it. Android 12+ needs `BLUETOOTH_CONNECT` first. Apps cannot turn Bluetooth on silently since Android 13. |
| `hasAdvertisePermission()` | Android 12+: `BLUETOOTH_ADVERTISE` granted. Older: always `true`. |
| `requestAdvertisePermission()` | JS (`PermissionsAndroid`): asks for `BLUETOOTH_ADVERTISE` + `BLUETOOTH_CONNECT`, one "Nearby devices" dialog. Needs a screen. |
| `askAdvertisePermission()` | The same, answering `granted`, `denied` or `blocked` (Android will not ask again: open the app's settings). |
| `isIgnoringBatteryOptimizations()` | |
| `openBatteryOptimizationSettings()` | Opens Android's battery optimisation list, else the app's settings page. |
| `isAvailable()` | The native module is in this build. |

`lastError` values: `bluetooth_off`, `no_permission`, `advertiser_unavailable`,
`advertise_failed_<reason>` (`data_too_large`, `too_many_advertisers`,
`already_started`, `internal_error`, `feature_unsupported`, `code_<n>`),
`no_id_for_window`, `fgs_not_allowed`, `fgs_failed`, `bad_options`.
`stoppedBy`: `stop`, `notification` (the Stop action), `schedule_ended`,
`error`, `destroyed`.

## Native side

- `BeaconService`: a foreground service of type `connectedDevice`. It holds
  the `BluetoothLeAdvertiser`.
  - Ongoing notification "Checking you in at {placeName}" on its own channel
    `qpeer_beacon` ("Bluetooth check-in", low importance, silent), with a
    Stop action. Tapping it opens the app.
  - Advertise settings: `ADVERTISE_MODE_LOW_LATENCY` (about 100 ms),
    `ADVERTISE_TX_POWER_HIGH`, not connectable, no timeout.
  - Advertisement data: no device name, no TX power field, one service data
    field under the 128-bit UUID with the 8-byte id.
  - Size: service data = length 1 + type `0x21` 1 + UUID 16 + id 8 = 26
    bytes. Android adds the 3-byte flags field only to connectable
    advertisements, so it is 26 of the 31 legacy bytes (29 with flags, still
    fits). Legacy `startAdvertising`, so any phone with an LE advertiser
    works.
  - Window switching: at each window boundary (by wall clock, from
    `epochSec` and `windowSec`) it stops and restarts the advertisement with
    the next window's id. It also re-checks every minute, so a failed start
    is retried and a clock change is picked up. A partial wake lock (until
    the last window ends) keeps the switch on time with the screen off.
    Foreground-service apps keep their wake locks in Doze.
  - Stops after the last precomputed window (`schedule_ended`), on `stop()`,
    and on the notification's Stop action.
  - Bluetooth turned off: advertising stops, `lastError = "bluetooth_off"`,
    the notification says so, and the service waits. Bluetooth back on: it
    resumes by itself.
  - Swiped away from recents: it keeps running (`stopWithTask="false"`).
  - Killed by the system: `START_REDELIVER_INTENT`, so Android restarts it
    with the same schedule (the schedule is time based, so it is still right).
- `BeaconState`: process-wide state shared by the service and the module.
- `QpeerBeaconModule`: the JS functions and the `onStateChange` event. It
  also listens for Bluetooth on/off so JS hears it when nothing runs.

## Config plugin

`app.plugin.js`, wired in `apps/mobile/app.config.ts`. It adds to the app's
`AndroidManifest.xml`:

- `BLUETOOTH_ADVERTISE`, `BLUETOOTH_CONNECT` (Android 12+ runtime "Nearby
  devices");
- `BLUETOOTH`, `BLUETOOTH_ADMIN` with `maxSdkVersion="30"` (Android 11 and
  older, install time);
- `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_CONNECTED_DEVICE`, `WAKE_LOCK`,
  `POST_NOTIFICATIONS`;
- `<service android:name="expo.modules.qpeerbeacon.BeaconService"
  android:exported="false" android:foregroundServiceType="connectedDevice"
  android:stopWithTask="false">`.

No location permission: advertising does not need it (scanning would).

A change to the plugin or the Kotlin code is a native change: bump the app
`version` and make a new build (NOTES.md "App releases").

## Android version notes

- **Android 8+ (API 26):** a background app cannot start a service; it must
  call `startForegroundService()` and the service must call
  `startForeground()` within a few seconds. The service always does,
  even when it is about to stop.
- **Android 10 (API 29):** `foregroundServiceType` is declared and passed to
  `startForeground`.
- **Android 12 (API 31):** `BLUETOOTH_ADVERTISE` and `BLUETOOTH_CONNECT`
  are runtime permissions (the "Nearby devices" group, no location). Apps
  cannot start a foreground service from the background, except with an
  exemption; the start then fails with `fgs_not_allowed`. One exemption is
  a **high-priority FCM message**: the app gets a short window (about 10 s)
  to start a foreground service after it receives one.
- **Android 13 (API 33):** `POST_NOTIFICATIONS` is a runtime permission. If
  it is denied the service still runs and advertises, but the notification
  is hidden (the task manager still lists the app). Apps cannot turn
  Bluetooth on themselves; `requestEnableBluetooth` shows the system dialog.
- **Android 14 (API 34):** the type `connectedDevice` needs
  `FOREGROUND_SERVICE_CONNECTED_DEVICE` and a granted Bluetooth runtime
  permission (`BLUETOOTH_ADVERTISE`) when the service starts, else
  `startForeground` throws (`no_permission`). `start()` checks the
  permission first.
- **Android 15 (API 35):** `connectedDevice` has no time limit (the 6-hour
  limit is for `dataSync` and `mediaProcessing`).

## How the app uses it (slice 3)

Only `src/lib/ble-checkin.ts` starts and stops the beacon (and the developer
screen `beacon-test`). Its `reconcile()` compares the saved tickets with
`status()` and calls `start` or `stop`; the rules are `decideBle` in
`packages/shared/src/ble-checkin.ts`. Who calls it:

- `src/lib/ble-task.ts`: the background task for the FCM wakes `ble_start` /
  `ble_stop` (headless JS, `expo-notifications` + `expo-task-manager`),
  imported by the app's entry `index.ts`;
- `src/lib/use-ble-checkin.ts`: app start, app back on screen, every saved
  ticket view, sign-out, and the ticket screen's action.

It hands over 36 windows (3 h) at once, fewer when the ticket's validity
ends sooner.

### Starting from the background

- The secret must already be on the phone (stored when the ticket view
  arrived): the wake message carries no secret.
- Start within the FCM exemption window (about 10 s from receipt): no slow
  network calls before `start`. Check `status().lastError` afterwards;
  `fgs_not_allowed` means the window was missed or the message was not high
  priority. Then the app can only advertise once the user opens it (fall
  back to the counter QR).
- FCM may lower the priority of high-priority messages that do not lead to
  a visible notification. The service's notification counts as one.
- The permission and the Bluetooth dialog need a screen: ask on the ticket
  screen (2–3 places before the front), never from the task. Without the
  permission `start` reports `no_permission` and starts nothing.
- `ble_stop`: `stop()`, only when the running beacon is for that ticket. The
  service also stops by itself after the last window; `start` again with a
  new list extends it (the current id keeps going without a gap).
- A phone that cannot advertise (`advertiser_unavailable`,
  `advertise_failed_feature_unsupported`): the app stops the service, so its
  notification does not promise anything, and tries again only after an app
  restart.
