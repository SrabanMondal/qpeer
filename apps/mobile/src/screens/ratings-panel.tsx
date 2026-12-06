import {
  type BusinessRatings,
  type RatingItem,
  type RatingLine,
  ratingLines,
  visitsText,
} from "@qpeer/shared";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/** "3 Dec". */
export function shortDate(ms: number): string {
  const d = new Date(ms);
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

/** "To a 2★ visit · 3 Dec" (the visit's own experience stars). */
export function replyContext(r: RatingItem): string {
  return `To a ${r.experience}★ visit · ${shortDate(r.createdAt)}`;
}

/** Column width for the two numbers (grows with large text). */
const COL = 68;

/**
 * Step 6 ratings block (mockup step6 c): "Ratings · last 90 days", a small
 * table with Visit (experience) and Service per lane (RT1), each lane only
 * from 5 ratings, the visit count under its name, and "Priority lane on ·
 * 1 in N" when the business sells passes. Nothing at all before a lane has
 * 5 ratings (no "New" badge).
 */
export function RatingsPanel({
  ratings,
  priorityLane,
  lines: given,
}: {
  ratings?: Pick<BusinessRatings, "regular" | "priority" | "windowDays">;
  /** "Priority lane on · 1 in 3", or null with no Priority Pass. */
  priorityLane: string | null;
  /** Lines already built (Insights); else from `ratings`. */
  lines?: RatingLine[];
}) {
  const theme = useTheme();
  const lines = given ?? ratingLines(ratings, priorityLane !== null);
  if (lines.length === 0) return null;
  return (
    <View style={[styles.panel, { backgroundColor: theme.surfaceLow }]}>
      <ThemedText type="overline" themeColor="muted" accessibilityRole="header">
        {`Ratings · last ${ratings?.windowDays ?? 90} days`}
      </ThemedText>
      <View
        style={styles.headRow}
        importantForAccessibility="no-hide-descendants"
      >
        <View style={styles.flex} />
        <ThemedText type="smallStrong" themeColor="muted" style={styles.col}>
          Visit
        </ThemedText>
        <ThemedText type="smallStrong" themeColor="muted" style={styles.col}>
          Service
        </ThemedText>
      </View>
      {lines.map((l) => (
        <View
          key={l.lane}
          style={styles.lane}
          accessible
          accessibilityLabel={`${l.label}: visit ${l.experience} of 5, service ${l.service} of 5, ${visitsText(l.count)}`}
        >
          <View style={styles.row}>
            <ThemedText type="bodyStrong" style={styles.flex}>
              {l.label}
            </ThemedText>
            <Stars text={l.experience} />
            <Stars text={l.service} />
          </View>
          <ThemedText type="small" themeColor="muted">
            {visitsText(l.count)}
          </ThemedText>
        </View>
      ))}
      {priorityLane ? (
        <ThemedText type="small" themeColor="muted">
          {priorityLane}
        </ThemedText>
      ) : null}
    </View>
  );
}

function Stars({ text }: { text: string }) {
  return (
    <ThemedText type="count" style={styles.col}>
      {text}
      <ThemedText type="smallStrong">★</ThemedText>
    </ThemedText>
  );
}

/** "Replies from the business": the newest public replies, with their visit's stars. */
export function RepliesList({ replies }: { replies: RatingItem[] }) {
  const theme = useTheme();
  if (replies.length === 0) return null;
  return (
    <View>
      <ThemedText type="title" accessibilityRole="header" style={styles.title}>
        Replies from the business
      </ThemedText>
      {replies.map((r) => (
        <View
          key={r.id}
          style={[styles.reply, { borderTopColor: theme.outline }]}
          accessible
        >
          <ThemedText type="small" themeColor="muted">
            {replyContext(r)}
          </ThemedText>
          <ThemedText type="body">{r.reply?.text ?? ""}</ThemedText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: Radius.panel,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  headRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    marginTop: Spacing.one,
  },
  row: { flexDirection: "row", alignItems: "baseline" },
  lane: { marginBottom: Spacing.two },
  flex: { flex: 1, minWidth: 0 },
  col: { minWidth: COL, textAlign: "right" },
  title: { marginBottom: Spacing.one },
  reply: {
    borderTopWidth: 1,
    paddingVertical: Spacing.twoHalf,
    gap: Spacing.half,
  },
});
