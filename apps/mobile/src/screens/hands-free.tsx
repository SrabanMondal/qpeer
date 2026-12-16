import type { BleNote } from "@qpeer/shared";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, NoteRow } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { useHandsFree } from "@/lib/use-ble-checkin";

/** Something is missing: what, and the one tap that fixes it. */
const FIXES: Partial<
  Record<
    NonNullable<BleNote>,
    { title: string; message: string; action: string }
  >
> = {
  ask: {
    title: "Check in hands-free",
    message: "Allow Nearby devices, so the counter knows when you arrive.",
    action: "Allow",
  },
  blocked: {
    title: "Hands-free check-in is off",
    message:
      "Allow Nearby devices in the app's settings, or show your code at the counter.",
    action: "Open settings",
  },
  bluetooth_off: {
    title: "Bluetooth is off",
    message: "Turn it on, so the counter knows when you arrive.",
    action: "Turn on Bluetooth",
  },
  stopped: {
    title: "Hands-free check-in is off",
    message: "You stopped it for this ticket.",
    action: "Turn on again",
  },
};

/** Nothing to do: one quiet line. */
const LINES: Partial<Record<NonNullable<BleNote>, string>> = {
  on: "Hands-free check-in is on. Just walk to the counter.",
  other: "Hands-free check-in is on for your other ticket.",
  failed: "Hands-free check-in isn't working. Show your code at the counter.",
};

/**
 * The Bluetooth check-in on the ticket screen (Bluetooth gate stage 2):
 * nothing until it matters (3 or fewer before you, or called), then one row
 * with one action, or one quiet line. It never asks by itself and never
 * stands in the way: the code and the staff work as before. `onFlood`: on
 * the called screen.
 */
export function HandsFree({
  tokenId,
  onFlood = false,
}: {
  tokenId: string;
  onFlood?: boolean;
}) {
  const { note, busy, fix } = useHandsFree(tokenId);
  if (!note) return null;

  const problem = FIXES[note];
  if (!problem) {
    return (
      <ThemedText
        type="small"
        themeColor={onFlood ? "onFlood" : "muted"}
        accessibilityLiveRegion="polite"
      >
        {LINES[note]}
      </ThemedText>
    );
  }

  const label = `${problem.action}, for hands-free check-in`;
  if (onFlood) {
    return (
      <View style={styles.flood}>
        <ThemedText type="body" themeColor="onFlood">
          {`${problem.title}. ${problem.message}`}
        </ThemedText>
        <Button
          title={problem.action}
          variant="flood-link"
          flush
          loading={busy}
          onPress={fix}
          accessibilityLabel={label}
        />
      </View>
    );
  }
  return (
    <NoteRow
      icon="bluetooth"
      iconColor="muted"
      tone="surfaceLow"
      title={problem.title}
      message={problem.message}
    >
      <Button
        title={problem.action}
        variant="link"
        loading={busy}
        onPress={fix}
        accessibilityLabel={label}
        style={styles.link}
      />
    </NoteRow>
  );
}

const styles = StyleSheet.create({
  link: { alignSelf: "flex-start", paddingHorizontal: 0 },
  flood: { alignItems: "flex-start", gap: Spacing.one },
});
