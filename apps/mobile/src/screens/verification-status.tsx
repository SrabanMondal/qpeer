import type { BusinessView } from "@qpeer/shared";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, Icon, StatusBanner } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { useAskForReview } from "@/lib/api";
import { listingStatus, missingText } from "@/lib/format";
import { useOffline } from "@/lib/network";
import { showErrorToast, showToast } from "@/lib/toast";

/**
 * Pilot (owner 2026-12-07): a new business waits for the admin's approval
 * before it shows on the map; its QR code works from the start. Approved
 * says nothing (no badge).
 */
export function verificationText(b: BusinessView): string | null {
  if (b.verification === "pending") {
    return "Waiting for approval. Customers can join by scanning your QR code. You'll show on the map once approved.";
  }
  if (b.verification === "rejected") {
    const note = b.verificationNote?.trim().replace(/\.$/, "");
    return note
      ? `Not approved: ${note}. Fix it and ask for a review.`
      : "Not approved. Fix it and ask for a review.";
  }
  return null;
}

/** The Business tab card's short form ("Waiting for approval"). */
export function verificationShort(b: BusinessView): string | null {
  if (b.verification === "pending") return "Waiting for approval";
  if (b.verification === "rejected") return "Not approved";
  return null;
}

/**
 * The business screen's one status block (phone check 2026-12-08: the
 * approval line and the "Not listed yet" card both said "not on the map").
 * Amber only when the owner must act (add a pin or a queue); the calm line
 * otherwise.
 */
export function BusinessStatus({ business: b }: { business: BusinessView }) {
  if (b.verification === "rejected") return <VerificationStatus business={b} />;
  const listing = listingStatus(b);
  if (b.status === "inactive" && listing) {
    return <StatusBanner {...listing} />;
  }
  if (b.verification === "pending") {
    const missing = b.missingForListing ?? [];
    if (missing.length === 0) return <VerificationStatus business={b} />;
    return (
      <StatusBanner
        tone="paused"
        title={`Before you show on the map: ${missingText(missing)}.`}
        detail="Then we review your business."
      />
    );
  }
  return listing ? <StatusBanner {...listing} /> : null;
}

/**
 * The calm status line: an icon and the sentence, muted (not an alert);
 * rejected adds "Ask for review" for the owner.
 */
function VerificationStatus({ business }: { business: BusinessView }) {
  const text = verificationText(business);
  const ask = useAskForReview(business.id);
  const offline = useOffline();
  if (!text) return null;
  const rejected = business.verification === "rejected";

  const onAsk = async () => {
    try {
      await ask.mutateAsync();
      showToast({ title: "Asked for a review", tone: "success" });
    } catch (e) {
      showErrorToast("Could not ask for a review", e);
    }
  };

  return (
    <View style={styles.wrap} accessibilityLiveRegion="polite">
      <View style={styles.line}>
        <Icon
          name={rejected ? "error" : "hourglass_empty"}
          size={20}
          color={rejected ? "error" : "muted"}
        />
        <ThemedText type="body" themeColor="muted" style={styles.flex}>
          {text}
        </ThemedText>
      </View>
      {rejected && business.myRole === "owner" ? (
        <View style={styles.action}>
          <Button
            title="Ask for review"
            variant="outlined"
            onPress={() => void onAsk()}
            loading={ask.isPending}
            disabled={offline}
            needsNetwork
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.two },
  line: { flexDirection: "row", alignItems: "flex-start", gap: Spacing.two },
  flex: { flex: 1 },
  // Under the text, past the 20 px icon and its gap.
  action: { alignItems: "flex-start", paddingLeft: 20 + Spacing.two },
});
