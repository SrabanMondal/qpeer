import {
  ADD_PERSON_NAME_MAX,
  type AddPersonResponse,
  type CloseSummary,
  type TokenView,
} from "@qpeer/shared";
import { useState } from "react";
import {
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  Button,
  Icon,
  type IconName,
  ListItem,
  Sheet,
  TextField,
  TimeText,
} from "@/components/ui";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useAddPerson } from "@/lib/api";
import { errorText } from "@/lib/error-messages";
import { useOffline } from "@/lib/network";
import { formatClock } from "@/lib/queue-format";
import { shownLabel } from "@/screens/console-parts";

/**
 * ⋮ → Add a person (2026-12-01): staff add someone without a phone at the
 * end of the line, with an optional name. The answer is the new number and
 * its check code, big, to write down for them.
 */
export function AddPersonSheet({
  visible,
  queueId,
  onClose,
}: {
  visible: boolean;
  queueId: string;
  onClose: () => void;
}) {
  // A fresh form each time the sheet opens.
  const [round, setRound] = useState(0);
  return (
    <Sheet
      visible={visible}
      onDismiss={() => {
        onClose();
        setRound((r) => r + 1);
      }}
    >
      <AddPersonForm
        key={round}
        queueId={queueId}
        onDone={() => {
          onClose();
          setRound((r) => r + 1);
        }}
        onAnother={() => setRound((r) => r + 1)}
      />
    </Sheet>
  );
}

function AddPersonForm({
  queueId,
  onDone,
  onAnother,
}: {
  queueId: string;
  onDone: () => void;
  onAnother: () => void;
}) {
  const offline = useOffline();
  const add = useAddPerson(queueId);
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [added, setAdded] = useState<AddPersonResponse | null>(null);

  const submit = async () => {
    setFailure(null);
    try {
      setAdded(await add.mutateAsync({ name: name.trim() || undefined }));
    } catch (e) {
      setFailure(errorText(e));
    }
  };

  if (added)
    return (
      <AddedTicket
        token={added.token}
        name={name.trim()}
        likelyAt={likelyTurn(added)}
        onDone={onDone}
        onAnother={onAnother}
      />
    );

  return (
    <View style={styles.form}>
      <ThemedText type="question" accessibilityRole="header">
        Add a person
      </ThemedText>
      <ThemedText type="body" themeColor="muted">
        For someone without a phone. They join at the end of the line and get a
        number to keep.
      </ThemedText>
      <TextField
        label="Their name (optional)"
        value={name}
        onChangeText={setName}
        maxLength={ADD_PERSON_NAME_MAX}
        autoCapitalize="words"
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
        error={failure}
        hint="Only your staff see it, in the console."
      />
      <Button
        title="Add to the line"
        size="large"
        icon="person_add"
        loading={add.isPending}
        needsNetwork
        disabled={offline}
        onPress={() => void submit()}
      />
    </View>
  );
}

/**
 * When the new person's turn is likely (epoch ms): the middle of their
 * ticket's estimate, else of the console's "joining now" wait; null when
 * neither is known.
 */
function likelyTurn({ token, console: c }: AddPersonResponse): number | null {
  if (token.etaLowMs !== null && token.etaHighMs !== null) {
    return (token.etaLowMs + token.etaHighMs) / 2;
  }
  if (c.eta.waitLowMs !== null && c.eta.waitHighMs !== null) {
    return c.updatedAt + (c.eta.waitLowMs + c.eta.waitHighMs) / 2;
  }
  return null;
}

/**
 * The new ticket, big: the name entered, the number and the check code to
 * write down, and when their turn is likely ("Likely about 1:15 PM").
 */
function AddedTicket({
  token,
  name,
  likelyAt,
  onDone,
  onAnother,
}: {
  token: TokenView;
  name: string;
  likelyAt: number | null;
  onDone: () => void;
  onAnother: () => void;
}) {
  const theme = useTheme();
  const before = token.peopleAhead;
  return (
    <View style={styles.form}>
      <View style={styles.addedHead}>
        <ThemedText type="overline" themeColor="muted">
          Added to the line
        </ThemedText>
        {name ? (
          <ThemedText type="title" accessibilityRole="header">
            {name}
          </ThemedText>
        ) : null}
      </View>
      <View
        style={[styles.stub, { borderColor: theme.onSurface }]}
        accessible
        accessibilityLabel={`Ticket ${shownLabel(token.label)}. Check code ${token.checkCode?.split("").join(" ") ?? "none"}.`}
      >
        <ThemedText type="heroNumber">{shownLabel(token.label)}</ThemedText>
        {token.checkCode ? (
          <View style={styles.code}>
            <ThemedText type="overline" themeColor="muted">
              Check code
            </ThemedText>
            <ThemedText type="hero" style={styles.codeText}>
              {token.checkCode}
            </ThemedText>
          </View>
        ) : null}
      </View>
      {/* Nobody before them: they are next, not "likely about" a time. */}
      {before === 0 ? (
        <ThemedText type="bodyStrong">Next up</ThemedText>
      ) : likelyAt !== null ? (
        <TimeText type="bodyStrong">{`Likely about ${formatClock(likelyAt)}`}</TimeText>
      ) : null}
      <ThemedText type="bodyStrong">Write this down for them.</ThemedText>
      <ThemedText type="body" themeColor="muted">
        {`${before === 0 ? "" : before === 1 ? "1 person is before them. " : `${before} people are before them. `}With the code they can put the ticket on their phone: scan the queue QR in QPeer and type it. If they miss their turn, the number and the code let you put them back in line.`}
      </ThemedText>
      <Button title="Done" size="large" onPress={onDone} />
      <Button title="Add another person" variant="link" onPress={onAnother} />
    </View>
  );
}

/**
 * ⋮ → Close for the day (console-6): before anything happens it lists what
 * will happen, in numbers. A sheet (the native alert cannot lay out these
 * lines); "Keep open" and Back leave everything as it is.
 */
export function CloseDaySheet({
  visible,
  queueName,
  summary,
  busy,
  onClose,
  onConfirm,
}: {
  visible: boolean;
  queueName: string;
  summary: CloseSummary;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { ending, kept, paidRefunded, booked } = summary;
  const tickets = (n: number) => (n === 1 ? "1 ticket" : `${n} tickets`);
  const lines: { icon: IconName; strong: string; rest: string }[] = [];
  if (ending > 0) {
    lines.push({
      icon: "confirmation_number",
      strong: tickets(ending),
      rest: `${ending === 1 ? "is" : "are"} still active. They end, and those customers are told the queue closed.`,
    });
  } else {
    lines.push({
      icon: "confirmation_number",
      strong: "No tickets",
      rest: "are active. Nobody can join until you open again.",
    });
  }
  if (paidRefunded > 0) {
    lines.push({
      icon: "currency_rupee",
      strong: String(paidRefunded),
      rest: `of them ${paidRefunded === 1 ? "is" : "are"} paid. ${paidRefunded === 1 ? "It is" : "They are"} refunded in full, automatically.`,
    });
  }
  if (kept > 0) {
    lines.push({
      icon: "bookmark",
      strong: tickets(kept),
      rest: `${kept === 1 ? "is" : "are"} valid beyond today. ${kept === 1 ? "It is" : "They are"} kept and served first next time.`,
    });
  }
  if (booked > 0) {
    lines.push({
      icon: "bolt",
      strong: booked === 1 ? "1 Priority Pass" : `${booked} Priority Passes`,
      rest: "not checked in yet stay valid.",
    });
  }
  lines.push({
    icon: "info",
    strong: "Numbers start again at 1",
    rest: "when you open next time.",
  });
  return (
    <Sheet visible={visible} onDismiss={onClose}>
      <View style={styles.form}>
        <ThemedText type="question" accessibilityRole="header">
          {`Close ${queueName} for the day?`}
        </ThemedText>
        <View style={styles.lines}>
          {lines.map((l) => (
            <View key={l.icon} style={styles.line}>
              <View style={styles.lineIcon}>
                <Icon name={l.icon} size={LINE_ICON} color="muted" />
              </View>
              <ThemedText type="body">
                <ThemedText type="bodyStrong">{l.strong}</ThemedText>
                {` ${l.rest}`}
              </ThemedText>
            </View>
          ))}
        </View>
        <View style={styles.buttons}>
          <Button
            title="Keep open"
            variant="outlined"
            size="large"
            onPress={onClose}
            style={styles.flex}
          />
          <Button
            title="Close queue"
            variant="danger-soft"
            size="large"
            loading={busy}
            needsNetwork
            onPress={onConfirm}
            style={styles.flex}
          />
        </View>
      </View>
    </Sheet>
  );
}

/**
 * ⋮ → Switch queue (only with several queues): one row per queue with its
 * state ("Open · 14 waiting", "Paused", "Closed"). A long list scrolls
 * inside the sheet.
 */
export function SwitchQueueSheet({
  visible,
  queues,
  currentId,
  onPick,
  onClose,
}: {
  visible: boolean;
  queues: { id: string; title: string; subtitle: string }[];
  currentId: string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const { height } = useWindowDimensions();
  return (
    <Sheet visible={visible} onDismiss={onClose}>
      <View style={styles.form}>
        <ThemedText type="question" accessibilityRole="header">
          Which queue are you running?
        </ThemedText>
        <ScrollView
          style={{ maxHeight: height * LIST_MAX_SHARE }}
          contentContainerStyle={styles.list}
        >
          {queues.map((q) => (
            <ListItem
              key={q.id}
              icon={q.id === currentId ? "check" : "queue"}
              title={q.title}
              subtitle={q.subtitle}
              accessibilityLabel={`${q.title}${q.id === currentId ? ", current" : ""}`}
              onPress={() => {
                onPick(q.id);
                onClose();
              }}
            />
          ))}
        </ScrollView>
      </View>
    </Sheet>
  );
}

/** The Switch queue list scrolls beyond this share of the screen height. */
const LIST_MAX_SHARE = 0.6;

/** Icon size of the close sheet's lines. */
const LINE_ICON = 20;

const styles = StyleSheet.create({
  form: { gap: Spacing.three },
  stub: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.three,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderRadius: Radius.field,
    paddingHorizontal: Spacing.side,
    paddingVertical: Spacing.three,
  },
  code: { alignItems: "flex-end" },
  codeText: { letterSpacing: 6 },
  lines: { gap: Spacing.twoHalf },
  // A column with the icon in its left padding, not a row: inside the
  // bottom sheet a row's flex child is not bounded by the sheet width and
  // its text ran off the edge (phone review 5). Plain column text wraps.
  line: { paddingLeft: LINE_ICON + Spacing.twoHalf },
  lineIcon: { position: "absolute", left: 0, top: 1 },
  buttons: { flexDirection: "row", gap: Spacing.twoHalf },
  flex: { flex: 1 },
  list: { gap: Spacing.two },
  addedHead: { gap: Spacing.one },
});
