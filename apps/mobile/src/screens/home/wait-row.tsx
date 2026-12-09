import { crowdSpoken } from "@qpeer/shared";
import { Pressable, StyleSheet, View } from "react-native";

import { CrowdTag, shownCrowd } from "@/components/crowd-tag";
import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui";
import { Radius, RIPPLE_ALPHA, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { categoryIcon, categoryLabel } from "@/lib/format";
import { placeRating, type QueueWait, waitColumn } from "@/lib/place-format";
import { formatDistance } from "@/lib/queue-format";

/**
 * A "Shortest waits near you now" row (design guide §4.2): kind icon in a
 * circle, name, "Salon · 0.8 km" (the queue's name instead of the kind
 * when the place has several), and that one queue's wait at the end in
 * bold over its waiting count. A place with a crowd counter adds a small
 * tag under the second line ("Busy · ~12 here", demo 2026-12-09).
 */
export function WaitRow({
  row,
  now,
  onPress,
}: {
  row: QueueWait;
  now: number;
  onPress: () => void;
}) {
  const theme = useTheme();
  const { place } = row;
  // Step 6: regular customers' experience, only from 5 ratings.
  const rating = placeRating(place);
  const base = [
    row.named ? row.queue.name : categoryLabel(place.category),
    place.distanceM != null ? formatDistance(place.distanceM) : null,
  ];
  const where = [...base, rating?.text].filter(Boolean).join(" · ");
  const spoken = [...base, rating?.spoken].filter(Boolean).join(", ");
  const wait = waitColumn(row.wait, now);
  const crowd = shownCrowd(place.crowd);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${place.name}. ${spoken}. ${wait.big}, ${wait.small}${crowd ? `. ${crowdSpoken(crowd)}` : ""}`}
      android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
      style={[styles.row, { borderBottomColor: theme.outline }]}
    >
      <View style={[styles.icon, { backgroundColor: theme.surfaceHigh }]}>
        <Icon name={categoryIcon(place.category)} size={20} />
      </View>
      <View style={styles.text}>
        <ThemedText type="bodyStrong" numberOfLines={1}>
          {place.name}
        </ThemedText>
        <ThemedText type="small" themeColor="muted" numberOfLines={1}>
          {where}
        </ThemedText>
        <CrowdTag crowd={place.crowd} />
      </View>
      <View style={styles.wait}>
        <ThemedText type="rowWait">{wait.big}</ThemedText>
        <ThemedText type="small" themeColor="muted">
          {wait.small}
        </ThemedText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    minHeight: 64,
    paddingVertical: Spacing.two,
    borderBottomWidth: 1,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: Radius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  text: { flex: 1, minWidth: 0 },
  wait: { alignItems: "flex-end" },
});
