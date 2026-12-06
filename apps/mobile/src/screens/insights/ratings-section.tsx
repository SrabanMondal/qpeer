import {
  BUSINESS_NOTE_MAX,
  type BusinessNote,
  type BusinessView,
  type LaneRating,
  RATING_MIN_COUNT,
  type RatingItem,
  type RatingLane,
  ratingLines,
} from "@qpeer/shared";
import { type Href, useRouter } from "expo-router";
import { type ReactNode, useState } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, ErrorState, Sheet, TextField } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useBusiness, useOwnerRatings, useSetBusinessNote } from "@/lib/api";
import { errorText } from "@/lib/error-messages";
import { showToast } from "@/lib/toast";
import { InsightSection } from "@/screens/insights/charts";
import {
  BusinessNoteBlock,
  RatingsPanel,
  ratingWindowDays,
  shortDate,
} from "@/screens/ratings-panel";

/** Newest ratings shown in Insights; "See all ratings" opens the rest. */
const RECENT_SHOWN = 5;

const LANE_WORD: Record<RatingLane, string> = {
  regular: "Regular customers",
  priority: "Priority customers",
};

/** "Regular customers: 3 ratings so far. Customers see them from 5." */
function waitingLine(lane: RatingLane, l: LaneRating): string | null {
  if (l.count === 0 || l.count >= RATING_MIN_COUNT) return null;
  return `${LANE_WORD[lane]}: ${l.count} ${l.count === 1 ? "rating" : "ratings"} so far. Customers see them from ${RATING_MIN_COUNT}.`;
}

/**
 * Insights → Ratings (Step 6, RAT-02/05): the same numbers customers see on
 * the business page, what is still hidden (under 5 per lane), the newest
 * ratings, and the business's one public note (owner decision 2026-12-06,
 * instead of replies). The owner writes, changes or clears the note; staff
 * see it read-only (like earnings). Nobody can delete a rating.
 */
export function RatingsSection({
  business,
  priorityLane,
}: {
  business: BusinessView;
  priorityLane: string | null;
}) {
  const ratings = useOwnerRatings(business.id);
  // The note comes with the business detail (the list has none).
  const detail = useBusiness(business.id);
  const noteKnown =
    !detail.isPlaceholderData && detail.data?.note !== undefined;
  const note = detail.data?.note ?? null;
  const isOwner = business.myRole === "owner";
  const [editing, setEditing] = useState(false);
  const router = useRouter();
  const data = ratings.data;

  // One heading for the block: the section's "Ratings" overline, with the
  // window under it, instead of the panel's own "Ratings · last 90 days"
  // right below (phone review step 6).
  const lines = data ? ratingLines(data, priorityLane !== null) : [];
  const sub =
    lines.length > 0
      ? `Numbers count the last ${ratingWindowDays(data)} days.`
      : undefined;

  let body: ReactNode;
  if (!data) {
    body = ratings.isError ? (
      <ErrorState
        title="Could not load ratings"
        error={ratings.error}
        onRetry={() => void ratings.refetch()}
        retrying={ratings.isFetching}
      />
    ) : (
      <ThemedText type="body" themeColor="muted">
        Loading ratings…
      </ThemedText>
    );
  } else if (data.recent.length === 0) {
    body = (
      <ThemedText type="body" themeColor="muted">
        No ratings yet. People can rate a visit for 3 days after they are
        served.
      </ThemedText>
    );
  } else {
    const hidden = (["regular", "priority"] as const)
      .map((lane) => waitingLine(lane, data[lane]))
      .filter((s): s is string => s !== null);
    body = (
      <>
        <RatingsPanel
          ratings={data}
          priorityLane={priorityLane}
          lines={lines}
          heading={false}
        />
        {hidden.map((h) => (
          <ThemedText key={h} type="small" themeColor="muted">
            {h}
          </ThemedText>
        ))}
        <View>
          <ThemedText type="title" accessibilityRole="header">
            Newest ratings
          </ThemedText>
          {data.recent.slice(0, RECENT_SHOWN).map((r) => (
            <RatingRow key={r.id} r={r} />
          ))}
          {data.recent.length > RECENT_SHOWN ? (
            <Button
              title="See all ratings"
              variant="link"
              flush
              onPress={() =>
                router.push(
                  `/business/${encodeURIComponent(business.id)}/ratings` as Href,
                )
              }
              style={styles.start}
            />
          ) : null}
        </View>
      </>
    );
  }

  return (
    <InsightSection title="Ratings" sub={sub}>
      <View style={styles.body}>
        {body}
        {noteKnown ? (
          <NotePart
            businessName={business.name}
            note={note}
            isOwner={isOwner}
            onEdit={() => setEditing(true)}
          />
        ) : null}
      </View>
      {isOwner ? (
        <NoteSheet
          businessId={business.id}
          note={note}
          visible={editing}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </InsightSection>
  );
}

/** One rating: its stars, lane and date. */
export function RatingRow({ r }: { r: RatingItem }) {
  const theme = useTheme();
  const what = `Visit ${r.experience}★ · Service ${r.service}★`;
  const meta = `${r.lane === "priority" ? "Priority customer" : "Regular customer"} · ${shortDate(r.createdAt)}`;
  return (
    <View
      style={[styles.row, { borderBottomColor: theme.outline }]}
      accessible
      accessibilityLabel={`Visit ${r.experience} of 5, service ${r.service} of 5. ${meta}.`}
    >
      <ThemedText type="bodyStrong">{what}</ThemedText>
      <ThemedText type="small" themeColor="muted">
        {meta}
      </ThemedText>
    </View>
  );
}

/**
 * The public note as customers see it. The owner gets "Edit note" (or
 * "Write a note" with none yet); staff see it read-only, and nothing when
 * there is none.
 */
function NotePart({
  businessName,
  note,
  isOwner,
  onEdit,
}: {
  businessName: string;
  note: BusinessNote | null;
  isOwner: boolean;
  onEdit: () => void;
}) {
  if (!note && !isOwner) return null;
  return (
    <View style={styles.note}>
      <ThemedText type="title" accessibilityRole="header">
        Note on your page
      </ThemedText>
      {note ? (
        <BusinessNoteBlock businessName={businessName} note={note} />
      ) : (
        <ThemedText type="body" themeColor="muted">
          Customers see it under your ratings, with its date.
        </ThemedText>
      )}
      {isOwner ? (
        <Button
          title={note ? "Edit note" : "Write a note"}
          variant="link"
          flush
          onPress={onEdit}
          style={styles.start}
        />
      ) : null}
    </View>
  );
}

/** The owner writes, changes or clears (empty) the one public note. */
function NoteSheet({
  businessId,
  note,
  visible,
  onClose,
}: {
  businessId: string;
  note: BusinessNote | null;
  visible: boolean;
  onClose: () => void;
}) {
  const save = useSetBusinessNote(businessId);
  const [text, setText] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // Each opening starts from the note as it is now.
  if (visible && !open) {
    setOpen(true);
    setText(note?.text ?? "");
    setFailure(null);
  } else if (!visible && open) {
    setOpen(false);
  }
  const trimmed = text.trim();
  const unchanged = trimmed === (note?.text ?? "");
  const submit = async () => {
    try {
      const r = await save.mutateAsync(trimmed);
      showToast({
        title: r.note ? "Note saved" : "Note removed",
        tone: "success",
      });
      onClose();
    } catch (e) {
      setFailure(errorText(e));
    }
  };
  return (
    <Sheet visible={visible} onDismiss={onClose} title="Edit note">
      <ThemedText type="body" themeColor="muted">
        Everyone sees it on your business page, under the ratings. Leave it
        empty to remove it.
      </ThemedText>
      <TextField
        label="Note"
        placeholder="e.g. Second counter open from 10 AM"
        value={text}
        onChangeText={(v) => {
          setText(v);
          setFailure(null);
        }}
        maxLength={BUSINESS_NOTE_MAX}
        multiline
        minLines={3}
        error={failure}
      />
      <Button
        title="Save"
        size="large"
        loading={save.isPending}
        disabled={unchanged}
        needsNetwork
        onPress={() => void submit()}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.twoHalf },
  row: {
    borderBottomWidth: 1,
    paddingVertical: Spacing.twoHalf,
    gap: Spacing.one,
  },
  note: { gap: Spacing.one, marginTop: Spacing.two },
  start: { alignSelf: "flex-start" },
});
