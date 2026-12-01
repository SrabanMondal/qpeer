import type { ListedBusiness } from "@qpeer/shared";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, TimeText } from "@/components/ui";
import { Radius, RIPPLE_ALPHA, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
  canJoin,
  placeStatusParts,
  placeStatusText,
  placeWhere,
} from "@/lib/place-format";

/**
 * A result row (design guide §3): name, "0.8 km · Gandhi Nagar", the
 * status line ("Open · 3 waiting · about 15 min"), and Join (outlined; ink
 * when its pin is selected). Paused and closed places have no Join. The
 * selected row gets an ink outline on a soft panel. Tapping the row opens
 * the place's page.
 */
export function ResultRow({
  place,
  now,
  selected,
  joinOff,
  onPress,
  onJoin,
}: {
  place: ListedBusiness;
  now: number;
  selected: boolean;
  /** Offline: Join shows at 38%, the banner above says why. */
  joinOff: boolean;
  onPress: () => void;
  onJoin: () => void;
}) {
  const theme = useTheme();
  const where = placeWhere(place);
  const parts = placeStatusParts(place, now);
  const status = placeStatusText(place, now);
  return (
    <View
      style={[
        styles.row,
        selected
          ? [
              styles.selected,
              {
                backgroundColor: theme.surfaceLow,
                borderColor: theme.onSurface,
              },
            ]
          : { borderBottomColor: theme.outline },
      ]}
    >
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${place.name}. ${where}. ${status}`}
        accessibilityHint="Opens the place"
        accessibilityState={{ selected }}
        android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
        style={styles.main}
      >
        <ThemedText type="bodyStrong" numberOfLines={2}>
          {place.name}
        </ThemedText>
        {where ? (
          <ThemedText type="small" themeColor="muted" numberOfLines={1}>
            {where}
          </ThemedText>
        ) : null}
        {parts.length === 1 ? (
          <TimeText type="small">{parts[0].text}</TimeText>
        ) : (
          <ThemedText type="small">
            {parts.map((p) =>
              p.muted ? (
                <Text key={p.text} style={{ color: theme.muted }}>
                  {p.text}
                </Text>
              ) : (
                p.text
              ),
            )}
          </ThemedText>
        )}
      </Pressable>
      {canJoin(place) ? (
        <Button
          title="Join"
          variant={selected ? "ink" : "outlined"}
          disabled={joinOff}
          onPress={onJoin}
          accessibilityLabel={`Join ${place.name}`}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    minHeight: 72,
    borderBottomWidth: 1,
    paddingRight: Spacing.one,
  },
  // The text and Join stay where they are in an unselected row.
  selected: {
    borderWidth: 2,
    borderRadius: Radius.alert,
    marginHorizontal: -Spacing.two,
    paddingLeft: Spacing.one + Spacing.half,
    paddingRight: Spacing.twoHalf - Spacing.half,
  },
  main: {
    flex: 1,
    minWidth: 0,
    paddingVertical: Spacing.twoHalf,
    paddingLeft: Spacing.one,
    borderRadius: Radius.alert,
    overflow: "hidden",
  },
});
