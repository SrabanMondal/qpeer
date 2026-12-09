import { type CrowdLevel, crowdWord, type MarkerStatus } from "@qpeer/shared";
import { StyleSheet, Text, View } from "react-native";

import { CROWD_TONE } from "@/components/crowd-tag";
import { Colors, Elevation, Radius, Spacing, Type } from "@/constants/theme";

/** How a pin is drawn: open (white), dim (paused or closed), or selected (ink). */
export type PillKind = "open" | "paused" | "closed" | "selected";

export function pillKind(status: MarkerStatus, selected: boolean): PillKind {
  if (selected) return "selected";
  return status;
}

/** Image id of a pin on the map (one image per kind, crowd level and label). */
export function pillImageId(
  kind: PillKind,
  label: string,
  crowd: CrowdLevel | null = null,
): string {
  return `pill:${kind}:${crowd ?? "-"}:${label}`;
}

/**
 * The pin text with the crowd level in front when the place has a fresh
 * crowd reading (demo 2026-12-09): "Packed · No wait".
 */
export function pillText(label: string, crowd: CrowdLevel | null): string {
  return crowd ? `${crowdWord(crowd)} · ${label}` : label;
}

/** The pin text may grow only a little with the phone's text size. */
const MAX_SCALE = 1.3;
const TAIL = 7;
/** Room around the pill for its shadow inside the drawn image. */
const SHADOW_ROOM = 4;

/**
 * A map pin (design guide §3): a white pill with a soft shadow ("~15
 * min", "No wait"); paused and closed ones dim (`surfaceLow`, muted text,
 * an outline; paused with a pause mark); the selected one inverted (ink
 * pill, a size up). A tail points at the place. Drawn by Mapbox as an
 * image, so it has no touch handling of its own. With a crowd counter the
 * pin starts with a dot in the level's colour and the level word ("●
 * Packed · No wait"; grey Quiet, amber Busy, red Packed).
 */
export function MapPill({
  kind,
  label,
  crowd = null,
}: {
  kind: PillKind;
  label: string;
  crowd?: CrowdLevel | null;
}) {
  // The light pill in both themes (owner 2026-12-06: dark pills sank into
  // the dark map); selected is the light theme's ink pill.
  const theme = Colors.light;
  const selected = kind === "selected";
  const dim = kind === "paused" || kind === "closed";
  const face = selected ? theme.action : dim ? theme.surfaceLow : theme.surface;
  const ink = selected ? theme.onAction : dim ? theme.muted : theme.onSurface;
  // On the ink pill the dark theme's lighter amber and red stay readable.
  const dotTheme = selected ? Colors.dark : Colors.light;
  const dot = crowd ? dotTheme[CROWD_TONE[crowd].dot] : null;
  return (
    <View style={styles.wrap} collapsable={false}>
      <View
        style={[
          styles.pill,
          selected && styles.pillSelected,
          { backgroundColor: face },
          dim
            ? { borderWidth: 1, borderColor: theme.outline }
            : { boxShadow: Elevation.pin },
        ]}
      >
        {kind === "paused" ? (
          <View style={styles.pause}>
            <View style={[styles.bar, { backgroundColor: ink }]} />
            <View style={[styles.bar, { backgroundColor: ink }]} />
          </View>
        ) : null}
        {dot ? <View style={[styles.dot, { backgroundColor: dot }]} /> : null}
        <Text
          maxFontSizeMultiplier={MAX_SCALE}
          numberOfLines={1}
          style={[
            selected ? Type.bodyStrong : Type.smallStrong,
            { color: ink },
          ]}
        >
          {pillText(label, crowd)}
        </Text>
      </View>
      <View style={[styles.tail, { borderTopColor: face }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: "center",
    paddingHorizontal: SHADOW_ROOM,
    paddingTop: SHADOW_ROOM / 2,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.one,
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.twoHalf,
    minHeight: 30,
    zIndex: 1,
  },
  pillSelected: {
    paddingHorizontal: Spacing.twoHalf + Spacing.half,
    minHeight: 36,
  },
  pause: { flexDirection: "row", gap: 3 },
  dot: { width: 8, height: 8, borderRadius: Radius.full },
  bar: { width: 3, height: 11, borderRadius: 1 },
  // A down-pointing triangle in the pill's colour.
  tail: {
    width: 0,
    height: 0,
    marginTop: -1,
    borderLeftWidth: TAIL - 1,
    borderRightWidth: TAIL - 1,
    borderTopWidth: TAIL,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
  },
});
