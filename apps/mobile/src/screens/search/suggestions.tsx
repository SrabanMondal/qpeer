import {
  type BusinessCategory,
  type ListedBusiness,
  markerStatus,
  searchWords,
} from "@qpeer/shared";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Icon, type IconName } from "@/components/ui";
import { RIPPLE_ALPHA, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { categoryIcon, categoryLabel } from "@/lib/format";
import { placeStatusText } from "@/lib/place-format";
import { formatDistance } from "@/lib/queue-format";
import { KIND_NAMES } from "@/screens/home/kind-tiles";

/** A name with the parts that match the search in bold ("**Sa**pna"). */
export function Highlighted({
  text,
  search,
}: {
  text: string;
  search: string;
}) {
  const typed = searchWords(search);
  const parts: ReactNode[] = [];
  const re = /[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu;
  let i = 0;
  for (const m of text.matchAll(re)) {
    const word = m[0];
    const lower = word.toLowerCase();
    const hit = typed
      .filter((t) => lower.startsWith(t))
      .reduce((a, t) => Math.max(a, t.length), 0);
    if (hit > 0) {
      parts.push(
        <ThemedText key={i++} type="bodyStrong">
          {word.slice(0, hit)}
        </ThemedText>,
      );
      if (hit < word.length) parts.push(word.slice(hit));
    } else {
      parts.push(word);
    }
  }
  return (
    <ThemedText type="body" numberOfLines={1}>
      {parts}
    </ThemedText>
  );
}

/** A suggestion row: muted icon, a title and an optional line under it. */
function Row({
  icon,
  title,
  sub,
  onPress,
  accessibilityLabel,
}: {
  icon: IconName;
  title: ReactNode;
  sub?: string;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
      style={styles.row}
    >
      <Icon name={icon} size={22} color="muted" />
      <View style={styles.text}>
        {title}
        {sub ? (
          <ThemedText type="small" themeColor="muted" numberOfLines={1}>
            {sub}
          </ThemedText>
        ) : null}
      </View>
    </Pressable>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View>
      <ThemedText
        type="overline"
        themeColor="muted"
        accessibilityRole="header"
        style={styles.group}
      >
        {title}
      </ThemedText>
      {children}
    </View>
  );
}

/** "4 open near you", "None open now". */
function openNear(c: { total: number; open: number }): string {
  if (c.open > 0) return `${c.open} open near you`;
  return c.total > 0 ? "None open now" : "None near you yet";
}

/** "Salon · 0.8 km · No wait", "Clinic · 2.1 km · Paused". */
function placeLine(b: ListedBusiness, now: number): string {
  const status = markerStatus(b);
  const state =
    status === "closed"
      ? "Closed now"
      : status === "paused"
        ? "Paused"
        : // The same words as the result rows: "11 waiting · about 14 min".
          placeStatusText(b, now).replace(/^Open · /, "");
  return [
    categoryLabel(b.category),
    b.distanceM != null ? formatDistance(b.distanceM) : null,
    state,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The typing state (design guide §4.2, `map.html` 2): kinds of place first
 * (one tap gives every one of that kind), then places by name with their
 * wait, then recent searches.
 */
export function Suggestions({
  text,
  kinds,
  places,
  recent,
  counts,
  now,
  onKind,
  onPlace,
  onRecent,
}: {
  text: string;
  kinds: BusinessCategory[];
  places: ListedBusiness[];
  recent: string[];
  counts: Record<BusinessCategory, { total: number; open: number }>;
  now: number;
  onKind: (k: BusinessCategory) => void;
  onPlace: (b: ListedBusiness) => void;
  onRecent: (q: string) => void;
}) {
  const typed = text.trim().length > 0;
  const nothing = typed && kinds.length === 0 && places.length === 0;
  return (
    <View style={styles.wrap}>
      {kinds.length > 0 ? (
        <Group title="Kinds of place">
          {kinds.map((k) => (
            <Row
              key={k}
              icon={categoryIcon(k)}
              title={<Highlighted text={KIND_NAMES[k]} search={text} />}
              sub={openNear(counts[k])}
              onPress={() => onKind(k)}
              accessibilityLabel={`${KIND_NAMES[k]}, ${openNear(counts[k])}`}
            />
          ))}
        </Group>
      ) : null}
      {places.length > 0 ? (
        <Group title="Places">
          {places.map((b) => (
            <Row
              key={b.id}
              icon={categoryIcon(b.category)}
              title={<Highlighted text={b.name} search={text} />}
              sub={placeLine(b, now)}
              onPress={() => onPlace(b)}
              accessibilityLabel={`${b.name}, ${placeLine(b, now)}`}
            />
          ))}
        </Group>
      ) : null}
      {nothing ? (
        <ThemedText type="body" themeColor="muted" style={styles.nothing}>
          {`No place or kind of place starts with “${text.trim()}” near you. Search anyway, or try a kind of place, like clinic or salon.`}
        </ThemedText>
      ) : null}
      {recent.length > 0 ? (
        <Group title="Recent">
          {recent.map((q) => (
            <Row
              key={q}
              icon="history"
              title={
                <ThemedText type="body" numberOfLines={1}>
                  {q}
                </ThemedText>
              }
              onPress={() => onRecent(q)}
              accessibilityLabel={`Recent search: ${q}`}
            />
          ))}
        </Group>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // The 20 dp side margin of every screen (design guide §2).
  wrap: { paddingHorizontal: Spacing.side, paddingBottom: Spacing.four },
  group: { marginTop: Spacing.three, marginBottom: Spacing.half },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 52,
    paddingVertical: Spacing.one,
  },
  text: { flex: 1, minWidth: 0 },
  nothing: { marginTop: Spacing.three },
});
