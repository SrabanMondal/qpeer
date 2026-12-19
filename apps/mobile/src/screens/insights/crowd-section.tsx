import {
  type AnalyticsWeek,
  type CrowdInsights,
  hourLabel,
  inTenText,
  istDate,
  type Utilisation,
} from "@qpeer/shared";
import { View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { InfoRow } from "@/components/ui";
import {
  crowdRowLabel,
  dayLabel,
  shortDate,
  slotLabel,
  weekText,
} from "@/lib/insights-format";
import { formatMinutes } from "@/lib/queue-format";
import { HeatStrip, InsightSection } from "@/screens/insights/charts";

/*
 * Insights from the crowd camera, week by week and counter use (2026-12-18).
 * The camera counts people in the room at a moment, never visits, so the
 * words say "here" and "at once"; the one visits number says "estimate".
 */

const HOUR_MS = 3_600_000;
const IST_OFFSET_MS = 5.5 * HOUR_MS;

/** "24 · Mon 9, 10 AM". */
function peakText(c: CrowdInsights): string {
  const hour = Math.floor(
    ((c.peakAt + IST_OFFSET_MS) % (24 * HOUR_MS)) / HOUR_MS,
  );
  return `${c.peakPresent} · ${dayLabel({ date: istDate(c.peakAt) })}, ${hourLabel(hour)}`;
}

export function CrowdSection({ crowd }: { crowd: CrowdInsights }) {
  const from = crowd.strip.fromHour ?? 9;
  const to = crowd.strip.toHour ?? 18;
  return (
    <>
      <InsightSection
        title="People here"
        sub={`From ${Math.round(crowd.cameraHours)} hours of camera.`}
      >
        <View>
          <InfoRow
            label="On average"
            value={String(Math.round(crowd.avgPresent))}
          />
          <InfoRow label="Most at once" value={peakText(crowd)} />
          {crowd.queueSharePct === null ? null : (
            <InfoRow
              label="In your QPeer queue"
              value={inTenText(crowd.queueSharePct)}
            />
          )}
          <InfoRow
            label="Wait from crowd size"
            value={`${formatMinutes(crowd.avgWaitMin)} · longest ${formatMinutes(crowd.peakWaitMin)}`}
          />
          {crowd.visitorsPerDay === null ? null : (
            <InfoRow
              label="People a day (estimate)"
              value={`about ${crowd.visitorsPerDay}`}
            />
          )}
        </View>
        <ThemedText type="small" themeColor="muted">
          The camera counts people in the room, not visits.
        </ThemedText>
      </InsightSection>
      <HeatStrip
        title="Fullest hours"
        sub="People here each hour, on average."
        rows={crowd.strip.days.map((d) => ({
          weekday: d.weekday,
          values: d.avgPresent,
          label: crowdRowLabel(d, from, to),
        }))}
        max={crowd.strip.max}
        fromHour={crowd.strip.fromHour}
        toHour={crowd.strip.toHour}
      />
    </>
  );
}

export function UsageSection({ usage }: { usage: Utilisation }) {
  return (
    <InsightSection title="Counter use">
      <View>
        <InfoRow
          label="Busy"
          value={
            usage.busyPct === null ? "—" : `${usage.busyPct}% of open time`
          }
        />
        <InfoRow label="Open hours" value={String(usage.openHours)} />
        <InfoRow label="Open, nobody served" value={`${usage.idleHours} h`} />
      </View>
      {usage.quietest.length > 0 ? (
        <View>
          <ThemedText type="small" themeColor="muted">
            Often open with no one served
          </ThemedText>
          {usage.quietest.map((s) => (
            <InfoRow
              key={`${s.weekday}${s.hour}`}
              label={slotLabel(s.weekday, s.hour)}
              value={`${s.idle} of ${s.open} times`}
            />
          ))}
        </View>
      ) : null}
      <ThemedText type="small" themeColor="muted">
        Busy means the counter was serving someone.
      </ThemedText>
    </InsightSection>
  );
}

export function WeeksSection({ weeks }: { weeks: AnalyticsWeek[] }) {
  return (
    <InsightSection title="By week">
      <View>
        {weeks.map((w) => (
          <InfoRow
            key={w.date}
            label={`Week of ${shortDate(w.date)}`}
            value={weekText(w)}
          />
        ))}
      </View>
    </InsightSection>
  );
}
