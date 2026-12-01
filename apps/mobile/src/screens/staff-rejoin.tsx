import {
  CHECK_CODE_LENGTH,
  type ConsoleToken,
  normalizeCheckCode,
  parseTokenLabel,
} from "@qpeer/shared";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, Sheet, TextField } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { ApiError, useStaffRejoin } from "@/lib/api";
import { errorText } from "@/lib/error-messages";
import { useOffline } from "@/lib/network";
import { showToast } from "@/lib/toast";
import { shownLabel } from "@/screens/console-parts";

type Errors = { label?: string; code?: string };

/** Text for a staff rejoin error (R2: no match → 404; once only → 409). */
export function staffRejoinError(e: unknown, label?: string): string {
  if (e instanceof ApiError) {
    if (e.code === "not_found") {
      return `No missed ticket ${label ? `${shownLabel(label)} ` : ""}has this code. Check the code with the customer, or ask them to scan your QR and join again.`;
    }
    if (e.code === "invalid_state") {
      return "This ticket can't rejoin: it didn't miss its turn, or it already rejoined once. Ask them to scan your QR and join again.";
    }
    if (e.code === "queue_closed") {
      return "The queue is closed. Open it first, then put them back in line.";
    }
  }
  return errorText(e);
}

/**
 * ⋮ → Rejoin a ticket by number (R2 / QUE-29, console-5): a phone died, so
 * staff type the ticket number and the 4-letter check code under it, or
 * scan the ticket instead. Same once-only and place rule as "I'm here";
 * staff never pick the place. Swipe down, Back or the scrim closes it.
 */
export function StaffRejoinSheet({
  visible,
  queueId,
  prefill,
  onClose,
  onScan,
}: {
  visible: boolean;
  queueId: string;
  /** Pre-filled from a missed-turn row; null for a blank form. */
  prefill: ConsoleToken | null;
  onClose: () => void;
  onScan: () => void;
}) {
  return (
    <Sheet visible={visible} onDismiss={onClose}>
      <StaffRejoinForm
        // A fresh form for each row (or the blank form).
        key={prefill?.id ?? "blank"}
        queueId={queueId}
        prefill={prefill}
        onDone={onClose}
        onScan={() => {
          onClose();
          onScan();
        }}
      />
    </Sheet>
  );
}

function StaffRejoinForm({
  queueId,
  prefill,
  onDone,
  onScan,
}: {
  queueId: string;
  prefill: ConsoleToken | null;
  onDone: () => void;
  onScan: () => void;
}) {
  const offline = useOffline();
  const rejoin = useStaffRejoin(queueId);
  const [label, setLabel] = useState(prefill?.label ?? "");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const parsed = parseTokenLabel(label);
  const shown = parsed ? shownLabel(label.trim().toUpperCase()) : null;

  const submit = async () => {
    const next: Errors = {};
    if (!parseTokenLabel(label))
      next.label = "Enter the ticket number, e.g. 14 or P3.";
    if (!normalizeCheckCode(code)) {
      next.code = `Enter the ${CHECK_CODE_LENGTH}-letter check code under the number, e.g. K7P2.`;
    }
    setErrors(next);
    if (next.label || next.code) return;
    const clean = label.trim().toUpperCase();
    try {
      const r = await rejoin.mutateAsync({
        label: clean,
        checkCode: code.trim().toUpperCase(),
      });
      const t = r.token;
      showToast({
        title: `${shownLabel(t.label)} is back in line`,
        message:
          t.state === "WAITING"
            ? `${t.peopleAhead === 1 ? "1 person is" : `${t.peopleAhead} people are`} before them.`
            : undefined,
        tone: "success",
      });
      setLabel("");
      setCode("");
      onDone();
    } catch (e) {
      // The error sits under the field it is about, with the way out.
      setErrors({ code: staffRejoinError(e, clean) });
    }
  };

  return (
    <View style={styles.form}>
      <ThemedText type="question" accessibilityRole="header">
        Which ticket missed its turn?
      </ThemedText>
      <ThemedText type="body" themeColor="muted">
        {`Ask for the number and the ${CHECK_CODE_LENGTH}-letter check code under it. A ticket can rejoin once.`}
      </ThemedText>
      <View style={styles.fields}>
        <View style={styles.number}>
          <TextField
            label="Ticket number"
            value={label}
            onChangeText={(v) => {
              setLabel(v);
              if (errors.label) setErrors({ ...errors, label: undefined });
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={6}
            placeholder="14"
            error={errors.label}
          />
        </View>
        <View style={styles.code}>
          <TextField
            label="Check code"
            value={code}
            onChangeText={(v) => {
              setCode(v);
              if (errors.code) setErrors({ ...errors, code: undefined });
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={8}
            placeholder="K7P2"
            error={errors.code}
          />
        </View>
      </View>
      <Button
        title={shown ? `Put ${shown} back in line` : "Put them back in line"}
        size="large"
        icon="restart_alt"
        loading={rejoin.isPending}
        disabled={offline}
        needsNetwork
        onPress={() => void submit()}
      />
      <View style={styles.centre}>
        <Button
          title="Scan their ticket instead"
          variant="link"
          icon="qr_code_scanner"
          onPress={onScan}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: Spacing.three },
  fields: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.twoHalf },
  number: { flexGrow: 1, flexBasis: 110 },
  code: { flexGrow: 2, flexBasis: 160 },
  centre: { alignItems: "center" },
});
