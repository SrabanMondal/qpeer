import {
  type BusinessCategory,
  closedReasons,
  type MapBusiness,
  placeNoun,
} from "@qpeer/shared";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, Chip, TimeText } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { formatOpening } from "@/lib/place-format";
import { KIND_NAMES, KIND_ORDER } from "@/screens/home/kind-tiles";

/** "1 is", "2 are" … with the matching possessive and verb. */
function many(n: number) {
  return {
    is: n === 1 ? "is" : "are",
    has: n === 1 ? "has" : "have",
    hasnt: n === 1 ? "hasn't" : "haven't",
    its: n === 1 ? "its" : "their",
  };
}

/**
 * Why none of `places` is taking people, from what the data knows only
 * (design guide §4.2): "Of the 6 salons near you, 2 are inside their
 * opening hours but haven't opened their queue yet, and 4 are outside their
 * opening hours. The first opens at 4:00 PM."
 */
export function closedSentence(
  places: readonly MapBusiness[],
  kind: BusinessCategory | null,
  now: number,
): string {
  const r = closedReasons(places);
  const n = places.length;
  const clauses: string[] = [];
  if (r.notOpenYet > 0) {
    const w = many(r.notOpenYet);
    clauses.push(
      `${r.notOpenYet} ${w.is} inside ${w.its} opening hours but ${w.hasnt} opened ${w.its} queue yet`,
    );
  }
  if (r.paused > 0) {
    const w = many(r.paused);
    clauses.push(`${r.paused} ${w.has} paused ${w.its} queue`);
  }
  if (r.outsideHours > 0) {
    const w = many(r.outsideHours);
    clauses.push(`${r.outsideHours} ${w.is} outside ${w.its} opening hours`);
  }
  let text: string;
  if (n === 1) {
    // One place: say it plainly, without counting.
    text = `The one ${placeNoun(kind, 1)} near you ${clauses[0]?.replace(/^1 /, "") ?? "isn't taking people now"}.`;
  } else {
    const list =
      clauses.length > 1
        ? `${clauses.slice(0, -1).join(", ")}, and ${clauses[clauses.length - 1]}`
        : (clauses[0] ?? "none is taking people now");
    text = `Of the ${n} ${placeNoun(kind, n)} near you, ${list}.`;
  }
  if (r.firstOpensAt !== null) {
    text += ` ${n === 1 ? "It opens" : "The first opens"} ${formatOpening(r.firstOpensAt, now)}.`;
  }
  return text;
}

/**
 * The nothing-open state (design guide §4.2, `map.html` 4): the honest
 * numbers, "Show all anyway", and the other kinds that are open now.
 */
export function NothingOpen({
  places,
  kind,
  search,
  now,
  openKinds,
  onShowAll,
  onKind,
}: {
  places: readonly MapBusiness[];
  kind: BusinessCategory | null;
  /** The words searched, when the results are not one kind. */
  search: string;
  now: number;
  /** Other kinds with places open now, and how many. */
  openKinds: { kind: BusinessCategory; open: number }[];
  onShowAll: () => void;
  onKind: (k: BusinessCategory) => void;
}) {
  const n = places.length;
  const title = kind
    ? `No ${placeNoun(kind, 1)} is taking people right now`
    : `Nothing matching “${search}” is taking people right now`;
  const shown = openKinds.filter((k) => k.kind !== kind);
  return (
    <View style={styles.wrap}>
      <View style={styles.group}>
        <ThemedText type="count" accessibilityRole="header">
          {title}
        </ThemedText>
        <TimeText type="body" themeColor="muted">
          {closedSentence(places, kind, now)}
        </TimeText>
      </View>
      <Button
        title={`Show the ${n} ${placeNoun(kind, n)} anyway`}
        variant="outlined"
        size="large"
        onPress={onShowAll}
      />
      {shown.length > 0 ? (
        <View style={styles.group}>
          <ThemedText type="small" themeColor="muted">
            Open right now near you
          </ThemedText>
          <View style={styles.chips}>
            {KIND_ORDER.flatMap((k) => {
              const o = shown.find((s) => s.kind === k);
              return o
                ? [
                    <Chip
                      key={k}
                      label={`${KIND_NAMES[k]} · ${o.open} open`}
                      onPress={() => onKind(k)}
                    />,
                  ]
                : [];
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.side, paddingTop: Spacing.side },
  group: { gap: Spacing.two },
  chips: { flexDirection: "row", flexWrap: "wrap", columnGap: Spacing.two },
});
