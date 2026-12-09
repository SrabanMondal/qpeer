import {
  type CrowdInfo,
  type CrowdLevel,
  crowdChipText,
  crowdLine,
  crowdSpoken,
  crowdWord,
  freshCrowd,
} from "@qpeer/shared";
import { StyleSheet, Text, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  FontFamily,
  Radius,
  Spacing,
  type ThemeColor,
} from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { serverNow } from "@/lib/clock";

/*
 * Crowd counter (demo 2026-12-09): how full the room is, from the
 * business's camera counter. Quiet is grey, Busy amber, Packed red, always
 * with the word, so colour is never the only signal. Nothing shows when the
 * server sends no crowd (no counter, or its last reading is over 5 min old).
 */

/** Tag fill and text per level (token pairs, design guide §2). */
export const CROWD_TONE: Record<
  CrowdLevel,
  { fill: ThemeColor; text: ThemeColor; dot: ThemeColor }
> = {
  quiet: { fill: "surfaceHigh", text: "onSurface", dot: "figure" },
  busy: { fill: "pausedSoft", text: "paused", dot: "paused" },
  packed: { fill: "errorSoft", text: "error", dot: "error" },
};

/**
 * The crowd to show now: null without one, or when it is older than 5 min
 * by the server's clock (a list saved on the phone while offline).
 */
export function shownCrowd(c: CrowdInfo | null | undefined): CrowdInfo | null {
  return freshCrowd(c ?? null, serverNow());
}

/** The small tag on map rows: "Busy · ~12 here". */
export function CrowdTag({ crowd }: { crowd: CrowdInfo | null | undefined }) {
  const theme = useTheme();
  const c = shownCrowd(crowd);
  if (!c) return null;
  const tone = CROWD_TONE[c.level];
  return (
    <View
      style={[styles.tag, { backgroundColor: theme[tone.fill] }]}
      accessible
      accessibilityLabel={crowdSpoken(c)}
    >
      <ThemedText type="smallStrong" themeColor={tone.text} numberOfLines={1}>
        {crowdChipText(c)}
      </ThemedText>
    </View>
  );
}

/**
 * The business page line: "Packed · ~24 here · updated 1 min ago", the
 * level word in its colour after a dot of the same colour.
 */
export function CrowdLine({ crowd }: { crowd: CrowdInfo | null | undefined }) {
  const theme = useTheme();
  const c = shownCrowd(crowd);
  if (!c) return null;
  const now = serverNow();
  const tone = CROWD_TONE[c.level];
  const word = crowdWord(c.level);
  return (
    <View
      style={styles.line}
      accessible
      accessibilityLabel={crowdSpoken(c, now)}
    >
      <View style={[styles.dot, { backgroundColor: theme[tone.dot] }]} />
      <ThemedText type="body" themeColor="muted" style={styles.flex}>
        <Text
          style={{ color: theme[tone.text], fontFamily: FontFamily.semibold }}
        >
          {word}
        </Text>
        {crowdLine(c, now).slice(word.length)}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: {
    alignSelf: "flex-start",
    borderRadius: Radius.tag,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.half,
    marginTop: Spacing.one,
  },
  line: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  dot: { width: 8, height: 8, borderRadius: Radius.full },
  flex: { flex: 1, minWidth: 0 },
});
