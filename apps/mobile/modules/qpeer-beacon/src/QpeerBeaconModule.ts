import { type NativeModule, requireOptionalNativeModule } from "expo";

import type {
  BeaconStatus,
  QpeerBeaconEvents,
  StartOptions,
} from "./QpeerBeacon.types";

declare class QpeerBeaconNative extends NativeModule<QpeerBeaconEvents> {
  start(options: Required<StartOptions>): Promise<BeaconStatus>;
  stop(): Promise<void>;
  clearUserStop(): void;
  isAdvertising(): boolean;
  status(): BeaconStatus;
  isBluetoothOn(): boolean;
  requestEnableBluetooth(): Promise<boolean>;
  hasAdvertisePermission(): boolean;
  isIgnoringBatteryOptimizations(): boolean;
  openBatteryOptimizationSettings(): Promise<void>;
}

/**
 * Null where the native side is missing: iOS, web, Expo Go, and any APK
 * built before this module (an over-the-air update can reach those).
 */
export default requireOptionalNativeModule<QpeerBeaconNative>("QpeerBeacon");
