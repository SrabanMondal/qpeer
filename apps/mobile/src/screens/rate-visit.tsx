import type { TokenView } from "@qpeer/shared";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { StarRow } from "@/components/star-row";
import { ThemedText } from "@/components/themed-text";
import { Button, NoteRow } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { useRateToken } from "@/lib/api";
import { showErrorToast } from "@/lib/toast";

/**
 * Step 6 rating ask on the Done screen (owner decision 2026-12-06, ride-app
 * style): "How was your visit to <place>?" with five big stars
 * (experience); after the first tap "And the service?" appears. Submit
 * (ink) and a quiet Skip sit in the pinned bar. A skip only hides the ask
 * on this screen; Home and Tickets keep a "Rate your visit" card for 3
 * days. After Submit: one calm line, no confetti.
 */
export type RatePhase = "ask" | "thanks" | "none";

export interface RateVisit {
  phase: RatePhase;
  experience: number;
  service: number;
  setExperience: (n: number) => void;
  setService: (n: number) => void;
  submit: () => void;
  skip: () => void;
  submitting: boolean;
}

/**
 * The ask's state for a served ticket. `preset`: stars tapped on the Home
 * card that opened this screen.
 */
export function useRateVisit(
  t: TokenView | undefined,
  preset: number,
): RateVisit {
  const rate = useRateToken(t?.id ?? "");
  const [experience, setExperience] = useState(clampStars(preset));
  const [service, setService] = useState(0);
  const [skipped, setSkipped] = useState(false);
  // Thanks only for a rating given on this screen, this time.
  const [thanked, setThanked] = useState(false);
  const canRate =
    t?.state === "SERVED" && t.rating?.rateUntil != null && !t.rating.given;

  let phase: RatePhase = "none";
  if (thanked) phase = "thanks";
  else if (canRate && !skipped) phase = "ask";

  return {
    phase,
    experience,
    service,
    setExperience,
    setService,
    submitting: rate.isPending,
    skip: () => setSkipped(true),
    submit: () => {
      if (experience < 1 || service < 1) return;
      rate.mutate(
        { experience, service },
        {
          onSuccess: () => setThanked(true),
          onError: (e) => showErrorToast("Couldn't send your rating", e),
        },
      );
    },
  };
}

function clampStars(n: number): number {
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 0;
}

/** The star rows under "You've been seen". */
export function RateAsk({ r, place }: { r: RateVisit; place: string }) {
  return (
    <View style={styles.ask}>
      <View style={styles.question}>
        <ThemedText type="title" accessibilityRole="header">
          {`How was your visit to ${place}?`}
        </ThemedText>
        <StarRow
          value={r.experience}
          onChange={r.setExperience}
          label="Your visit"
        />
      </View>
      {r.experience > 0 ? (
        <View style={styles.question}>
          <ThemedText type="title" accessibilityRole="header">
            And the service?
          </ThemedText>
          <StarRow
            value={r.service}
            onChange={r.setService}
            label="The service"
          />
        </View>
      ) : null}
    </View>
  );
}

/** After Submit: one calm line. */
export function RateThanks() {
  return (
    <View style={styles.thanks} accessibilityLiveRegion="polite">
      <NoteRow
        icon="check"
        tone="surfaceLow"
        title="Thanks for rating your visit"
        message="Your stars help people choose where to go."
      />
    </View>
  );
}

/** The pinned bar while asking: Skip (text) and Submit (ink). */
export function RateBar({ r }: { r: RateVisit }) {
  const ready = r.experience > 0 && r.service > 0;
  return (
    <View style={styles.bar}>
      <Button
        title="Skip"
        variant="link"
        size="large"
        onPress={r.skip}
        accessibilityLabel="Skip rating"
      />
      <Button
        title="Submit"
        size="large"
        disabled={!ready}
        loading={r.submitting}
        needsNetwork
        onPress={r.submit}
        accessibilityLabel="Submit rating"
        style={styles.flex}
      />
    </View>
  );
}

/** The muted line above the bar: why Submit waits. */
export function rateHint(r: RateVisit): string | undefined {
  if (r.phase !== "ask") return undefined;
  if (r.experience === 0) return "Tap a star to rate, or skip";
  if (r.service === 0) return "Tap a star for the service too";
  return undefined;
}

const styles = StyleSheet.create({
  ask: { gap: Spacing.three, marginTop: Spacing.four },
  question: { gap: Spacing.one },
  thanks: { marginTop: Spacing.four },
  bar: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  flex: { flex: 1 },
});
