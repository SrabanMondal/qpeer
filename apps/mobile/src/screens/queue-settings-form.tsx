import {
  type BusinessCategory,
  PRIORITY_VALIDITY_PRESETS_MIN,
  QUEUE_SETTINGS_DEFAULTS,
  type QueueSettings,
  QueueSettingsPatch,
  TICKET_VALIDITY_PRESETS_MIN,
  ticketValidityLabel,
} from "@qpeer/shared";
import {
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useState,
} from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { AppSwitch, Chip, Icon, Stepper } from "@/components/ui";
import { RIPPLE_ALPHA, Spacing, Target } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { ApiError } from "@/lib/api";
import { apiFieldErrors, type FieldErrors } from "@/lib/form";
import { formatMinutes } from "@/lib/queue-format";
import {
  type JoinDraft,
  JoinOptions,
  joinErrors,
  joinPatch,
  parseRupees,
  rupeesText,
  TimeOptions,
} from "@/screens/queue-setup-parts";

const D = QUEUE_SETTINGS_DEFAULTS;

/** The plain number rules edited with a stepper (bounds from the schema). */
type NumberKey =
  | "graceMinutes"
  | "rejoinDelayMin"
  | "cancelWindowMin"
  | "walkinQuotaPct"
  | "maxSize"
  | "triageDailyCap"
  | "priorityPerRegular"
  | "priorityCancelRefundPct"
  | "upgradeMinSavingMin";

function bounds(key: NumberKey | "lateWindowMin" | "priorityDailyCap") {
  const shape = QueueSettingsPatch.shape;
  const num =
    key === "lateWindowMin"
      ? shape.lateWindowMin.unwrap().unwrap()
      : key === "priorityDailyCap"
        ? shape.priorityDailyCap.unwrap().unwrap()
        : shape[key].unwrap();
  return { min: num.minValue ?? 0, max: num.maxValue ?? 0 };
}

/** Everything the settings screen edits, as values (prices as typed). */
type Draft = {
  join: JoinDraft;
  serviceMinutesHint: number;
  counters: number;
  graceMinutes: number;
  rejoinDelayMin: number;
  lateWindowMin: number | null;
  ticketValidityMin: number;
  cancelWindowMin: number;
  walkinQuotaPct: number;
  maxSize: number;
  triageDailyCap: number;
  priorityPerRegular: number;
  priorityDailyCap: number | null;
  priorityValidityMin: number;
  priorityCancelRefundPct: number;
  upgradeMinSavingMin: number;
};

function draftOf(s: QueueSettings): Draft {
  return {
    join: {
      joinRadiusM: s.joinRadiusM,
      reservationsEnabled: s.reservationsEnabled,
      reservationFee: rupeesText(s.reservationFeePaise),
      priorityEnabled: s.priorityEnabled,
      priorityFee: rupeesText(s.priorityFeePaise),
    },
    serviceMinutesHint: s.serviceMinutesHint,
    counters: s.counters,
    graceMinutes: s.graceMinutes,
    rejoinDelayMin: s.rejoinDelayMin,
    lateWindowMin: s.lateWindowMin,
    ticketValidityMin: s.ticketValidityMin,
    cancelWindowMin: s.cancelWindowMin,
    walkinQuotaPct: s.walkinQuotaPct,
    maxSize: s.maxSize,
    triageDailyCap: s.triageDailyCap,
    priorityPerRegular: s.priorityPerRegular,
    priorityDailyCap: s.priorityDailyCap,
    priorityValidityMin: s.priorityValidityMin,
    priorityCancelRefundPct: s.priorityCancelRefundPct,
    upgradeMinSavingMin: s.upgradeMinSavingMin,
  };
}

/**
 * The settings a save sends. The Priority Pass details go only while the
 * lane is on (off keeps them for next time); a price goes only when valid.
 */
function patchOf(d: Draft): QueueSettingsPatch {
  const p: QueueSettingsPatch = {
    ...joinPatch(d.join),
    serviceMinutesHint: d.serviceMinutesHint,
    counters: d.counters,
    graceMinutes: d.graceMinutes,
    rejoinDelayMin: d.rejoinDelayMin,
    lateWindowMin: d.lateWindowMin,
    ticketValidityMin: d.ticketValidityMin,
    cancelWindowMin: d.cancelWindowMin,
    walkinQuotaPct: d.walkinQuotaPct,
    maxSize: d.maxSize,
    triageDailyCap: d.triageDailyCap,
  };
  if (d.join.priorityEnabled) {
    p.priorityPerRegular = d.priorityPerRegular;
    p.priorityDailyCap = d.priorityDailyCap;
    p.priorityValidityMin = d.priorityValidityMin;
    p.priorityCancelRefundPct = d.priorityCancelRefundPct;
    p.upgradeMinSavingMin = d.upgradeMinSavingMin;
  }
  return p;
}

/** True when the draft differs from what is saved. */
function isDirty(d: Draft, s: QueueSettings): boolean {
  const p = patchOf(d);
  // A price typed wrong is an unsaved change too.
  if (
    d.join.reservationsEnabled &&
    parseRupees(d.join.reservationFee) !== s.reservationFeePaise
  ) {
    return true;
  }
  if (
    d.join.priorityEnabled &&
    parseRupees(d.join.priorityFee) !== s.priorityFeePaise
  ) {
    return true;
  }
  return (Object.keys(p) as (keyof QueueSettingsPatch)[]).some(
    (k) => p[k] !== s[k],
  );
}

/** "Until the end of today", "2 h", "1 day" (0 = end of today, IST). */
function passValidityLabel(minutes: number): string {
  return minutes <= 0 ? "Until the end of today" : ticketValidityLabel(minutes);
}

export type QueueSettingsFormHandle = {
  /**
   * Checks the prices. Returns the settings to send, or null when a price
   * is wrong (its error shows under it).
   */
  read: () => QueueSettingsPatch | null;
  /**
   * Shows the API's field errors (paths "settings.x") under their rows.
   * Returns true when at least one belonged to this form.
   */
  showApiErrors: (e: unknown) => boolean;
};

/**
 * BIZ-12 queue settings (guide §4.3, §4.5): the same option cards and time
 * choices as the new-queue flow, then the rare rules as plain-word rows
 * that show their current value and name their default ("Fair-play rules",
 * "Priority Pass details"); a row opens its stepper or choices in place.
 * The screen saves (one Save in its pinned bar while something changed)
 * through `ref`.
 */
export function QueueSettingsForm({
  settings,
  category,
  disabled,
  onDirtyChange,
  ref,
}: {
  settings: QueueSettings;
  category: BusinessCategory;
  disabled: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  ref?: Ref<QueueSettingsFormHandle>;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(settings));
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [apiErrors, setApiErrors] = useState<FieldErrors>({});
  // After a save the screen passes the new settings: the form follows.
  const [savedFrom, setSavedFrom] = useState(settings);
  if (savedFrom !== settings) {
    setSavedFrom(settings);
    setDraft(draftOf(settings));
    setApiErrors({});
    setTried(false);
  }

  const set = (p: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...p }));
    const keys = Object.keys(p);
    if (keys.some((k) => apiErrors[k])) {
      setApiErrors((e) =>
        Object.fromEntries(
          Object.entries(e).filter(([k]) => !keys.includes(k)),
        ),
      );
    }
  };

  const errors = joinErrors(draft.join);
  const shownJoinErrors = {
    reservationFee:
      tried || draft.join.reservationFee.trim() !== ""
        ? (errors.reservationFee ?? apiErrors.reservationFeePaise)
        : undefined,
    priorityFee:
      tried || draft.join.priorityFee.trim() !== ""
        ? (errors.priorityFee ?? apiErrors.priorityFeePaise)
        : undefined,
  };

  useImperativeHandle(ref, () => ({
    read: () => {
      setTried(true);
      if (errors.reservationFee || errors.priorityFee) return null;
      const parsed = QueueSettingsPatch.safeParse(patchOf(draft));
      return parsed.success ? parsed.data : null;
    },
    showApiErrors: (e: unknown) => {
      if (!(e instanceof ApiError) || e.issues.length === 0) return false;
      const byField: FieldErrors = {};
      for (const [path, msg] of Object.entries(apiFieldErrors(e.issues))) {
        if (path.startsWith("settings.")) {
          byField[path.replace(/^settings\./, "")] = msg;
        }
      }
      if (Object.keys(byField).length === 0) return false;
      setApiErrors(byField);
      return true;
    },
  }));

  const dirty = isDirty(draft, settings);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const row = (key: string) => ({
    open: openRow === key,
    onToggle: () => setOpenRow((o) => (o === key ? null : key)),
    disabled,
    error: apiErrors[key],
  });
  const stepper = (
    key: NumberKey,
    label: string,
    unit: string,
    step = 1,
    spokenUnit?: string,
  ) => {
    const b = bounds(key);
    return (
      <Stepper
        value={draft[key]}
        onChange={(v) => set({ [key]: v } as Partial<Draft>)}
        min={b.min}
        max={b.max}
        step={step}
        unit={unit}
        spokenUnit={spokenUnit}
        label={label}
      />
    );
  };
  const validityChoices = (
    presets: readonly number[],
    current: number,
    label: (m: number) => string,
    onPick: (m: number) => void,
  ) => (
    <View style={styles.chips} accessibilityRole="radiogroup">
      {[...new Set<number>([...presets, current])]
        .sort((a, b) => a - b)
        .map((m) => (
          <Chip
            key={m}
            label={label(m)}
            role="radio"
            selected={m === current}
            disabled={disabled}
            onPress={() => onPick(m)}
          />
        ))}
    </View>
  );

  const late = bounds("lateWindowMin");
  const cap = bounds("priorityDailyCap");

  return (
    <>
      <Section title="How people join">
        <JoinOptions
          draft={draft.join}
          onChange={(join) => set({ join })}
          errors={shownJoinErrors}
          category={category}
          cancelWindowMin={draft.cancelWindowMin}
          perRegular={draft.priorityPerRegular}
          disabled={disabled}
        />
      </Section>

      <Section title="Time per person">
        <TimeOptions
          minutes={draft.serviceMinutesHint}
          counters={draft.counters}
          onMinutes={(m) => set({ serviceMinutesHint: m })}
          onCounters={(n) => set({ counters: n })}
          disabled={disabled}
        />
      </Section>

      <Section
        title="Fair-play rules"
        sub="They keep the line fair when someone is late or misses a turn. Each one says its default."
      >
        <View>
          <RuleRow
            {...row("graceMinutes")}
            title="Time to come when called"
            value={`${draft.graceMinutes} min`}
            sub={`After that their turn is missed. Default ${D.graceMinutes} min.`}
          >
            {stepper(
              "graceMinutes",
              "Minutes to come when called",
              "min",
              1,
              "minutes",
            )}
          </RuleRow>
          <RuleRow
            {...row("rejoinDelayMin")}
            title="Back in line after a missed turn"
            value={`behind ${formatMinutes(draft.rejoinDelayMin)}`}
            sub={`"I'm here" puts them behind about this much service, once. Skip uses it too. Default ${D.rejoinDelayMin} min.`}
          >
            {stepper(
              "rejoinDelayMin",
              "Minutes of service before they're called again",
              "min",
              5,
              "minutes",
            )}
          </RuleRow>
          <RuleRow
            {...row("lateWindowMin")}
            title="Coming back late"
            value={
              draft.lateWindowMin === null
                ? "No limit"
                : `within ${formatMinutes(draft.lateWindowMin)}`
            }
            sub={`Within this time "I'm here" keeps a place near the front; later they go to the end. Default ${D.lateWindowMin} min.`}
          >
            <AppSwitch
              label="No limit"
              description="However late, they go back near the front."
              value={draft.lateWindowMin === null}
              onValueChange={(v) =>
                set({ lateWindowMin: v ? null : D.lateWindowMin })
              }
              disabled={disabled}
            />
            {draft.lateWindowMin !== null ? (
              <Stepper
                value={draft.lateWindowMin}
                onChange={(v) => set({ lateWindowMin: v })}
                min={late.min}
                max={late.max}
                step={5}
                unit="min"
                spokenUnit="minutes"
                label="Late window"
              />
            ) : null}
          </RuleRow>
          <RuleRow
            {...row("ticketValidityMin")}
            title="A ticket stays valid"
            value={ticketValidityLabel(draft.ticketValidityMin)}
            sub={
              draft.ticketValidityMin === 0
                ? "Tickets end when you close the queue. Default."
                : "Tickets still valid at closing are kept and served first next time. Default: until the queue closes."
            }
          >
            {validityChoices(
              TICKET_VALIDITY_PRESETS_MIN,
              draft.ticketValidityMin,
              ticketValidityLabel,
              (m) => set({ ticketValidityMin: m }),
            )}
          </RuleRow>
          {draft.join.reservationsEnabled ? (
            <RuleRow
              {...row("cancelWindowMin")}
              title="Free cancel for reservations"
              value={`${draft.cancelWindowMin}+ min before`}
              sub={`Cancelled this long before their turn: refunded in full. Default ${D.cancelWindowMin} min.`}
            >
              {stepper(
                "cancelWindowMin",
                "Minutes before their turn",
                "min",
                5,
                "minutes",
              )}
            </RuleRow>
          ) : null}
          <RuleRow
            {...row("walkinQuotaPct")}
            title="Places kept for walk-ins"
            value={`${draft.walkinQuotaPct}%`}
            sub={`Share of the line kept for people who are here. Default ${D.walkinQuotaPct}%.`}
          >
            {stepper(
              "walkinQuotaPct",
              "Share kept for walk-ins",
              "%",
              5,
              "percent",
            )}
          </RuleRow>
          <RuleRow
            {...row("maxSize")}
            title="Most people in line"
            value={`${draft.maxSize}`}
            sub={`Above this, nobody new can join. Default ${D.maxSize}.`}
          >
            {stepper("maxSize", "Most people in line", "", 10)}
          </RuleRow>
          <RuleRow
            {...row("triageDailyCap")}
            title="Urgent cases a day"
            value={`${draft.triageDailyCap}`}
            sub={`Staff can add this many urgent cases at the front each day. Default ${D.triageDailyCap}.`}
          >
            {stepper("triageDailyCap", "Urgent cases a day", "")}
          </RuleRow>
        </View>
      </Section>

      {draft.join.priorityEnabled ? (
        <Section title="Priority Pass details">
          <View>
            <RuleRow
              {...row("priorityPerRegular")}
              title="How often a pass is called"
              value={`1 in ${draft.priorityPerRegular}`}
              sub={`After every ${draft.priorityPerRegular === 1 ? "regular call" : `${draft.priorityPerRegular} regular calls`}, the next pass holder is called. Default 1 in ${D.priorityPerRegular}.`}
            >
              {stepper("priorityPerRegular", "Regular calls per pass", "")}
            </RuleRow>
            <RuleRow
              {...row("priorityDailyCap")}
              title="Passes a day"
              value={
                draft.priorityDailyCap === null
                  ? "No limit"
                  : `${draft.priorityDailyCap} a day`
              }
              sub="Passes and Skip ahead sold per day; then customers see Sold out. Default: no limit."
            >
              <AppSwitch
                label="No limit"
                value={draft.priorityDailyCap === null}
                onValueChange={(v) => set({ priorityDailyCap: v ? null : 10 })}
                disabled={disabled}
              />
              {draft.priorityDailyCap !== null ? (
                <Stepper
                  value={draft.priorityDailyCap}
                  onChange={(v) => set({ priorityDailyCap: v })}
                  min={cap.min}
                  max={cap.max}
                  label="Passes a day"
                />
              ) : null}
            </RuleRow>
            <RuleRow
              {...row("priorityValidityMin")}
              title="A pass must be checked in"
              value={passValidityLabel(draft.priorityValidityMin)}
              sub="Not checked in by then, it ends without a refund. Default: until the end of the day it was bought."
            >
              {validityChoices(
                PRIORITY_VALIDITY_PRESETS_MIN,
                draft.priorityValidityMin,
                passValidityLabel,
                (m) => set({ priorityValidityMin: m }),
              )}
            </RuleRow>
            <RuleRow
              {...row("priorityCancelRefundPct")}
              title="Refund if cancelled before check-in"
              value={`${draft.priorityCancelRefundPct}%`}
              sub={`Default ${D.priorityCancelRefundPct}%.`}
            >
              {stepper(
                "priorityCancelRefundPct",
                "Refund share",
                "%",
                5,
                "percent",
              )}
            </RuleRow>
            <RuleRow
              {...row("upgradeMinSavingMin")}
              title="Offer Skip ahead from a saving of"
              value={`${draft.upgradeMinSavingMin} min`}
              sub={`Below this the offer is hidden, so nobody pays to save almost nothing. Default ${D.upgradeMinSavingMin} min.`}
            >
              {stepper(
                "upgradeMinSavingMin",
                "Smallest saving",
                "min",
                1,
                "minutes",
              )}
            </RuleRow>
          </View>
        </Section>
      ) : null}

      <ThemedText type="small" themeColor="muted">
        Changes apply to new tickets. People already in line keep the rules they
        joined with.
      </ThemedText>
    </>
  );
}

/** A titled group of the settings screen (overline + optional line). */
function Section({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <ThemedText
          type="overline"
          themeColor="muted"
          accessibilityRole="header"
        >
          {title}
        </ThemedText>
        {sub ? (
          <ThemedText type="small" themeColor="muted">
            {sub}
          </ThemedText>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/**
 * A rule in plain words with its current value on the right; tapping opens
 * its editor under it. Hairline under each row; an error sits under the
 * row it is about.
 */
function RuleRow({
  title,
  value,
  sub,
  open,
  onToggle,
  disabled,
  error,
  children,
}: {
  title: string;
  value: string;
  sub: string;
  open: boolean;
  onToggle: () => void;
  disabled: boolean;
  error?: string;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.rule, { borderBottomColor: theme.outline }]}>
      <Pressable
        onPress={onToggle}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityState={{ expanded: open, disabled }}
        accessibilityLabel={`${title}: ${value}. ${sub}`}
        android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
        style={styles.ruleHead}
      >
        <View style={styles.flex}>
          <ThemedText type="bodyStrong">{title}</ThemedText>
          <ThemedText type="small" themeColor="muted">
            {sub}
          </ThemedText>
        </View>
        <ThemedText type="bodyStrong" style={styles.value}>
          {value}
        </ThemedText>
        <Icon name={open ? "expand_less" : "expand_more"} color="muted" />
      </Pressable>
      {open ? <View style={styles.editor}>{children}</View> : null}
      {error ? (
        <View style={styles.errorLine} accessibilityLiveRegion="polite">
          <Icon name="error" size={18} color="error" />
          <ThemedText type="small" themeColor="error" style={styles.flex}>
            {error}
          </ThemedText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.twoHalf, paddingTop: Spacing.three },
  sectionHead: { gap: Spacing.one },
  chips: { flexDirection: "row", flexWrap: "wrap", columnGap: Spacing.two },
  rule: { borderBottomWidth: 1 },
  ruleHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    minHeight: Target.primary,
    paddingVertical: Spacing.twoHalf,
  },
  value: { maxWidth: "40%", textAlign: "right" },
  editor: { gap: Spacing.twoHalf, paddingBottom: Spacing.three },
  errorLine: {
    flexDirection: "row",
    gap: Spacing.two,
    alignItems: "flex-start",
    paddingBottom: Spacing.twoHalf,
  },
  flex: { flex: 1, minWidth: 0 },
});
