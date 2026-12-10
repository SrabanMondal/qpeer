import {
  CROWD_SOURCE_NOTE,
  type CrowdInfo,
  type CrowdLevel,
  crowdAge,
  crowdDetail,
  crowdWord,
  freshCrowd,
  type ShownWait,
  shownWaitSpoken,
  waitWithLevel,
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

/*
 * Crowd counter (demo 2026-12-09; one chain since 2026-12-10): the level
 * of a place's shown wait, max(its queue wait, the crowd wait from its
 * camera counter). Quiet is grey, Busy amber, Packed red, always with the
 * word, so colour is never the only signal. Nothing shows without a level
 * (no counter, or its last reading is over 5 min old). The wait itself is
 * said by the row or page it sits in, so the two can never disagree.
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

/** The crowd as of `now`: null without one, or when it is older than 5 min. */
export function shownCrowd(
  c: CrowdInfo | null | undefined,
  now: number,
): CrowdInfo | null {
  return freshCrowd(c ?? null, now);
}

/**
 * The small level tag on rows ("Packed"), with the quiet note "estimated
 * from crowd" beside it while the crowd drives the wait.
 */
export function LevelTag({ shown }: { shown: ShownWait }) {
  const theme = useTheme();
  if (!shown.level) return null;
  const tone = CROWD_TONE[shown.level];
  return (
    <View style={styles.tagRow}>
      <View
        style={[styles.tag, { backgroundColor: theme[tone.fill] }]}
        accessible
        accessibilityLabel={shownWaitSpoken(shown)}
      >
        <ThemedText type="smallStrong" themeColor={tone.text} numberOfLines={1}>
          {crowdWord(shown.level)}
        </ThemedText>
      </View>
      {shown.waitSource === "crowd" ? (
        <ThemedText
          type="small"
          themeColor="muted"
          numberOfLines={1}
          importantForAccessibility="no"
        >
          {CROWD_SOURCE_NOTE}
        </ThemedText>
      ) : null}
    </View>
  );
}

/**
 * The business page line: "~32 min wait · Packed" (the level word in its
 * colour after a dot of the same colour), and under it "estimated from
 * crowd · ~24 here · updated 1 min ago".
 */
export function WaitLevelLine({
  shown,
  queueText,
  crowd,
  now,
}: {
  shown: ShownWait;
  /** The place's own wait text ("No wait", "~25 min"). */
  queueText: string;
  crowd: CrowdInfo | null;
  now: number;
}) {
  const theme = useTheme();
  if (!shown.level || !crowd) return null;
  const tone = CROWD_TONE[shown.level];
  const word = crowdWord(shown.level);
  const text = waitWithLevel(queueText, shown);
  return (
    <View
      style={styles.block}
      accessible
      accessibilityLabel={`${shownWaitSpoken(shown, crowd)}, updated ${crowdAge(crowd.updatedAt, now)}`}
    >
      <View style={styles.line}>
        <View style={[styles.dot, { backgroundColor: theme[tone.dot] }]} />
        <ThemedText type="bodyStrong" style={styles.flex}>
          {text.slice(0, text.length - word.length)}
          <Text
            style={{ color: theme[tone.text], fontFamily: FontFamily.semibold }}
          >
            {word}
          </Text>
        </ThemedText>
      </View>
      <ThemedText type="small" themeColor="muted" style={styles.indent}>
        {crowdDetail(crowd, shown.waitSource, now)}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  tagRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    marginTop: Spacing.one,
  },
  tag: {
    alignSelf: "flex-start",
    borderRadius: Radius.tag,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.half,
  },
  block: { gap: Spacing.half },
  line: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  dot: { width: 8, height: 8, borderRadius: Radius.full },
  flex: { flex: 1, minWidth: 0 },
  // Under the text, past the dot and its gap.
  indent: { paddingLeft: 8 + Spacing.two },
});
