import type { AnalyticsDay, PeakHours } from "@qpeer/shared";
import { hourLabel, WEEKDAY_SHORT } from "@qpeer/shared";
import type { ReactNode } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { BarChart, LineChart } from "react-native-gifted-charts";
import { ThemedText } from "@/components/themed-text";
import {
  FontFamily,
  Radius,
  SMALL_UNIT_RATIO,
  Spacing,
  Type,
  type TypeToken,
  withAlpha,
} from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { dayLabel, peakRowLabel } from "@/lib/insights-format";

/** Room taken by the screen padding plus the y axis. */
const CHROME = Spacing.three * 2 + 36;
/** Bars are thin; a tiny rounding keeps them crisp. */
const BAR_RADIUS = 2;

function useChartWidth() {
  const { width } = useWindowDimensions();
  return Math.max(200, Math.min(width, 800) - CHROME);
}

/** Label every day for a week, every 7th day for 4 weeks. */
const showLabel = (i: number, n: number) => n <= 7 || i % 7 === 0;

/**
 * A number with its units small beside it (guide §2: units at 50–60 %):
 * "12 min", "1 h 20 min", "8%", "₹1,240". Digits take the role's size,
 * everything else is drawn small; screen readers hear the plain text.
 */
export function UnitText({
  value,
  type = "question",
}: {
  value: string;
  type?: TypeToken;
}) {
  const theme = useTheme();
  const parts = value.split(/([\d][\d.,]*)/).filter((p) => p !== "");
  const small = Type[type].fontSize * SMALL_UNIT_RATIO;
  return (
    <ThemedText
      type={type}
      accessibilityLabel={value}
      maxFontSizeMultiplier={1.3}
    >
      {parts.map((p, i) =>
        /^\d/.test(p) ? (
          p
        ) : (
          <Text
            // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
            key={i}
            style={{
              fontFamily: FontFamily.semibold,
              fontWeight: "normal",
              fontSize: small,
              color: theme.muted,
            }}
          >
            {p}
          </Text>
        ),
      )}
    </ThemedText>
  );
}

/** A titled part of Insights: overline title, then its content. */
export function InsightSection({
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
 * INS-03: people served per day (bars) and average wait per day (line), in
 * ink: the numbers are the point, colour has no extra meaning here.
 */
export function TrendCharts({ days }: { days: AnalyticsDay[] }) {
  const theme = useTheme();
  const width = useChartWidth();
  const n = days.length;
  const slot = width / n;
  const barWidth = Math.max(4, Math.floor(slot * 0.6));
  const axis = {
    yAxisTextStyle: { ...Type.small, color: theme.muted },
    xAxisLabelTextStyle: { ...Type.small, color: theme.muted },
    xAxisColor: theme.outline,
    yAxisColor: theme.outline,
    rulesColor: theme.outline,
    noOfSections: 4,
    height: 150,
  };
  const served = days.map((d, i) => ({
    value: d.served,
    label: showLabel(i, n) ? dayLabel(d) : "",
  }));
  const waits = days.flatMap((d, i) =>
    d.avgWaitMs === null
      ? []
      : [
          {
            value: Math.round(d.avgWaitMs / 60_000),
            label: showLabel(i, n) ? dayLabel(d) : "",
          },
        ],
  );
  const total = days.reduce((s, d) => s + d.served, 0);
  const most = Math.max(0, ...days.map((d) => d.served));
  return (
    <>
      <InsightSection
        title="People served per day"
        sub={`${total} in ${n} days · most in one day: ${most}`}
      >
        <View
          accessible
          accessibilityLabel={`People served per day: ${total} in ${n} days, most on one day ${most}`}
        >
          <BarChart
            data={served}
            width={width}
            barWidth={barWidth}
            spacing={Math.max(2, slot - barWidth)}
            initialSpacing={Math.max(2, (slot - barWidth) / 2)}
            frontColor={theme.action}
            barBorderRadius={BAR_RADIUS}
            disableScroll
            {...axis}
          />
        </View>
      </InsightSection>
      <InsightSection title="Average wait per day" sub="In minutes">
        {waits.length < 2 ? (
          <ThemedText type="body" themeColor="muted">
            Not enough visits yet to draw a trend.
          </ThemedText>
        ) : (
          <View
            accessible
            accessibilityLabel={`Average wait per day, from ${waits[0]?.value} to ${waits[waits.length - 1]?.value} minutes`}
          >
            <LineChart
              data={waits}
              width={width}
              spacing={Math.max(6, width / Math.max(1, waits.length))}
              initialSpacing={8}
              color={theme.action}
              dataPointsColor={theme.action}
              thickness={3}
              curved
              disableScroll
              {...axis}
            />
          </View>
        )}
      </InsightSection>
    </>
  );
}

/** INS-02: weekday × hour heat strip; darker = more people joined. */
export function PeakStrip({ peak }: { peak: PeakHours }) {
  const theme = useTheme();
  const from = peak.fromHour ?? 9;
  const to = peak.toHour ?? 18;
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  return (
    <InsightSection
      title="Busy hours"
      sub="Average people joining per hour. Darker is busier."
    >
      <View style={styles.grid}>
        {peak.days.map((row) => (
          <View
            key={row.weekday}
            style={styles.row}
            accessible
            accessibilityLabel={peakRowLabel(row, from, to)}
          >
            <ThemedText type="small" themeColor="muted" style={styles.day}>
              {WEEKDAY_SHORT[row.weekday]}
            </ThemedText>
            {hours.map((h) => {
              const v = row.avgJoins[h] ?? 0;
              const share = peak.max > 0 ? v / peak.max : 0;
              return (
                <View
                  key={h}
                  style={[
                    styles.cell,
                    {
                      // Ink at 15–100 % strength; empty hours stay a quiet
                      // surface step.
                      backgroundColor:
                        v > 0
                          ? withAlpha(theme.action, 0.15 + 0.85 * share)
                          : theme.surfaceHigh,
                    },
                  ]}
                />
              );
            })}
          </View>
        ))}
        <View
          style={styles.row}
          importantForAccessibility="no-hide-descendants"
        >
          <View style={styles.day} />
          {hours.map((h) => (
            <View key={h} style={styles.tick}>
              {(h - from) % 3 === 0 ? (
                <ThemedText
                  type="small"
                  themeColor="muted"
                  style={styles.tickText}
                  numberOfLines={1}
                >
                  {hourLabel(h).replace(" ", "")}
                </ThemedText>
              ) : null}
            </View>
          ))}
        </View>
      </View>
    </InsightSection>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.twoHalf, paddingTop: Spacing.three },
  sectionHead: { gap: Spacing.half },
  grid: { gap: 3 },
  row: { flexDirection: "row", alignItems: "center", gap: 3 },
  day: { width: 34 },
  cell: { flex: 1, height: 18, borderRadius: Radius.tag / 2 },
  tick: { flex: 1, overflow: "visible" },
  tickText: { width: 40 },
});
