import { CHECK_CODE_LENGTH } from "@qpeer/shared";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  TextField,
} from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { ApiError, useClaimTicket, useQueue } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { rateLimitText } from "@/lib/error-messages";
import { askForAlertsAfterJoin } from "@/lib/push";
import { showErrorToast, showToast } from "@/lib/toast";

/** What went wrong: under the code field, or under the whole form. */
type Problem = { field: "code" | "form"; text: string };

/** Plain words for a refused claim (EXT-01), with the way out. */
function problemOf(e: unknown): Problem | null {
  if (!(e instanceof ApiError)) return null;
  const d = (e.details ?? {}) as { triesLeft?: number };
  switch (e.code) {
    case "not_found": {
      const left =
        typeof d.triesLeft === "number"
          ? ` ${d.triesLeft} ${d.triesLeft === 1 ? "try" : "tries"} left.`
          : "";
      return {
        field: "code",
        text: `No ticket has that code. Check the slip.${left}`,
      };
    }
    case "conflict":
      return {
        field: "form",
        text: "Two tickets have this code. Show your slip at the counter.",
      };
    case "rate_limited":
      return { field: "code", text: rateLimitText(e.details) };
    case "already_claimed":
      return {
        field: "form",
        text: "This ticket is already on a phone. If it isn't yours, ask at the counter.",
      };
    case "invalid_state":
      return {
        field: "form",
        text: "This ticket has ended. Ask at the counter for a new one.",
      };
    case "already_in_queue":
      return {
        field: "form",
        text: "You already have a ticket in this queue.",
      };
    case "queue_closed":
      return { field: "form", text: "This queue is closed right now." };
    default:
      return null;
  }
}

/**
 * EXT-01 claim code (owner decisions 2026-12-06, mockup step6-10): a person
 * staff added holds a slip with a 4-letter code. After scanning the queue's
 * QR (or from its page) they type the code alone and the ticket becomes
 * theirs: same place, alerts on. Guests sign in first, as for a Priority
 * Pass.
 */
export default function ClaimScreen() {
  const { queueId } = useLocalSearchParams<{ queueId: string }>();
  const id = queueId ?? "";
  const router = useRouter();
  const { user } = useAuth();
  const queue = useQueue(id);
  const claim = useClaimTicket(id);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);

  const ready = code.trim().length === CHECK_CODE_LENGTH;

  const submit = () => {
    setProblem(null);
    claim.mutate(
      { checkCode: code.trim() },
      {
        onSuccess: async (r) => {
          // The code field still has focus; close the keyboard so the ticket
          // opens full screen.
          Keyboard.dismiss();
          showToast({
            title: `Ticket #${r.token.label} is on this phone`,
            message: "We'll alert you when it's your turn.",
            tone: "success",
          });
          // ALR-01, as after a join: without alerts there is no push token,
          // so no "your turn" alert and no hands-free Bluetooth check-in.
          if (user) await askForAlertsAfterJoin(user.uid, r.token.id);
          router.replace({
            pathname: "/token/[id]",
            params: { id: r.token.id },
          });
        },
        onError: (e) => {
          const p = problemOf(e);
          if (p) setProblem(p);
          else showErrorToast("Couldn't put the ticket on this phone", e);
        },
      },
    );
  };

  if (!user || user.isAnonymous) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "" }} />
        <EmptyState
          icon="login"
          title="Sign in to put your ticket here"
          message="The ticket becomes yours, so it needs an account. Your place in the line is kept meanwhile."
          action={
            <Button
              title="Sign in"
              icon="login"
              onPress={() => router.push("/sign-in")}
            />
          }
        />
      </Screen>
    );
  }

  if (!queue.data) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "" }} />
        {queue.isError ? (
          <ErrorState
            title="Could not load this queue"
            error={queue.error}
            onRetry={() => void queue.refetch()}
            retrying={queue.isFetching}
          />
        ) : (
          <LoadingState />
        )}
      </Screen>
    );
  }

  const q = queue.data;
  return (
    <Screen
      bottomBar={
        <Button
          title="Put ticket on this phone"
          size="large"
          disabled={!ready}
          loading={claim.isPending}
          needsNetwork
          onPress={submit}
        />
      }
      bottomHint={ready ? undefined : "Type the 4-letter code first."}
      contentStyle={styles.content}
    >
      <Stack.Screen options={{ title: "" }} />
      <View style={styles.head}>
        <ThemedText type="overline" themeColor="muted">
          {`${q.business.name} · ${q.queue.name}`}
        </ThemedText>
        <ThemedText type="question" accessibilityRole="header">
          Put your ticket on this phone
        </ThemedText>
        <ThemedText type="body" themeColor="muted">
          Type the code from the slip staff gave you. You keep your place, and
          we alert you when it's your turn.
        </ThemedText>
      </View>
      <TextField
        label="Code on your slip"
        placeholder="4 letters, e.g. K7P2"
        value={code}
        onChangeText={(v) => {
          setCode(v.toUpperCase());
          setProblem(null);
        }}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        autoFocus
        maxLength={CHECK_CODE_LENGTH}
        returnKeyType="done"
        onSubmitEditing={() => {
          if (ready) submit();
        }}
        error={problem?.field === "code" ? problem.text : null}
      />
      {problem?.field === "form" ? (
        <ThemedText
          type="body"
          themeColor="error"
          accessibilityLiveRegion="polite"
        >
          {problem.text}
        </ThemedText>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingLeft: Spacing.side,
    paddingRight: Spacing.side,
    gap: Spacing.four,
  },
  head: { gap: Spacing.one },
});
