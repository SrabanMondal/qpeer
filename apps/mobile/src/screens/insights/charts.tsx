import type { AnalyticsDay, PeakHours, Weekday } from "@qpeer/shared";
import { axisLabelIndices, hourLabel, WEEKDAY_SHORT } from "@qpeer/shared";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { BarChart, LineChart } from "react-native-gifted-charts";
import { PlainSection } from "@/components/plain-section";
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
import { peakRowLabel, shortDate } from "@/lib/insights-format";

/** Width of the charts' y axis (its numbers). */
const Y_AXIS = 36;
/** Room taken by the screen padding plus the y axis. */
const CHROME = Spacing.three * 2 + Y_AXIS;
/** Bars are thin; a tiny rounding keeps them crisp. */
const BAR_RADIUS = 2;
/** Room for one x-axis date ("22 Nov") and the gap after it. */
const DATE_LABEL_W = 52;
const DATE_LABEL_GAP = 12;

function useChartWidth() {
  const { width } = useWindowDimensions();
  return Math.max(200, Math.min(width, 800) - CHROME);
}

/**
 * The x axis of a day chart, drawn by us: short dates ("22 Nov") at a few
 * evenly spaced points, as many as fit the width. The chart's own labels
 * are one point wide and got cut to "…". `xs` are the points' centres
 * from the start of the plot (right of the y axis).
 */
function DateAxis({
  dates,
  xs,
  width,
}: {
  dates: string[];
  xs: number[];
  width: number;
}) {
  const total = Y_AXIS + width;
  const fit = Math.floor(width / (DATE_LABEL_W + DATE_LABEL_GAP));
  return (
    <View
      style={[styles.axis, { width: total }]}
      importantForAccessibility="no-hide-descendants"
    >
      {axisLabelIndices(dates.length, fit).map((i) => {
        const centre = Y_AXIS + (xs[i] ?? 0);
        const left = Math.min(
          Math.max(0, centre - DATE_LABEL_W / 2),
          total - DATE_LABEL_W,
        );
        return (
          <ThemedText
            key={i}
            type="small"
            themeColor="muted"
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
            style={[styles.axisText, { left }]}
          >
            {shortDate(dates[i] ?? "")}
          </ThemedText>
        );
      })}
    </View>
  );
}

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
export const InsightSection = PlainSection;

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
  const barSpacing = Math.max(2, slot - barWidth);
  const barStart = Math.max(2, (slot - barWidth) / 2);
  const axis = {
    yAxisTextStyle: { ...Type.small, color: theme.muted },
    yAxisLabelWidth: Y_AXIS,
    xAxisColor: theme.outline,
    yAxisColor: theme.outline,
    rulesColor: theme.outline,
    noOfSections: 4,
    height: 150,
    // Dates are drawn by DateAxis below the chart.
    xAxisLabelsHeight: 0,
  };
  const served = days.map((d) => ({ value: d.served }));
  const waitDays = days.filter((d) => d.avgWaitMs !== null);
  const waits = waitDays.map((d) => ({
    value: Math.round((d.avgWaitMs ?? 0) / 60_000),
  }));
  const lineStart = 8;
  const lineSpacing = Math.max(6, width / Math.max(1, waits.length));
  const total = days.reduce((s, d) => s + d.served, 0);
  const most = Math.max(0, ...days.map((d) => d.served));
  return (
    <>
      <InsightSection
        title="People served per day"
        sub={`${total} in ${n} days · busiest day ${most}`}
      >
        <View
          accessible
          accessibilityLabel={`People served per day: ${total} in ${n} days, busiest day ${most}`}
        >
          <BarChart
            data={served}
            width={width}
            barWidth={barWidth}
            spacing={barSpacing}
            initialSpacing={barStart}
            frontColor={theme.action}
            barBorderRadius={BAR_RADIUS}
            disableScroll
            {...axis}
          />
          <DateAxis
            dates={days.map((d) => d.date)}
            xs={days.map(
              (_, i) => barStart + i * (barWidth + barSpacing) + barWidth / 2,
            )}
            width={width}
          />
        </View>
      </InsightSection>
      <InsightSection title="Average wait per day" sub="In minutes">
        {waits.length < 2 ? (
          <ThemedText type="body" themeColor="muted">
            Not enough visits yet.
          </ThemedText>
        ) : (
          <View
            accessible
            accessibilityLabel={`Average wait per day, from ${waits[0]?.value} to ${waits[waits.length - 1]?.value} minutes`}
          >
            <LineChart
              data={waits}
              width={width}
              spacing={lineSpacing}
              initialSpacing={lineStart}
              color={theme.action}
              dataPointsColor={theme.action}
              thickness={3}
              curved
              disableScroll
              {...axis}
            />
            <DateAxis
              dates={waitDays.map((d) => d.date)}
              xs={waitDays.map((_, i) => lineStart + i * lineSpacing)}
              width={width}
            />
          </View>
        )}
      </InsightSection>
    </>
  );
}

/** INS-02: weekday × hour heat strip; stronger colour = more people joined. */
export function PeakStrip({ peak }: { peak: PeakHours }) {
  return (
    <HeatStrip
      title="Busy hours"
      sub="People joining each hour, on average."
      rows={peak.days.map((d) => ({
        weekday: d.weekday,
        values: d.avgJoins,
        label: peakRowLabel(d, peak.fromHour ?? 9, peak.toHour ?? 18),
      }))}
      max={peak.max}
      fromHour={peak.fromHour}
      toHour={peak.toHour}
    />
  );
}

/** Ink at 15–100 % strength by share of the max; empty: a quiet surface step. */
function heatColour(theme: ReturnType<typeof useTheme>, share: number): string {
  return share > 0
    ? withAlpha(theme.action, 0.15 + 0.85 * share)
    : theme.surfaceHigh;
}

/** Legend steps, weakest first. */
const LEGEND_STEPS = [0.1, 0.4, 0.7, 1];

/**
 * A weekday × IST hour heat strip: ink at 15–100 % strength by value; zero
 * and unknown hours stay a quiet surface step. `label` is each row's
 * screen-reader summary. Strength is opacity over the background, so the
 * busiest cell is the darkest in light mode and the lightest in dark mode:
 * the legend shows the scale itself ("Fewer ▢▢▢▢ More") instead of saying
 * "darker", which is true in both.
 */
export function HeatStrip({
  title,
  sub,
  rows,
  max,
  fromHour,
  toHour,
}: {
  title: string;
  sub: string;
  rows: { weekday: Weekday; values: (number | null)[]; label: string }[];
  max: number;
  fromHour: number | null;
  toHour: number | null;
}) {
  const theme = useTheme();
  const from = fromHour ?? 9;
  const to = toHour ?? 18;
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  return (
    <InsightSection title={title} sub={sub}>
      <View style={styles.grid}>
        {rows.map((row) => (
          <View
            key={row.weekday}
            style={styles.row}
            accessible
            accessibilityLabel={row.label}
          >
            <ThemedText type="small" themeColor="muted" style={styles.day}>
              {WEEKDAY_SHORT[row.weekday]}
            </ThemedText>
            {hours.map((h) => {
              const v = row.values[h] ?? 0;
              const share = max > 0 && v > 0 ? v / max : 0;
              return (
                <View
                  key={h}
                  style={[
                    styles.cell,
                    { backgroundColor: heatColour(theme, share) },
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
      <View
        style={styles.legend}
        accessible
        accessibilityLabel="Stronger colour means more"
      >
        <ThemedText type="small" themeColor="muted">
          Fewer
        </ThemedText>
        {LEGEND_STEPS.map((s) => (
          <View
            key={s}
            style={[styles.swatch, { backgroundColor: heatColour(theme, s) }]}
          />
        ))}
        <ThemedText type="small" themeColor="muted">
          More
        </ThemedText>
      </View>
    </InsightSection>
  );
}

const styles = StyleSheet.create({
  grid: { gap: 3 },
  row: { flexDirection: "row", alignItems: "center", gap: 3 },
  day: { width: 34 },
  cell: { flex: 1, height: 18, borderRadius: Radius.tag / 2 },
  tick: { flex: 1, overflow: "visible" },
  tickText: { width: 40 },
  legend: { flexDirection: "row", alignItems: "center", gap: 4 },
  swatch: { width: 18, height: 12, borderRadius: Radius.tag / 2 },
  axis: { height: 20, marginTop: Spacing.one },
  axisText: {
    position: "absolute",
    top: 0,
    width: DATE_LABEL_W,
    textAlign: "center",
  },
});
