import {
  type BusinessCategory,
  CreateQueueBody,
  QUEUE_SETTINGS_DEFAULTS,
  type QueueView,
} from "@qpeer/shared";
import {
  type Href,
  Stack,
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { type ReactNode, useCallback, useState } from "react";
import { BackHandler, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  Button,
  Chip,
  ErrorState,
  Icon,
  IconButton,
  LoadingState,
  Screen,
  StepHeader,
  SummaryRow,
  SummaryRows,
  TextField,
} from "@/components/ui";
import { Elevation, Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
  ApiError,
  useBusiness,
  useConsoleCommand,
  useCreateQueue,
} from "@/lib/api";
import { errorText } from "@/lib/error-messages";
import { apiFieldErrors } from "@/lib/form";
import { categoryIcon } from "@/lib/format";
import { useOffline } from "@/lib/network";
import { usePaymentsEnabled } from "@/lib/payments-switch";
import { formatMinutes } from "@/lib/queue-format";
import { useStored } from "@/lib/storage";
import {
  type JoinDraft,
  JoinOptions,
  joinErrors,
  joinPatch,
  keepRupees,
  minutesGuess,
  nameSuggestions,
  parseRupees,
  rupeesText,
  TimeOptions,
} from "@/screens/queue-setup-parts";

const D = QUEUE_SETTINGS_DEFAULTS;
const NAME_MAX = 40;

type Step = 1 | 2 | 3 | "ready";

/**
 * BIZ-10 new queue (guide §4.3, `new-queue.html`): three questions, one per
 * screen (the name, the time per person, how people get a place), then
 * "OPD is ready" with Open queue now. The queue and its settings are made
 * in one request, so there is never a half-made queue; a failure keeps
 * every choice and says what to do.
 */
export default function NewQueueScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const business = useBusiness(id);

  if (!business.data) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "New queue" }} />
        {business.isError ? (
          <ErrorState
            title="Could not load your business"
            error={business.error}
            onRetry={() => business.refetch()}
            retrying={business.isFetching}
          />
        ) : (
          <LoadingState />
        )}
      </Screen>
    );
  }
  const b = business.data;
  return (
    <NewQueueFlow
      businessId={id}
      businessName={b.name}
      category={b.category}
      onMap={
        b.location === null || b.status !== "active"
          ? "no_pin"
          : b.verification === "pending" || b.verification === "rejected"
            ? "awaiting_approval"
            : "listed"
      }
    />
  );
}

/**
 * Where a new queue's business stands: on the map, waiting for the admin's
 * approval (pilot: joins by QR only), or without a pin (or deactivated).
 */
type MapState = "listed" | "awaiting_approval" | "no_pin";

function NewQueueFlow({
  businessId,
  businessName,
  category,
  onMap,
}: {
  businessId: string;
  businessName: string;
  category: BusinessCategory;
  onMap: MapState;
}) {
  const router = useRouter();
  const offline = useOffline();
  const payments = usePaymentsEnabled();
  const create = useCreateQueue(businessId);
  const [step, setStep] = useState<Step>(1);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [minutes, setMinutes] = useState(() => minutesGuess(category));
  const [counters, setCounters] = useState<number>(D.counters);
  const [join, setJoin] = useState<JoinDraft>({
    joinRadiusM: D.joinRadiusM,
    reservationsEnabled: D.reservationsEnabled,
    reservationFee: rupeesText(D.reservationFeePaise),
    priorityEnabled: D.priorityEnabled,
    priorityFee: rupeesText(D.priorityFeePaise),
  });
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [created, setCreated] = useState<QueueView | null>(null);

  // Back walks back through the steps; on step 1 and the ready screen it
  // leaves (guide §5: ✕ there, Back elsewhere).
  const back = useCallback(() => {
    if (step === 2 || step === 3) {
      setStep(step === 3 ? 2 : 1);
      return true;
    }
    return false;
  }, [step]);
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", back);
      return () => sub.remove();
    }, [back]),
  );

  const allErrors = joinErrors(join);
  // A price that is still empty is not wrong until Create is tapped.
  const shownErrors = {
    reservationFee:
      tried || join.reservationFee.trim() !== ""
        ? allErrors.reservationFee
        : undefined,
    priorityFee:
      tried || join.priorityFee.trim() !== ""
        ? allErrors.priorityFee
        : undefined,
  };
  const joinOk = !allErrors.reservationFee && !allErrors.priorityFee;

  const toStep2 = () => {
    const trimmed = name.trim();
    if (!CreateQueueBody.shape.name.safeParse(trimmed).success) {
      setNameError("Give the queue a name, such as one of these.");
      return;
    }
    setNameError(null);
    setStep(2);
  };

  const submit = async () => {
    setTried(true);
    setFailure(null);
    if (!joinOk) return;
    try {
      const q = await create.mutateAsync({
        name: name.trim(),
        settings: {
          ...joinPatch(join),
          // Pilot: with payments off the paid ways start off; the owner
          // turns them on in the queue settings once payments come.
          ...(payments
            ? {}
            : { reservationsEnabled: false, priorityEnabled: false }),
          serviceMinutesHint: minutes,
          counters,
        },
      });
      setCreated(q);
      setStep("ready");
    } catch (e) {
      const fields = e instanceof ApiError ? apiFieldErrors(e.issues) : {};
      if (fields.name) {
        setNameError(fields.name);
        setStep(1);
        return;
      }
      setFailure(
        e instanceof ApiError && e.code === "conflict"
          ? `${errorText(e)} Archive a queue you no longer use, then try again.`
          : `${errorText(e)} Your choices are kept: try again${offline ? " when you're online" : ""}.`,
      );
    }
  };

  const headerLeft = (icon: "close" | "arrow_back", label: string) => () => (
    <IconButton
      icon={icon}
      accessibilityLabel={label}
      color="onSurface"
      onPress={() => {
        if (!back()) router.back();
      }}
    />
  );

  if (step === "ready" && created) {
    return (
      <ReadyView
        queue={created}
        onMap={onMap}
        headerLeft={headerLeft("close", "Close")}
        minutes={minutes}
        counters={counters}
        join={join}
      />
    );
  }

  const suggestions = nameSuggestions(category);
  const current = name.trim();

  let body: ReactNode;
  let bar: ReactNode;
  if (step === 1) {
    body = (
      <>
        <StepHeader
          step={1}
          question="What is this queue for?"
          sub="Customers see this name on the map and on their ticket."
        />
        <TextField
          label="Queue name"
          value={name}
          onChangeText={(v) => {
            setName(v);
            if (nameError && v.trim()) setNameError(null);
          }}
          maxLength={NAME_MAX}
          autoCapitalize="words"
          returnKeyType="next"
          onSubmitEditing={toStep2}
          error={nameError}
        />
        <View style={styles.group}>
          <ThemedText type="small" themeColor="muted">
            {suggestions.label}
          </ThemedText>
          <View style={styles.chips}>
            {suggestions.names.map((n) => (
              <Chip
                key={n}
                label={n}
                selected={current === n}
                onPress={() => {
                  setName(n);
                  setNameError(null);
                }}
              />
            ))}
          </View>
        </View>
        <View style={styles.grow} />
        <Preview
          businessName={businessName}
          queueName={current || "Your queue"}
          category={category}
        />
      </>
    );
    bar = (
      <Button title="Next: time per person" size="large" onPress={toStep2} />
    );
  } else if (step === 2) {
    body = (
      <>
        <StepHeader
          step={2}
          question="How long does one person take?"
          sub="A guess is fine. QPeer uses it for wait times until it has learned your real pace."
        />
        <TimeOptions
          minutes={minutes}
          counters={counters}
          onMinutes={setMinutes}
          onCounters={setCounters}
        />
      </>
    );
    bar = (
      <Button
        title="Next: how people join"
        size="large"
        onPress={() => setStep(3)}
      />
    );
  } else {
    body = (
      <>
        <StepHeader step={3} question="How can people get a place?" />
        <JoinOptions
          draft={join}
          onChange={(d) => {
            setJoin(d);
            setFailure(null);
          }}
          errors={shownErrors}
          category={category}
        />
        <View style={styles.grow} />
        {failure ? (
          <View style={styles.failure} accessibilityLiveRegion="polite">
            <Icon name="error" size={18} color="error" />
            <ThemedText type="small" themeColor="error" style={styles.flex}>
              {failure}
            </ThemedText>
          </View>
        ) : (
          <ThemedText type="small" themeColor="muted" style={styles.centre}>
            You can change all of this later.
          </ThemedText>
        )}
      </>
    );
    bar = (
      <Button
        title="Create queue"
        size="large"
        loading={create.isPending}
        disabled={tried && !joinOk}
        needsNetwork
        onPress={() => void submit()}
      />
    );
  }

  return (
    <Screen bottomBar={bar} contentStyle={styles.content}>
      <Stack.Screen
        options={{
          title: "New queue",
          headerLeft:
            step === 1
              ? headerLeft("close", "Close")
              : headerLeft("arrow_back", "Back"),
        }}
      />
      {body}
    </Screen>
  );
}

/** "What customers will see": the queue as a map pin, not open yet. */
function Preview({
  businessName,
  queueName,
  category,
}: {
  businessName: string;
  queueName: string;
  category: BusinessCategory;
}) {
  const theme = useTheme();
  return (
    <View
      style={[styles.preview, { backgroundColor: theme.surfaceLow }]}
      accessible
      accessibilityLabel={`What customers will see: ${businessName} · ${queueName}. Not open yet.`}
    >
      <ThemedText type="overline" themeColor="muted">
        What customers will see
      </ThemedText>
      <View
        style={[
          styles.pin,
          { backgroundColor: theme.surface, boxShadow: Elevation.pin },
        ]}
      >
        <View style={[styles.pinDot, { backgroundColor: theme.you }]}>
          <Icon name={categoryIcon(category)} size={18} color="onYou" />
        </View>
        <View style={styles.flex}>
          <ThemedText type="bodyStrong" numberOfLines={1}>
            {`${businessName} · ${queueName}`}
          </ThemedText>
          <ThemedText type="small" themeColor="muted">
            Not open yet · you open it from the Queue tab
          </ThemedText>
        </View>
      </View>
    </View>
  );
}

/**
 * "OPD is ready" (new-queue render 5): the named result, what was set in
 * plain words (each with Edit), the hidden rules named with their
 * defaults, and the one next step: Open queue now (green, it means go).
 */
function ReadyView({
  queue,
  onMap,
  headerLeft,
  minutes,
  counters,
  join,
}: {
  queue: QueueView;
  onMap: MapState;
  headerLeft: () => ReactNode;
  minutes: number;
  counters: number;
  join: JoinDraft;
}) {
  const router = useRouter();
  const theme = useTheme();
  const payments = usePaymentsEnabled();
  const consoleQueue = useStored("consoleQueue");
  const open = useConsoleCommand(queue.id);
  const [failure, setFailure] = useState<string | null>(null);
  const s = queue.settings;
  const resFee = s?.reservationFeePaise ?? parseRupees(join.reservationFee);
  const passFee = s?.priorityFeePaise ?? parseRupees(join.priorityFee);
  const reservations = s?.reservationsEnabled ?? join.reservationsEnabled;
  const priority = s?.priorityEnabled ?? join.priorityEnabled;
  const grace = s?.graceMinutes ?? D.graceMinutes;
  const edit = () =>
    router.replace({ pathname: "/queue/[id]", params: { id: queue.id } });

  const openNow = async () => {
    setFailure(null);
    try {
      await open.mutateAsync({ kind: "queue", action: "open" });
      consoleQueue.set(queue.id);
      if (router.canDismiss()) router.dismissAll();
      router.navigate("/queue" as Href);
    } catch (e) {
      setFailure(
        `${errorText(e)} ${queue.name} is saved: open it from the Queue tab when you're ready.`,
      );
    }
  };

  return (
    <Screen
      contentStyle={styles.content}
      bottomBar={
        <View style={styles.barRow}>
          <Button
            title="QR code"
            icon="qr_code_2"
            variant="outlined"
            size="large"
            onPress={() =>
              router.push({
                pathname: "/queue/[id]/qr",
                params: { id: queue.id },
              })
            }
          />
          <Button
            title="Open queue now"
            variant="green"
            size="large"
            loading={open.isPending}
            needsNetwork
            onPress={() => void openNow()}
            style={styles.flex}
          />
        </View>
      }
    >
      <Stack.Screen options={{ title: "", headerLeft }} />
      <View style={[styles.tick, { backgroundColor: theme.you }]}>
        <Icon name="check" size={36} color="onYou" />
      </View>
      <View style={styles.group}>
        <ThemedText type="question" accessibilityRole="header">
          {`${queue.name} is ready`}
        </ThemedText>
        <ThemedText type="body" themeColor="muted">
          {onMap === "listed"
            ? "Customers can find it on the map now. Open it when you start seeing people."
            : onMap === "awaiting_approval"
              ? "Customers can join by scanning your QR code. Open it when you start seeing people."
              : "Customers can find it once your business has a pin on the map. Open it when you start seeing people."}
        </ThemedText>
      </View>
      <SummaryRows>
        <SummaryRow
          icon="directions_walk"
          value="Walk in, free"
          rest={`within ${s?.joinRadiusM ?? join.joinRadiusM} m`}
          onEdit={edit}
          editLabel="Edit how people walk in"
        />
        {payments ? (
          <SummaryRow
            icon="home"
            value="Reserve from home"
            rest={
              reservations && resFee !== null
                ? `₹${rupeesText(resFee)}, you keep ${keepRupees(resFee)}`
                : "off"
            }
            onEdit={edit}
            editLabel="Edit reserve from home"
          />
        ) : null}
        {payments && priority && passFee !== null ? (
          <SummaryRow
            icon="bolt"
            value="Priority Pass"
            rest={`₹${rupeesText(passFee)}, you keep ${keepRupees(passFee)}`}
            onEdit={edit}
            editLabel="Edit the Priority Pass"
          />
        ) : null}
        <SummaryRow
          icon="schedule"
          value={`About ${formatMinutes(s?.serviceMinutesHint ?? minutes)}`}
          rest={`per person · ${(s?.counters ?? counters) === 1 ? "1 counter" : `${s?.counters ?? counters} counters`}`}
          onEdit={edit}
          editLabel="Edit time per person"
        />
        <SummaryRow
          icon="tune"
          value="Fair-play rules"
          rest={`${grace} min to arrive when called, one rejoin if late`}
          onEdit={edit}
          editLabel="Edit the fair-play rules"
        />
      </SummaryRows>
      {failure ? (
        <View style={styles.failure} accessibilityLiveRegion="polite">
          <Icon name="error" size={18} color="error" />
          <ThemedText type="small" themeColor="error" style={styles.flex}>
            {failure}
          </ThemedText>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  // Question screens use the 20 dp side margin (guide §2).
  content: {
    flexGrow: 1,
    paddingLeft: Spacing.side,
    paddingRight: Spacing.side,
    gap: Spacing.four,
  },
  group: { gap: Spacing.two },
  chips: { flexDirection: "row", flexWrap: "wrap", columnGap: Spacing.two },
  grow: { flexGrow: 1 },
  centre: { textAlign: "center" },
  preview: {
    borderRadius: Radius.panel,
    padding: Spacing.three,
    gap: Spacing.twoHalf,
  },
  pin: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    alignSelf: "flex-start",
    maxWidth: "100%",
    borderRadius: Radius.full,
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: Spacing.three,
  },
  pinDot: {
    width: 30,
    height: 30,
    borderRadius: Radius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  tick: {
    width: 64,
    height: 64,
    borderRadius: Radius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  failure: { flexDirection: "row", gap: Spacing.two, alignItems: "flex-start" },
  barRow: { flexDirection: "row", gap: Spacing.twoHalf },
  flex: { flex: 1, minWidth: 0 },
});
