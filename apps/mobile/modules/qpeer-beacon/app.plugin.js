// Config plugin for the qpeer-beacon module (Android only). Adds the
// Bluetooth advertise permissions, the foreground service and the alarm
// receiver to the app's AndroidManifest.xml. Wired in
// apps/mobile/app.config.ts. Native config: a change here needs a new build
// (and a version bump for over-the-air updates, see NOTES.md "App
// releases").
const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

const SERVICE = "expo.modules.qpeerbeacon.BeaconService";
const ALARM_RECEIVER = "expo.modules.qpeerbeacon.BeaconAlarmReceiver";

/** [name, maxSdkVersion or null] */
const PERMISSIONS = [
  // Android 12+ (API 31): the "Nearby devices" runtime permission group.
  ["android.permission.BLUETOOTH_ADVERTISE", null],
  // Android 12+: needed for the system "turn on Bluetooth" dialog.
  ["android.permission.BLUETOOTH_CONNECT", null],
  // Android 11 and older: install-time Bluetooth permissions.
  ["android.permission.BLUETOOTH", "30"],
  ["android.permission.BLUETOOTH_ADMIN", "30"],
  ["android.permission.FOREGROUND_SERVICE", null],
  // Android 14+ (API 34): the foreground service type connectedDevice.
  ["android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE", null],
  // Window switching on time with the screen off.
  ["android.permission.WAKE_LOCK", null],
  // Android 12+ (API 31): exact window-switch alarms. Granted by default on
  // Android 12 and 13; on 14+ only when the user allows "Alarms & reminders"
  // (else the service uses inexact alarms). Not USE_EXACT_ALARM: Google Play
  // keeps that one for alarm clock and calendar apps.
  ["android.permission.SCHEDULE_EXACT_ALARM", null],
  // Android 13+: the ongoing notification (expo-notifications adds it too).
  ["android.permission.POST_NOTIFICATIONS", null],
];

function addPermissions(manifest) {
  manifest.manifest.$["xmlns:tools"] ??= "http://schemas.android.com/tools";
  const list = manifest.manifest["uses-permission"] ?? [];
  for (const [name, maxSdk] of PERMISSIONS) {
    const entry = { $: { "android:name": name } };
    if (maxSdk) {
      entry.$["android:maxSdkVersion"] = maxSdk;
      entry.$["tools:replace"] = "android:maxSdkVersion";
    }
    const i = list.findIndex((p) => p.$?.["android:name"] === name);
    if (i === -1) list.push(entry);
    else if (maxSdk) list[i] = entry;
  }
  manifest.manifest["uses-permission"] = list;
}

function addService(manifest) {
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const services = (app.service ?? []).filter(
    (s) => s.$?.["android:name"] !== SERVICE,
  );
  services.push({
    $: {
      "android:name": SERVICE,
      "android:exported": "false",
      "android:foregroundServiceType": "connectedDevice",
      // Keep advertising when the app is swiped away from recents.
      "android:stopWithTask": "false",
    },
  });
  app.service = services;
}

// The window-switch alarm (BeaconService.scheduleAlarm) is delivered here.
// Not exported: only our own PendingIntent (sent by AlarmManager as this
// app) reaches it.
function addAlarmReceiver(manifest) {
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const receivers = (app.receiver ?? []).filter(
    (r) => r.$?.["android:name"] !== ALARM_RECEIVER,
  );
  receivers.push({
    $: {
      "android:name": ALARM_RECEIVER,
      "android:exported": "false",
    },
  });
  app.receiver = receivers;
}

function withQpeerBeacon(config) {
  return withAndroidManifest(config, (cfg) => {
    addPermissions(cfg.modResults);
    addService(cfg.modResults);
    addAlarmReceiver(cfg.modResults);
    return cfg;
  });
}

module.exports = withQpeerBeacon;
