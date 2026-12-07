import {
  type BusinessCategory,
  DEMO_BUSINESS_SHARE_PCT,
  QUEUE_SETTINGS_DEFAULTS,
  QueueSettingsPatch,
  RESERVATION_MIN_FEE_PAISE,
  splitPaise,
} from "@qpeer/shared";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  Chip,
  Icon,
  OptionCard,
  OverflowMenu,
  Segmented,
  Stepper,
} from "@/components/ui";
import {
  DISABLED_ALPHA,
  Radius,
  RIPPLE_ALPHA,
  Spacing,
  Target,
  Type,
  withAlpha,
} from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { formatRupees, paiseToRupeesText } from "@/lib/format";
import { usePaymentsEnabled } from "@/lib/payments-switch";
import { formatMinutes } from "@/lib/queue-format";

const D = QUEUE_SETTINGS_DEFAULTS;

/** Queue names owners of each kind of place often use (step 1 chips). */
const NAME_SUGGESTIONS: Record<BusinessCategory, readonly string[]> = {
  clinic: ["OPD", "Sample collection", "Pharmacy", "Billing", "Vaccination"],
  lab: ["Sample collection", "Reports", "Billing", "X-ray"],
  salon: ["Haircut", "Hair and beard", "Facial", "Walk-ins"],
  service_centre: ["Service desk", "Pickup", "Billing", "Enquiry"],
  bank: ["Cash counter", "Enquiry", "Loans", "Account opening"],
  government: ["Token counter", "Document check", "Enquiry", "Payments"],
  other: ["Counter", "Enquiry", "Billing", "Pickup"],
};

const PLACE_PLURAL: Record<BusinessCategory, string> = {
  clinic: "clinics",
  lab: "labs",
  salon: "salons",
  service_centre: "service centres",
  bank: "banks",
  government: "government offices",
  other: "places like yours",
};

const PLACE: Record<BusinessCategory, string> = {
  clinic: "the clinic",
  lab: "the lab",
  salon: "the salon",
  service_centre: "the service centre",
  bank: "the bank",
  government: "the office",
  other: "your counter",
};

/** A sensible first guess of minutes per person for each kind of place. */
const MINUTES_GUESS: Record<BusinessCategory, number> = {
  clinic: 8,
  lab: 5,
  salon: 20,
  service_centre: 15,
  bank: 10,
  government: 10,
  other: D.serviceMinutesHint,
};

export function nameSuggestions(c: BusinessCategory) {
  return { label: `Common for ${PLACE_PLURAL[c]}`, names: NAME_SUGGESTIONS[c] };
}

export function minutesGuess(c: BusinessCategory): number {
  return MINUTES_GUESS[c];
}

/** Minute presets under the stepper (step 2). */
export const MINUTE_PRESETS = [5, 8, 10, 15, 20, 30] as const;

/** Walk-in radius choices (m), inside the 50–2000 m bounds. */
const RADIUS_PRESETS = [50, 100, 150, 250, 500, 1000, 2000] as const;

const SERVICE_BOUNDS = QueueSettingsPatch.shape.serviceMinutesHint.unwrap();
const COUNTER_BOUNDS = QueueSettingsPatch.shape.counters.unwrap();
const FEE_MAX_PAISE =
  QueueSettingsPatch.shape.reservationFeePaise.unwrap().maxValue ?? 100_000;

/** The people a "last one waits" line counts (new-queue mockup). */
const EXAMPLE_LINE = 10;

/**
 * "1 h 20 min": how long the last of 10 people waits ("With 10 people in
 * line, the last one waits about …"), the consequence of minutes ×
 * counters in words (guide §1).
 */
function lastWait(minutes: number, counters: number): string {
  return formatMinutes((EXAMPLE_LINE * minutes) / Math.max(1, counters));
}

/** "₹14": the owner's share of a fee (the demo split the server uses). */
export function keepRupees(feePaise: number): string {
  return formatRupees(splitPaise(feePaise, DEMO_BUSINESS_SHARE_PCT).business);
}

/** The typed price in paise, or null when it is not a price. */
export function parseRupees(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export function rupeesText(paise: number): string {
  return paiseToRupeesText(paise);
}

/**
 * The error under a price, with its way out (new-queue render 4), or null.
 * `offLabel` names the switch that turns the option off.
 */
export function priceError(text: string, offLabel: string): string | null {
  const paise = parseRupees(text);
  if (paise === null) {
    return `Enter a price in rupees, e.g. 20 or 20.50. Or turn off ${offLabel}.`;
  }
  if (paise < RESERVATION_MIN_FEE_PAISE) {
    return `Online payments need ${formatRupees(RESERVATION_MIN_FEE_PAISE)} or more. Set ${formatRupees(RESERVATION_MIN_FEE_PAISE)} or more, or turn off ${offLabel}.`;
  }
  if (paise > FEE_MAX_PAISE) {
    return `Set ${formatRupees(FEE_MAX_PAISE)} or less, or turn off ${offLabel}.`;
  }
  return null;
}

/** What the three setup choices hold while they are edited. */
export type JoinDraft = {
  joinRadiusM: number;
  reservationsEnabled: boolean;
  /** ₹ as typed. */
  reservationFee: string;
  priorityEnabled: boolean;
  /** ₹ as typed. */
  priorityFee: string;
};

export type JoinErrors = { reservationFee?: string; priorityFee?: string };

export function joinErrors(d: JoinDraft): JoinErrors {
  const e: JoinErrors = {};
  if (d.reservationsEnabled) {
    const m = priceError(d.reservationFee, "Reserve from home");
    if (m) e.reservationFee = m;
  }
  if (d.priorityEnabled) {
    const m = priceError(d.priorityFee, "Priority Pass");
    if (m) e.priorityFee = m;
  }
  return e;
}

/**
 * The settings the join choices save. A price is sent only when it is
 * valid (an option that is off keeps its last good price).
 */
export function joinPatch(d: JoinDraft): QueueSettingsPatch {
  const p: QueueSettingsPatch = {
    joinRadiusM: d.joinRadiusM,
    reservationsEnabled: d.reservationsEnabled,
    priorityEnabled: d.priorityEnabled,
  };
  const res = parseRupees(d.reservationFee);
  if (res !== null && !priceError(d.reservationFee, "")) {
    p.reservationFeePaise = res;
  }
  const pri = parseRupees(d.priorityFee);
  if (pri !== null && !priceError(d.priorityFee, "")) {
    p.priorityFeePaise = pri;
  }
  return p;
}

/**
 * A compact price box ("₹ 20") for an option card's details row; red with
 * a 2 dp border while its price is wrong (the line under it says why).
 */
function PriceField({
  value,
  onChange,
  label,
  error,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  /** Spoken: "Reserve from home price in rupees". */
  label: string;
  error: boolean;
  disabled?: boolean;
}) {
  const theme = useTheme();
  const color = error ? theme.error : theme.onSurface;
  return (
    <View
      style={[
        styles.price,
        { borderColor: color, borderWidth: error ? 2 : 1.5 },
        disabled ? { opacity: DISABLED_ALPHA } : null,
      ]}
    >
      <ThemedText type="title" style={{ color }}>
        ₹
      </ThemedText>
      <TextInput
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        keyboardType="decimal-pad"
        accessibilityLabel={label}
        accessibilityHint={error ? "This price needs a change" : undefined}
        maxLength={7}
        cursorColor={theme.you}
        selectionColor={withAlpha(theme.you, 0.35)}
        style={[styles.priceInput, { color }]}
      />
    </View>
  );
}

/** The red line under a price: what is wrong and the ways out. */
function ErrorLine({ text }: { text: string }) {
  return (
    <View style={styles.errorLine} accessibilityLiveRegion="polite">
      <Icon name="error" size={18} color="error" />
      <ThemedText type="small" themeColor="error" style={styles.flex}>
        {text}
      </ThemedText>
    </View>
  );
}

/** Price box + "You keep ₹14 per booking" (+ the error line). */
function MoneyRow({
  value,
  onChange,
  label,
  error,
  per,
  extra,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  error?: string;
  /** "booking" / "pass". */
  per: string;
  extra?: string;
  disabled?: boolean;
}) {
  const fee = parseRupees(value);
  return (
    <View style={styles.moneyWrap}>
      <View style={styles.money}>
        <PriceField
          value={value}
          onChange={onChange}
          label={label}
          error={Boolean(error)}
          disabled={disabled}
        />
        {error ? null : (
          <ThemedText type="small" themeColor="muted" style={styles.flex}>
            {fee !== null ? "You keep " : ""}
            {fee !== null ? (
              <ThemedText type="smallStrong" themeColor="onSurface">
                {keepRupees(fee)}
              </ThemedText>
            ) : null}
            {fee !== null ? ` per ${per}.` : ""}
            {extra ? `${fee !== null ? " " : ""}${extra}` : ""}
          </ThemedText>
        )}
      </View>
      {error ? <ErrorLine text={error} /> : null}
    </View>
  );
}

/** "150 m ▾": a chip that opens the radius choices. */
function RadiusPicker({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (m: number) => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  const options = [...new Set<number>([...RADIUS_PRESETS, value])].sort(
    (a, b) => a - b,
  );
  return (
    <OverflowMenu
      accessibilityLabel="Walk-in distance"
      disabled={disabled}
      items={options.map((m) => ({
        label: `Within ${m} m`,
        selected: m === value,
        onPress: () => onChange(m),
      }))}
      trigger={(open) => (
        <Pressable
          onPress={open}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={`They must be within ${value} metres. Change`}
          style={styles.chipTarget}
        >
          <View style={[styles.chip, { borderColor: theme.outline }]}>
            <Pressable
              onPress={open}
              disabled={disabled}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
              style={styles.chipInner}
            >
              <ThemedText type="bodyStrong">{`${value} m`}</ThemedText>
              <Icon name="arrow_drop_down" size={20} />
            </Pressable>
          </View>
        </Pressable>
      )}
    />
  );
}

/**
 * Step 3 and the settings' "How people join" (new-queue render 3): walk in
 * (always on, with its distance), reserve from home (switch, price, what
 * the owner keeps) and the Priority Pass (off by default).
 */
export function JoinOptions({
  draft,
  onChange,
  errors,
  category,
  cancelWindowMin = D.cancelWindowMin,
  perRegular = D.priorityPerRegular,
  disabled = false,
}: {
  draft: JoinDraft;
  onChange: (next: JoinDraft) => void;
  errors: JoinErrors;
  category: BusinessCategory;
  cancelWindowMin?: number;
  perRegular?: number;
  disabled?: boolean;
}) {
  const set = (p: Partial<JoinDraft>) => onChange({ ...draft, ...p });
  const passFee = parseRupees(draft.priorityFee);
  // Pilot: while payments are off only walking in is offered.
  const payments = usePaymentsEnabled();
  return (
    <View style={styles.cards}>
      <OptionCard
        icon="directions_walk"
        title="Walk in · free"
        subtitle={`They scan your QR at ${PLACE[category]}.`}
        value
        alwaysOn
      >
        <View style={styles.money}>
          <ThemedText type="small" themeColor="muted" style={styles.flex}>
            They must be within
          </ThemedText>
          <RadiusPicker
            value={draft.joinRadiusM}
            onChange={(m) => set({ joinRadiusM: m })}
            disabled={disabled}
          />
        </View>
      </OptionCard>
      {payments ? (
        <PaidOptions
          draft={draft}
          set={set}
          errors={errors}
          cancelWindowMin={cancelWindowMin}
          perRegular={perRegular}
          passFee={passFee}
          disabled={disabled}
        />
      ) : null}
    </View>
  );
}

/** Reserve from home and the Priority Pass, with their prices. */
function PaidOptions({
  draft,
  set,
  errors,
  cancelWindowMin,
  perRegular,
  passFee,
  disabled,
}: {
  draft: JoinDraft;
  set: (p: Partial<JoinDraft>) => void;
  errors: JoinErrors;
  cancelWindowMin: number;
  perRegular: number;
  passFee: number | null;
  disabled: boolean;
}) {
  return (
    <>
      <OptionCard
        icon="home"
        title="Reserve from home"
        subtitle="They pay to hold a place before they come."
        value={draft.reservationsEnabled}
        onValueChange={(v) => set({ reservationsEnabled: v })}
        disabled={disabled}
      >
        <MoneyRow
          value={draft.reservationFee}
          onChange={(v) => set({ reservationFee: v })}
          label="Reserve from home price in rupees"
          error={errors.reservationFee}
          per="booking"
          extra={`Full refund if cancelled ${cancelWindowMin}+ min before their turn.`}
          disabled={disabled}
        />
      </OptionCard>
      <OptionCard
        icon="bolt"
        title="Priority Pass"
        subtitle={
          draft.priorityEnabled
            ? `They pay to be served sooner: 1 in ${perRegular} calls goes to a pass.`
            : `They pay ${passFee !== null ? formatRupees(passFee) : "a fee"} to be served sooner. Off for now.`
        }
        value={draft.priorityEnabled}
        onValueChange={(v) => set({ priorityEnabled: v })}
        disabled={disabled}
      >
        <MoneyRow
          value={draft.priorityFee}
          onChange={(v) => set({ priorityFee: v })}
          label="Priority Pass price in rupees"
          error={errors.priorityFee}
          per="pass"
          disabled={disabled}
        />
      </OptionCard>
    </>
  );
}

/** Segmented counters: 1–4, and "5+" with a stepper for 5 or more. */
function CountersChoice({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (n: number) => void;
  disabled?: boolean;
}) {
  const many = value >= 5;
  return (
    <View style={styles.group}>
      <ThemedText type="bodyStrong">
        Counters serving at the same time
      </ThemedText>
      <Segmented
        accessibilityLabel="Counters"
        disabled={disabled}
        options={[
          { value: "1", label: "1" },
          { value: "2", label: "2" },
          { value: "3", label: "3" },
          { value: "4", label: "4" },
          { value: "5", label: "5+" },
        ]}
        value={many ? "5" : String(value)}
        onChange={(v) => onChange(Number(v))}
      />
      {many ? (
        <Stepper
          value={value}
          onChange={onChange}
          min={5}
          max={COUNTER_BOUNDS.maxValue ?? 20}
          label="Counters"
          unit={value === 1 ? "counter" : "counters"}
        />
      ) : null}
    </View>
  );
}

/**
 * Step 2 and the settings' "Time per person": the stepper with presets,
 * the counters, and what that means for someone at the back of the line.
 */
export function TimeOptions({
  minutes,
  counters,
  onMinutes,
  onCounters,
  disabled = false,
}: {
  minutes: number;
  counters: number;
  onMinutes: (m: number) => void;
  onCounters: (n: number) => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={styles.time}>
      <View style={styles.group}>
        <Stepper
          value={minutes}
          onChange={onMinutes}
          min={SERVICE_BOUNDS.minValue ?? 1}
          max={SERVICE_BOUNDS.maxValue ?? 120}
          unit="min"
          spokenUnit="minutes"
          label="Minutes per person"
        />
        <View
          style={styles.chips}
          accessibilityRole="radiogroup"
          accessibilityLabel="Common times"
        >
          {MINUTE_PRESETS.map((m) => (
            <Chip
              key={m}
              label={String(m)}
              role="radio"
              selected={m === minutes}
              disabled={disabled}
              accessibilityLabel={`${m} minutes`}
              onPress={() => onMinutes(m)}
            />
          ))}
        </View>
      </View>
      <CountersChoice
        value={counters}
        onChange={onCounters}
        disabled={disabled}
      />
      <View
        // Neutral: green is only you / done / go (phone review 2026-12-06).
        style={[styles.effect, { backgroundColor: theme.surfaceLow }]}
        accessibilityLiveRegion="polite"
      >
        <Icon name="schedule" size={22} color="muted" />
        <ThemedText type="body" style={styles.flex}>
          With{" "}
          <ThemedText type="bodyStrong">{`${EXAMPLE_LINE} people`}</ThemedText>{" "}
          in line, the last one waits about{" "}
          <ThemedText type="bodyStrong">
            {lastWait(minutes, counters)}
          </ThemedText>
          .
        </ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cards: { gap: Spacing.twoHalf },
  group: { gap: Spacing.twoHalf },
  time: { gap: Spacing.four },
  chips: { flexDirection: "row", flexWrap: "wrap", columnGap: Spacing.two },
  money: { flexDirection: "row", alignItems: "center", gap: Spacing.twoHalf },
  moneyWrap: { gap: Spacing.two },
  price: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.one,
    minHeight: Target.min,
    minWidth: 104,
    borderRadius: Radius.field,
    paddingHorizontal: Spacing.twoHalf,
  },
  priceInput: { ...Type.title, flex: 1, minWidth: 48, paddingVertical: 0 },
  errorLine: {
    flexDirection: "row",
    gap: Spacing.two,
    alignItems: "flex-start",
  },
  chipTarget: { minHeight: Target.min, justifyContent: "center" },
  chip: { borderWidth: 1.5, borderRadius: Radius.full, overflow: "hidden" },
  chipInner: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.half,
    paddingLeft: Spacing.three,
    paddingRight: Spacing.two,
  },
  effect: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Spacing.twoHalf,
    borderRadius: Radius.alert,
    paddingVertical: 14,
    paddingHorizontal: Spacing.three,
  },
  flex: { flex: 1, minWidth: 0 },
});
