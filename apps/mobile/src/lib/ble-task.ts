import { parseBleWake } from "@qpeer/shared";
import { requireOptionalNativeModule } from "expo";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { handleWake } from "@/lib/ble-checkin";

/**
 * The background task for Bluetooth wake messages (`ble_start` /
 * `ble_stop`). Imported by the app's entry (`index.ts`), so it is defined at
 * module scope in a headless start too, when no screen is ever mounted. It
 * gets every push, also with the app open; anything but a wake is ignored.
 * It never throws and never shows a notification.
 */
export const BLE_WAKE_TASK = "qpeer-ble-wake";

// expo-task-manager throws on import where its native side is missing (an
// APK from before 1.0.1), and this file runs before the first screen.
if (
  Platform.OS === "android" &&
  requireOptionalNativeModule("ExpoTaskManager")
) {
  const TaskManager =
    require("expo-task-manager") as typeof import("expo-task-manager");
  TaskManager.defineTask(BLE_WAKE_TASK, async ({ data }) => {
    try {
      const wake = parseBleWake(data);
      if (wake) await handleWake(wake);
    } catch {
      // The ticket works without it (counter code, staff).
    }
  });
  Notifications.registerTaskAsync(BLE_WAKE_TASK).catch(() => undefined);
}
