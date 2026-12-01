import type { MarkerStatus } from "@qpeer/shared";
import { StyleSheet, Text, View } from "react-native";

import { Radius, Spacing, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/** How a pill is drawn: open, paused, closed, or selected. */
export type PillKind = "open" | "paused" | "closed" | "selected";

export function pillKind(status: MarkerStatus, selected: boolean): PillKind {
  if (selected) return "selected";
  return status;
}

/** Image id of a pill on the map (one image per kind and label). */
export function pillImageId(kind: PillKind, label: string): string {
  return `pill:${kind}:${label}`;
}

/** The pill text may grow only a little with the phone's text size. */
const MAX_SCALE = 1.3;
const TAIL = 8;

/**
 * A map pill (design guide §3): a `surface` pill with a thin outline
 * ("3 · ~15 min", "Paused"); closed ones muted; the selected one inverted
 * (ink pill). A tail points at the place. Interim until the map is redone
 * (part B: shadowed pins). Drawn by Mapbox as an image, so it has no touch
 * handling.
 */
export function MapPill({ kind, label }: { kind: PillKind; label: string }) {
  const theme = useTheme();
  const selected = kind === "selected";
  const face = selected ? theme.action : theme.surface;
  const ring = selected ? theme.action : theme.outline;
  const ink = selected
    ? theme.onAction
    : kind === "paused"
      ? theme.paused
      : kind === "closed"
        ? theme.muted
        : theme.onSurface;
  return (
    <View style={styles.wrap} collapsable={false}>
      <View
        style={[
          styles.pill,
          selected && styles.pillSelected,
          { backgroundColor: face, borderColor: ring },
        ]}
      >
        <Text
          maxFontSizeMultiplier={MAX_SCALE}
          numberOfLines={1}
          style={[
            selected ? Type.bodyStrong : Type.smallStrong,
            { color: ink },
          ]}
        >
          {label}
        </Text>
      </View>
      <View
        style={[styles.tail, { backgroundColor: face, borderColor: ring }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", paddingBottom: TAIL / 2 },
  pill: {
    borderRadius: Radius.full,
    borderWidth: 1.5,
    paddingHorizontal: Spacing.twoHalf,
    paddingVertical: Spacing.one,
    minHeight: 32,
    justifyContent: "center",
    zIndex: 1,
  },
  pillSelected: {
    paddingHorizontal: Spacing.three,
    minHeight: 40,
  },
  tail: {
    width: TAIL * 1.4,
    height: TAIL * 1.4,
    marginTop: -TAIL,
    borderRightWidth: 1.5,
    borderBottomWidth: 1.5,
    transform: [{ rotate: "45deg" }],
  },
});
