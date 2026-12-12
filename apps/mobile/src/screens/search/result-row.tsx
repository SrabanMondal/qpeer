import {
  businessShownWait,
  CROWD_SOURCE_NOTE,
  crowdWord,
  type ListedBusiness,
} from "@qpeer/shared";
import { Pressable, StyleSheet, View } from "react-native";

import { LevelTag } from "@/components/crowd-tag";
import { StatusLine } from "@/components/status-line";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui";
import { Radius, RIPPLE_ALPHA, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
  canJoin,
  placeRating,
  placeStatusParts,
  placeStatusText,
  placeWhere,
} from "@/lib/place-format";

/**
 * A result row (design guide §3): name, "0.8 km · Gandhi Nagar", the
 * status line ("Open · 3 waiting · about 15 min"), and Join (outlined; ink
 * when its pin is selected). Paused and closed places have no Join. The
 * selected row gets an ink outline on a soft panel. Tapping the row opens
 * the place's page. A place with a fresh crowd reading adds the level of
 * its shown wait under the status (crowd chain 2026-12-10: the status says
 * "Open · about 32 min", the tag "Packed" and "estimated from crowd" when
 * the crowd drives the wait).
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
  // Step 6: regular customers' experience, only from 5 ratings.
  const rating = placeRating(place);
  const where = [placeWhere(place), rating?.text].filter(Boolean).join(" · ");
  const spokenWhere = [placeWhere(place), rating?.spoken]
    .filter(Boolean)
    .join(", ");
  const parts = placeStatusParts(place, now);
  const shown = businessShownWait(place, now);
  // Crowd chain: "Open · about 32 min. Packed, estimated from crowd".
  const level = shown.level
    ? [
        crowdWord(shown.level),
        shown.waitSource === "crowd" ? CROWD_SOURCE_NOTE : null,
      ]
        .filter(Boolean)
        .join(", ")
    : null;
  const status = [placeStatusText(place, now), level]
    .filter(Boolean)
    .join(". ");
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
        accessibilityLabel={`${place.name}. ${spokenWhere}. ${status}`}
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
        <StatusLine parts={parts} />
        <LevelTag shown={shown} />
      </Pressable>
      {canJoin(place) ? (
        <Button
          // A fresh button per look: on Android (new architecture) the
          // reused one drew the ink fill over a blank label (phone check,
          // 2026-12-12, even with the label keyed by colour).
          key={selected ? "join-ink" : "join-outlined"}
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
