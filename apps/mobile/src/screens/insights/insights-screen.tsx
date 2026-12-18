import {
  type AnalyticsResponse,
  type BusinessView,
  type EarningsResponse,
  type Insight,
  type InsightsRangeDays,
  priorityLaneLabel,
} from "@qpeer/shared";
import { useRouter } from "expo-router";
import { type ReactNode, useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import {
  Button,
  ChoiceChips,
  EmptyState,
  ErrorState,
  Icon,
  type IconName,
  InfoRow,
  LoadingState,
  NoteRow,
  OverflowMenu,
  Screen,
  Segmented,
} from "@/components/ui";
import { Radius, RIPPLE_ALPHA, Spacing, Target } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useAnalytics, useEarnings, useMyBusinesses } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { kpis, pctText, periodText } from "@/lib/insights-format";
import { useOffline } from "@/lib/network";
import { usePaymentsEnabled } from "@/lib/payments-switch";
import { formatAge } from "@/lib/queue-format";
import { readStored, useStored, writeStored } from "@/lib/storage";
import {
  InsightSection,
  PeakStrip,
  TrendCharts,
  UnitText,
} from "@/screens/insights/charts";
import {
  CrowdSection,
  UsageSection,
  WeeksSection,
} from "@/screens/insights/crowd-section";
import { EarningsSection } from "@/screens/insights/earnings-section";
import { RatingsSection } from "@/screens/insights/ratings-section";

/** Saved Insights answers kept on the phone (newest first). */
const MAX_SAVED = 6;

const KIND_ICON: Record<Insight["kind"], IconName> = {
  busiest: "schedule",
  waits: "hourglass_top",
  no_shows: "person_off",
  volume: "groups",
};

async function saveInsights(
  key: string,
  analytics: AnalyticsResponse,
  earnings: EarningsResponse | null,
) {
  const all = { ...((await readStored("insightsCache")) ?? {}) };
  all[key] = { analytics, earnings, savedAt: Date.now() };
  const keep = Object.entries(all)
    .sort((a, b) => b[1].savedAt - a[1].savedAt)
    .slice(0, MAX_SAVED);
  await writeStored("insightsCache", Object.fromEntries(keep));
}

/**
 * The hero numbers: each a soft tile with the number big and its unit
 * small ("12 min", "8 %"), and the change since the period before in
 * words (colour never carries it alone).
 */
function KpiGrid({ data }: { data: AnalyticsResponse }) {
  const theme = useTheme();
  return (
    <View style={styles.grid}>
      {kpis(data.totals, data.previous, data.rangeDays).map((k) => (
        <View
          key={k.key}
          style={[styles.tile, { backgroundColor: theme.surfaceLow }]}
          accessible
          accessibilityLabel={`${k.label}: ${k.value}${k.delta ? `, ${k.delta.text}` : ""}`}
        >
          <ThemedText type="small" themeColor="muted">
            {k.label}
          </ThemedText>
          <UnitText value={k.value} />
          {k.delta ? (
            <ThemedText
              type="small"
              themeColor={k.delta.tone === "bad" ? "onSurface" : "muted"}
            >
              {k.delta.text}
            </ThemedText>
          ) : null}
        </View>
      ))}
    </View>
  );
}

function InsightRows({
  insights,
  crowd,
}: {
  insights: Insight[];
  /** The camera's one sentence (2026-12-18), after the others. */
  crowd: string | null;
}) {
  const rows = [
    ...insights.map((i) => ({
      key: i.kind,
      icon: KIND_ICON[i.kind],
      text: i.text,
    })),
    ...(crowd
      ? [{ key: "crowd", icon: "videocam" as IconName, text: crowd }]
      : []),
  ];
  if (rows.length === 0) {
    return (
      <ThemedText type="body" themeColor="muted">
        No clear patterns yet. Tips appear here once there are enough visits to
        be sure.
      </ThemedText>
    );
  }
  return (
    <View style={styles.list}>
      {rows.map((i) => (
        <NoteRow
          key={i.key}
          icon={i.icon}
          title={<ThemedText type="body">{i.text}</ThemedText>}
          tone="surfaceLow"
        />
      ))}
    </View>
  );
}

function Counts({ data }: { data: AnalyticsResponse }) {
  const t = data.totals;
  return (
    <InsightSection title="Who came and who didn't">
      <View>
        <InfoRow label="Joined" value={String(t.joins)} />
        {/* The tile shows the rate; this is the count. */}
        <InfoRow label="Didn't come" value={String(t.noShows)} />
        <InfoRow label="Left the line" value={String(t.left)} />
        <InfoRow label="Cancelled (paid)" value={String(t.cancelled)} />
        <InfoRow label="Gave up waiting" value={pctText(t.abandonmentPct)} />
      </View>
      <ThemedText type="small" themeColor="muted">
        "Gave up" counts people who left or cancelled out of everyone who
        joined. Percentages and averages show once there are 20 visits.
      </ThemedText>
    </InsightSection>
  );
}

/**
 * Which business the numbers are for: its name as a heading, and with
 * several businesses a menu to pick another ("Glow Unisex Salon ▾"),
 * instead of a wall of chips above the numbers.
 */
function BusinessPicker({
  businesses,
  current,
  onPick,
}: {
  businesses: readonly BusinessView[];
  current: BusinessView;
  onPick: (id: string) => void;
}) {
  const theme = useTheme();
  if (businesses.length < 2) {
    return (
      <ThemedText type="title" accessibilityRole="header">
        {current.name}
      </ThemedText>
    );
  }
  return (
    <View style={styles.picker}>
      <OverflowMenu
        accessibilityLabel={`Business: ${current.name}. Change business`}
        items={businesses.map((b) => ({
          label: b.name,
          selected: b.id === current.id,
          onPress: () => onPick(b.id),
        }))}
        trigger={(open) => (
          <Pressable
            onPress={open}
            accessibilityRole="button"
            accessibilityLabel={`Business: ${current.name}. Change business`}
            android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
            style={styles.pickerButton}
          >
            <ThemedText type="title" numberOfLines={1} style={styles.shrink}>
              {current.name}
            </ThemedText>
            <Icon name="arrow_drop_down" size={28} />
          </Pressable>
        )}
      />
    </View>
  );
}

/**
 * Business mode → Insights (Step 5, INS-01…08; guide §4.5, "clear money"):
 * the business (a picker), period and queue, the hero numbers, plain sentences on what stands out,
 * daily trends, weeks (28 days), busy hours, the crowd camera and counter
 * use (when there is data, 2026-12-18) and (owners) earnings. Pull to
 * refresh; opens offline with the last view seen for the same choice.
 */
export function InsightsScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const offline = useOffline();
  const list = useMyBusinesses();
  const prefs = useStored("insightsPrefs");
  const cache = useStored("insightsCache");
  const last = useStored("lastBusiness");

  const businesses: BusinessView[] = list.data?.items ?? [];
  // The business last opened in Business mode (or picked here), else the first.
  const business =
    businesses.find((b) => b.id === last.value) ??
    businesses.find((b) => b.id === prefs.value?.businessId) ??
    businesses[0] ??
    null;
  const range: InsightsRangeDays = prefs.value?.range ?? 7;
  const queues = business?.queues ?? [];
  const queueId = queues.find((q) => q.id === prefs.value?.queueId)?.id ?? null;
  const isOwner = business?.myRole === "owner";
  // Pilot: no Earnings and no priority lane talk while payments are off.
  const payments = usePaymentsEnabled();
  const pass = payments
    ? (queues.find((q) => q.priority?.enabled)?.priority ?? null)
    : null;
  const priorityLane = pass ? priorityLaneLabel(pass) : null;
  const setPrefs = (
    p: Partial<{
      businessId: string;
      range: InsightsRangeDays;
      queueId: string | null;
    }>,
  ) =>
    prefs.set({
      businessId: business?.id ?? null,
      range,
      queueId,
      ...p,
    });

  const analytics = useAnalytics(business?.id ?? null, range, queueId);
  const earnings = useEarnings(
    business?.id ?? null,
    range,
    isOwner && payments,
  );
  const cacheKey = `${user?.uid ?? ""}|${business?.id ?? ""}|${range}|${queueId ?? "all"}`;
  const saved = cache.value?.[cacheKey];

  const freshAnalytics = analytics.data;
  const freshEarnings = earnings.data?.pages[0] ?? null;
  useEffect(() => {
    if (freshAnalytics)
      void saveInsights(cacheKey, freshAnalytics, freshEarnings);
  }, [cacheKey, freshAnalytics, freshEarnings]);

  const data = freshAnalytics ?? saved?.analytics ?? null;
  const usingSaved = !freshAnalytics && !!saved;
  const earningPages =
    earnings.data?.pages ?? (saved?.earnings ? [saved.earnings] : null);

  const refresh = () => {
    void list.refetch();
    void analytics.refetch();
    if (isOwner && payments) void earnings.refetch();
  };

  let body: ReactNode;
  if (list.isPending) {
    body = offline ? (
      <EmptyState
        icon="cloud_off"
        title="Insights need internet"
        message="They show as soon as you're online."
      />
    ) : (
      <LoadingState label="Loading your businesses…" />
    );
  } else if (list.isError) {
    body = (
      <ErrorState
        title="Could not load your businesses"
        error={list.error}
        onRetry={() => list.refetch()}
        retrying={list.isFetching}
      />
    );
  } else if (!business) {
    body = (
      <EmptyState
        icon="storefront"
        title="No business yet"
        message={
          payments
            ? "Create a business and a queue. Busy hours, waits and earnings show here after your first day."
            : "Create a business and a queue. Busy hours and waits show here after your first day."
        }
        action={
          <Button
            title="Create a business"
            icon="add"
            onPress={() => router.push("/business/new")}
          />
        }
      />
    );
  } else if (!data) {
    body = analytics.isPending ? (
      offline ? (
        <EmptyState
          icon="cloud_off"
          title="Insights need internet"
          message="They show as soon as you're online."
        />
      ) : (
        <LoadingState label="Working out your insights…" />
      )
    ) : (
      <ErrorState
        title="Could not load insights"
        error={analytics.error}
        onRetry={() => analytics.refetch()}
        retrying={analytics.isFetching}
      />
    );
  } else if (!data.hasData) {
    // INS-08
    body = (
      <EmptyState
        icon="insights"
        title="Insights appear after your first day of queues"
        message="Open a queue and serve a few people. Busy hours, average waits and who didn't come show here the next day."
      />
    );
  } else {
    body = (
      <>
        {usingSaved && saved ? (
          <ThemedText type="small" themeColor="muted">
            {`Saved ${formatAge(saved.savedAt)}. Pull down to refresh when you're online.`}
          </ThemedText>
        ) : null}
        <KpiGrid data={data} />
        {/* Explains the tiles' changes, right under them. */}
        <ThemedText type="small" themeColor="muted">
          {`Changes compare with ${periodText(data.rangeDays)}, up to the same time of day.`}
        </ThemedText>
        <InsightSection title="What stands out">
          <InsightRows
            insights={data.insights}
            crowd={data.crowd?.insight?.text ?? null}
          />
        </InsightSection>
        <TrendCharts days={data.days} />
        {data.rangeDays === 28 && data.weeks && data.weeks.length > 0 ? (
          <WeeksSection weeks={data.weeks} />
        ) : null}
        <PeakStrip peak={data.peak} />
        {data.crowd ? <CrowdSection crowd={data.crowd} /> : null}
        {data.utilisation ? <UsageSection usage={data.utilisation} /> : null}
        <Counts data={data} />
      </>
    );
  }

  return (
    <Screen
      bottomInset={false}
      refreshing={analytics.isRefetching || earnings.isRefetching}
      onRefresh={refresh}
    >
      {business ? (
        <BusinessPicker
          businesses={businesses}
          current={business}
          onPick={(id) => {
            last.set(id);
            setPrefs({ businessId: id, queueId: null });
          }}
        />
      ) : null}
      {business ? (
        <Segmented
          accessibilityLabel="Period"
          options={[
            { value: "7", label: "Last 7 days" },
            { value: "28", label: "Last 28 days" },
          ]}
          value={String(range) as "7" | "28"}
          onChange={(v) => setPrefs({ range: v === "28" ? 28 : 7 })}
        />
      ) : null}
      {queues.length > 1 ? (
        <ChoiceChips
          label="Queue"
          options={[
            { value: "all", label: "All queues" },
            ...queues.map((q) => ({ value: q.id, label: q.name })),
          ]}
          value={queueId ?? "all"}
          onChange={(v) => setPrefs({ queueId: v === "all" ? null : v })}
        />
      ) : null}
      {body}
      {/* Step 6: owner and staff see ratings and the business's note;
          only the owner edits the note. */}
      {business ? (
        <RatingsSection business={business} priorityLane={priorityLane} />
      ) : null}
      {business && isOwner && payments && data?.hasData !== false ? (
        <EarningsSection
          businessId={business.id}
          range={range}
          pages={earningPages}
          isPending={earnings.isPending}
          error={earnings.error}
          onRetry={() => earnings.refetch()}
          retrying={earnings.isFetching}
          hasNextPage={earnings.hasNextPage}
          fetchingNext={earnings.isFetchingNextPage}
          onMore={() => void earnings.fetchNextPage()}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two },
  tile: {
    flexGrow: 1,
    flexBasis: "45%",
    borderRadius: Radius.panel,
    padding: Spacing.three,
    gap: Spacing.half,
  },
  list: { gap: Spacing.two },
  picker: { alignItems: "flex-start" },
  pickerButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.half,
    minHeight: Target.min,
    maxWidth: "100%",
    borderRadius: Radius.field,
    overflow: "hidden",
    paddingRight: Spacing.one,
  },
  shrink: { flexShrink: 1 },
});
