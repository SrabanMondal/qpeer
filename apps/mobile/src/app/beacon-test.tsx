import { QPEER_BLE_SERVICE_UUID } from "@qpeer/shared";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { PlainSection } from "@/components/plain-section";
import { ThemedText } from "@/components/themed-text";
import { Button, Card, InfoRow, Screen, Segmented } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import * as Beacon from "../../modules/qpeer-beacon";

/**
 * Developer check for the Bluetooth beacon module (Bluetooth gate stage 2,
 * slice 2). Reached from Profile → Developer, which only `__DEV__` builds
 * show. Advertises a fixed test secret, so the laptop receiver
 * (`uv run python -m ble_gate calibrate`) can be compared with the ids
 * listed here. A short window (30 s) shows the id switch quickly; the real
 * window is 300 s.
 */
const TEST_SECRET = "00112233445566778899aabbccddeeff";
const WINDOWS = [
  { value: "30", label: "30 s" },
  { value: "300", label: "300 s" },
] as const;
type WindowChoice = (typeof WINDOWS)[number]["value"];

/** How the laptop receiver prints a rotating id (`display_id`). */
function short(idHex: string): string {
  return `${idHex.slice(0, 4)}…${idHex.slice(-4)}`;
}

function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString();
}

export default function BeaconTestScreen() {
  const [status, setStatus] = useState(Beacon.status);
  const [windowChoice, setWindowChoice] = useState<WindowChoice>("30");
  const [note, setNote] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const windowSec = Number(windowChoice);

  useEffect(() => {
    const sub = Beacon.addStateListener(setStatus);
    const timer = setInterval(() => {
      setNow(Date.now());
      setStatus(Beacon.status());
    }, 1000);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, []);

  if (!__DEV__) return null;

  if (!Beacon.isAvailable()) {
    return (
      <Screen>
        <Card>
          <ThemedText type="bodyStrong">Beacon module missing</ThemedText>
          <ThemedText type="small" themeColor="muted">
            This build has no native qpeer-beacon module. Build a new
            development client (eas build --profile development).
          </ThemedText>
        </Card>
      </Screen>
    );
  }

  const upcoming = Beacon.windowsFor(TEST_SECRET, {
    nowMs: now,
    count: 4,
    windowSec,
  });

  const run = async (what: string, fn: () => Promise<unknown>) => {
    setNote(null);
    try {
      const out = await fn();
      setNote(`${what}: ${JSON.stringify(out ?? "ok")}`);
    } catch (e) {
      setNote(`${what} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    setStatus(Beacon.status());
  };

  const onStart = () =>
    run("start", () =>
      Beacon.start({
        serviceUuid: QPEER_BLE_SERVICE_UUID,
        ids: Beacon.windowsFor(TEST_SECRET, { windowSec }),
        placeName: "Beacon test",
        tokenId: "beacon-test",
        windowSec,
      }),
    );

  return (
    <Screen>
      <PlainSection title="Status">
        <InfoRow
          label="Advertising"
          value={status.advertising ? "yes" : "no"}
        />
        <InfoRow label="Service" value={status.running ? "running" : "off"} />
        <InfoRow label="Bluetooth" value={status.bluetoothOn ? "on" : "off"} />
        <InfoRow
          label="Permission"
          value={status.permissionGranted ? "granted" : "missing"}
        />
        <InfoRow label="Error" value={status.lastError ?? "none"} />
        <InfoRow
          label="On air"
          value={status.idHex ? `${status.idHex} (${status.windowIndex})` : "-"}
          selectable
        />
        <InfoRow
          label="Until"
          value={status.untilMs ? clock(status.untilMs) : "-"}
        />
        <InfoRow label="Stopped by" value={status.stoppedBy ?? "-"} />
        <InfoRow
          label="Battery"
          value={
            Beacon.isIgnoringBatteryOptimizations()
              ? "not optimised"
              : "optimised"
          }
        />
      </PlainSection>

      <PlainSection title="Test secret ids">
        {upcoming.map((w) => (
          <InfoRow
            key={w.windowIndex}
            label={`${clock(w.windowIndex * windowSec * 1000)}`}
            value={`${short(w.idHex)}  ${w.idHex}`}
            selectable
          />
        ))}
      </PlainSection>

      <PlainSection title="Actions">
        <Segmented
          options={WINDOWS}
          value={windowChoice}
          onChange={setWindowChoice}
          accessibilityLabel="Window length"
        />
        <View style={styles.actions}>
          <Button
            title="Ask Nearby devices"
            variant="outlined"
            onPress={() =>
              run("permission", () => Beacon.requestAdvertisePermission())
            }
          />
          <Button
            title="Turn on Bluetooth"
            variant="outlined"
            onPress={() =>
              run("bluetooth", () => Beacon.requestEnableBluetooth())
            }
          />
          <Button
            title={`Start (${Beacon.DEFAULT_WINDOW_COUNT} windows)`}
            onPress={onStart}
          />
          <Button
            title="Stop"
            variant="outlined"
            onPress={() => run("stop", () => Beacon.stop())}
          />
          <Button
            title="Battery settings"
            variant="outlined"
            onPress={() =>
              run("battery", () => Beacon.openBatteryOptimizationSettings())
            }
          />
        </View>
        {note ? (
          <ThemedText type="small" themeColor="muted" selectable>
            {note}
          </ThemedText>
        ) : null}
      </PlainSection>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: Spacing.two },
});
