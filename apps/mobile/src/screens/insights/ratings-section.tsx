import {
  type LaneRating,
  RATING_MIN_COUNT,
  RATING_REPLY_MAX,
  type RatingItem,
  type RatingLane,
  ratingLines,
} from "@qpeer/shared";
import { type ReactNode, useState } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, ErrorState, Sheet, TextField } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useOwnerRatings, useReplyToRating } from "@/lib/api";
import { errorText } from "@/lib/error-messages";
import { showToast } from "@/lib/toast";
import { InsightSection } from "@/screens/insights/charts";
import { RatingsPanel, shortDate } from "@/screens/ratings-panel";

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
 * the business page, what is still hidden (under 5 per lane), and the
 * newest ratings. The owner replies in public, once per rating (writing
 * again replaces it); staff see the same without Reply (like earnings).
 * Nobody can delete a rating.
 */
export function RatingsSection({
  businessId,
  priorityLane,
}: {
  businessId: string;
  priorityLane: string | null;
}) {
  const ratings = useOwnerRatings(businessId);
  const [replyTo, setReplyTo] = useState<RatingItem | null>(null);
  const data = ratings.data;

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
          lines={ratingLines(data, priorityLane !== null)}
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
          {data.recent.map((r) => (
            <RatingRow
              key={r.id}
              r={r}
              onReply={data.canReply ? () => setReplyTo(r) : undefined}
            />
          ))}
        </View>
      </>
    );
  }

  return (
    <InsightSection title="Ratings">
      <View style={styles.body}>{body}</View>
      <ReplySheet
        businessId={businessId}
        rating={replyTo}
        onClose={() => setReplyTo(null)}
      />
    </InsightSection>
  );
}

/** One rating: its stars and lane, the date, the reply (and Reply for the owner). */
function RatingRow({ r, onReply }: { r: RatingItem; onReply?: () => void }) {
  const theme = useTheme();
  const what = `Visit ${r.experience}★ · Service ${r.service}★`;
  const meta = `${r.lane === "priority" ? "Priority customer" : "Regular customer"} · ${shortDate(r.createdAt)}`;
  return (
    <View style={[styles.row, { borderBottomColor: theme.outline }]}>
      <View
        accessible
        accessibilityLabel={`Visit ${r.experience} of 5, service ${r.service} of 5. ${meta}.${r.reply ? ` Your reply: ${r.reply.text}` : ""}`}
      >
        <ThemedText type="bodyStrong">{what}</ThemedText>
        <ThemedText type="small" themeColor="muted">
          {meta}
        </ThemedText>
        {r.reply ? (
          <ThemedText type="body" style={styles.reply}>
            {`Your reply: ${r.reply.text}`}
          </ThemedText>
        ) : null}
      </View>
      {onReply ? (
        <Button
          title={r.reply ? "Change reply" : "Reply in public"}
          variant="link"
          flush
          onPress={onReply}
          style={styles.start}
        />
      ) : null}
    </View>
  );
}

/** The owner's public reply to one rating (shown on the business page). */
function ReplySheet({
  businessId,
  rating,
  onClose,
}: {
  businessId: string;
  rating: RatingItem | null;
  onClose: () => void;
}) {
  const reply = useReplyToRating(businessId);
  const [text, setText] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [forId, setForId] = useState<string | null>(null);
  // A new rating opens with its current reply.
  if (rating && rating.id !== forId) {
    setForId(rating.id);
    setText(rating.reply?.text ?? "");
    setFailure(null);
  }
  const send = async () => {
    if (!rating || text.trim().length === 0) return;
    try {
      await reply.mutateAsync({ ratingId: rating.id, text: text.trim() });
      showToast({ title: "Reply posted", tone: "success" });
      onClose();
    } catch (e) {
      setFailure(errorText(e));
    }
  };
  return (
    <Sheet
      visible={rating !== null}
      onDismiss={onClose}
      title="Reply in public"
    >
      <ThemedText type="body" themeColor="muted">
        {rating
          ? `To a ${rating.experience}★ visit on ${shortDate(rating.createdAt)}. Everyone sees it on your business page. The rating itself stays.`
          : ""}
      </ThemedText>
      <TextField
        label="Your reply"
        value={text}
        onChangeText={(v) => {
          setText(v);
          setFailure(null);
        }}
        maxLength={RATING_REPLY_MAX}
        multiline
        error={failure}
      />
      <Button
        title="Post reply"
        size="large"
        loading={reply.isPending}
        disabled={text.trim().length === 0}
        needsNetwork
        onPress={() => void send()}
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
  reply: { marginTop: Spacing.one },
  start: { alignSelf: "flex-start" },
});
