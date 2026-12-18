import { type BleNote, bleNote, strictBatteryMenu } from "@qpeer/shared";
import { useEffect, useState } from "react";
import { AppState, Linking, Platform } from "react-native";

import { onBeforeSignOut, useAuth } from "@/lib/auth";
import {
  isUnsupported,
  reconcile,
  refreshTickets,
  resume,
  stopForSignOut,
  turnOn,
} from "@/lib/ble-checkin";
import { subscribeStored, useSavedTicket, useStored } from "@/lib/storage";
import * as Beacon from "../../modules/qpeer-beacon";

/** The React side of the Bluetooth check-in (`lib/ble-checkin.ts`). */

onBeforeSignOut(stopForSignOut);

/**
 * Mounted once in the root layout. Corrects the beacon when the app starts,
 * when it comes back on screen, and whenever a ticket view is saved (the
 * ticket screen, Home, a join, a claim: they all save what they get).
 */
export function useBleCheckinSetup() {
  const uid = useAuth().user?.uid ?? null;

  useEffect(() => {
    if (!uid) return;
    resume();
    void reconcile();
    void refreshTickets(true);
  }, [uid]);

  useEffect(() => {
    const unsubscribe = subscribeStored("tickets", () => void reconcile());
    const app = AppState.addEventListener("change", (s) => {
      if (s !== "active") return;
      resume(); // in case a sign-out failed half-way
      void reconcile();
      void refreshTickets();
    });
    return () => {
      unsubscribe();
      app.remove();
    };
  }, []);
}

/**
 * A strict brand's battery menu (`strictBatteryMenu`), or null. Read once:
 * the phone does not change. `Manufacturer` and `Brand` are Android's
 * `Build.MANUFACTURER` / `Build.BRAND`, in React Native itself.
 */
export const batteryMenu: "coloros" | "other" | null =
  Platform.OS === "android"
    ? strictBatteryMenu({
        manufacturer: (Platform.constants as { Manufacturer?: string })
          .Manufacturer,
        brand: (Platform.constants as { Brand?: string }).Brand,
      })
    : null;

const readBeacon = () => ({
  status: Beacon.status(),
  unsupported: isUnsupported(),
  // Only asked on a strict phone. True once the person allows background
  // activity (measured on Oppo: the app joins Android's exemption list).
  exempt: batteryMenu === null || Beacon.isIgnoringBatteryOptimizations(),
});

/**
 * What to say about the check-in on a ticket, and its one action. Its state
 * is read again whenever the app comes back on screen, so a setting changed
 * in the phone's settings shows at once.
 */
export function useHandsFree(tokenId: string): {
  note: BleNote;
  busy: boolean;
  fix: () => void;
} {
  const uid = useAuth().user?.uid ?? null;
  // The saved view: it keeps the beacon when a view leaves it out.
  const saved = useSavedTicket(uid, tokenId);
  const memory = useStored("bleCheckin").value;
  const [beacon, setBeacon] = useState(readBeacon);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const update = () => setBeacon(readBeacon());
    const sub = Beacon.addStateListener(update);
    // A permission given in the settings sends no event.
    const app = AppState.addEventListener("change", update);
    return () => {
      sub.remove();
      app.remove();
    };
  }, []);

  const note = Beacon.isAvailable()
    ? bleNote({
        ticket: saved ? { ...saved, wake: memory?.wakes[tokenId] } : null,
        muted: memory?.muted.includes(tokenId) ?? false,
        blocked: memory?.blocked ?? false,
        unsupported: beacon.unsupported,
        batteryLimited: !beacon.exempt,
        status: beacon.status,
      })
    : null;

  const fix = () => {
    if (busy) return;
    // The app's own settings page: its battery entry is there on these
    // phones. Coming back re-reads the exemption (the AppState listener).
    if (note === "blocked" || note === "background") {
      void Linking.openSettings();
      return;
    }
    setBusy(true);
    void turnOn(tokenId).finally(() => {
      setBusy(false);
      setBeacon(readBeacon());
    });
  };
  return { note, busy, fix };
}
