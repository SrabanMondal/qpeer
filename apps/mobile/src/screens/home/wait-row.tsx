import type { ListedBusiness } from "@qpeer/shared";
import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui";
import { Radius, RIPPLE_ALPHA, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { categoryIcon } from "@/lib/format";
import { placeWhere, waitColumn } from "@/lib/place-format";

/**
 * A "Shortest waits near you now" row (design guide §4.2): kind icon in a
 * circle, name, "Salon · 0.8 km", and the wait at the end in bold.
 */
export function WaitRow({
  place,
  now,
  onPress,
}: {
  place: ListedBusiness;
  now: number;
  onPress: () => void;
}) {
  const theme = useTheme();
  const where = placeWhere(place, { kind: true });
  const wait = waitColumn(place, now);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${place.name}. ${where}. ${wait.big}, ${wait.small}`}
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
