import type { BusinessCategory } from "@qpeer/shared";
import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Icon, type IconName } from "@/components/ui";
import { Radius, RIPPLE_ALPHA, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { categoryIcon } from "@/lib/format";

/** The kinds of place, in the order the tiles show them (design guide §4.2). */
export const KIND_ORDER: readonly BusinessCategory[] = [
  "clinic",
  "lab",
  "salon",
  "service_centre",
  "bank",
  "government",
  "other",
];

/** Tile names: "Other" reads as "Other places" on its own. */
export const KIND_NAMES: Record<BusinessCategory, string> = {
  clinic: "Clinic",
  lab: "Lab",
  salon: "Salon",
  service_centre: "Service centre",
  bank: "Bank",
  government: "Government office",
  other: "Other places",
};

/** "5 open now", "Nothing open". */
export function openCountText(c: { total: number; open: number }): string {
  return c.open > 0 ? `${c.open} open now` : "Nothing open";
}

type TileProps = {
  icon: IconName;
  name: string;
  /** The line under the name; null while the counts are not known. */
  line: string | null;
  /** Nothing of this kind is open: the tile steps back (muted words). */
  quiet?: boolean;
  outlined?: boolean;
  onPress: () => void;
  accessibilityLabel: string;
};

/**
 * A category tile (design guide §3): `surfaceLow`, radius 20, icon and
 * name, "N open now" under them in bold; a kind with nothing open is
 * quieter (muted name and "Nothing open"). The Scan a QR tile is outlined.
 */
function Tile({
  icon,
  name,
  line,
  quiet = false,
  outlined = false,
  onPress,
  accessibilityLabel,
}: TileProps) {
  const theme = useTheme();
  const counted = line !== null && !quiet && !outlined;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
      style={[
        styles.tile,
        outlined
          ? { borderWidth: 1.5, borderColor: theme.outline }
          : { backgroundColor: theme.surfaceLow },
      ]}
    >
      <View style={styles.top}>
        <Icon name={icon} size={24} color={quiet ? "muted" : "onSurface"} />
        <ThemedText
          type="label"
          themeColor={quiet ? "muted" : "onSurface"}
          style={styles.name}
        >
          {name}
        </ThemedText>
      </View>
      <ThemedText
        type={counted ? "smallStrong" : "small"}
        themeColor={counted ? "onSurface" : "muted"}
      >
        {line ?? " "}
      </ThemedText>
    </Pressable>
  );
}

/**
 * The kinds of place as tiles with live counts, then Scan a QR, two per
 * row: kinds with something open first (in the usual order), then the
 * quiet ones. `counts` is null while the list is loading (usual order).
 */
export function KindTiles({
  counts,
  onKind,
  onScan,
}: {
  counts: Record<BusinessCategory, { total: number; open: number }> | null;
  onKind: (kind: BusinessCategory) => void;
  onScan: () => void;
}) {
  const isOpen = (k: BusinessCategory) => (counts ? counts[k].open > 0 : true);
  const kinds = [
    ...KIND_ORDER.filter(isOpen),
    ...KIND_ORDER.filter((k) => !isOpen(k)),
  ];
  const tiles: TileProps[] = [
    ...kinds.map((k) => {
      const line = counts ? openCountText(counts[k]) : null;
      return {
        icon: categoryIcon(k),
        name: KIND_NAMES[k],
        line,
        quiet: !isOpen(k),
        onPress: () => onKind(k),
        accessibilityLabel: line ? `${KIND_NAMES[k]}, ${line}` : KIND_NAMES[k],
      };
    }),
    {
      icon: "qr_code_scanner",
      name: "Scan a QR",
      line: "At the counter",
      outlined: true,
      onPress: onScan,
      accessibilityLabel: "Scan a QR code at the counter to join",
    },
  ];
  const rows: TileProps[][] = [];
  for (let i = 0; i < tiles.length; i += 2) rows.push(tiles.slice(i, i + 2));
  return (
    <View style={styles.grid}>
      {rows.map((row) => (
        <View key={row[0].name} style={styles.row}>
          {row.map((t) => (
            <View key={t.name} style={styles.cell}>
              <Tile {...t} />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: Spacing.twoHalf },
  row: { flexDirection: "row", gap: Spacing.twoHalf },
  cell: { flex: 1 },
  tile: {
    flex: 1,
    minHeight: 84,
    borderRadius: Radius.panel,
    overflow: "hidden",
    paddingVertical: Spacing.twoHalf,
    paddingHorizontal: 14,
    justifyContent: "space-between",
    gap: Spacing.two,
  },
  top: { flexDirection: "row", alignItems: "center", gap: Spacing.twoHalf },
  name: { flexShrink: 1 },
});
