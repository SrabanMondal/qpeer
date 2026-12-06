import {
  type BusinessNote,
  type BusinessRatings,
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

/** The days the public numbers count (90 unless the server says else). */
export function ratingWindowDays(
  ratings?: Pick<BusinessRatings, "windowDays">,
): number {
  return ratings?.windowDays ?? 90;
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
  heading = true,
}: {
  ratings?: Pick<BusinessRatings, "regular" | "priority" | "windowDays">;
  /** "Priority lane on · 1 in 3", or null with no Priority Pass. */
  priorityLane: string | null;
  /** Lines already built (Insights); else from `ratings`. */
  lines?: RatingLine[];
  /**
   * The "Ratings · last 90 days" overline. Off where the screen already
   * heads the block (Insights' "Ratings" section, phone review step 6).
   */
  heading?: boolean;
}) {
  const theme = useTheme();
  const lines = given ?? ratingLines(ratings, priorityLane !== null);
  if (lines.length === 0) return null;
  return (
    <View style={[styles.panel, { backgroundColor: theme.surfaceLow }]}>
      {heading ? (
        <ThemedText
          type="overline"
          themeColor="muted"
          accessibilityRole="header"
        >
          {`Ratings · last ${ratingWindowDays(ratings)} days`}
        </ThemedText>
      ) : null}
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

/** "Note from Dr. Mehta's Clinic · 3 Dec". */
export function noteHeading(businessName: string, note: BusinessNote): string {
  return `Note from ${businessName} · ${shortDate(note.updatedAt)}`;
}

/**
 * The business's one public note (owner decision 2026-12-06), under the
 * ratings: who and when, then the text. Nothing when there is no note.
 */
export function BusinessNoteBlock({
  businessName,
  note,
}: {
  businessName: string;
  note: BusinessNote | null | undefined;
}) {
  if (!note) return null;
  return (
    <View style={styles.note} accessible>
      <ThemedText type="small" themeColor="muted">
        {noteHeading(businessName, note)}
      </ThemedText>
      <ThemedText type="body">{note.text}</ThemedText>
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
  note: { gap: Spacing.half },
});
