import { memo, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Ellipse, G, Path, Rect } from "react-native-svg";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui/icon";
import { TimeText } from "@/components/ui/time-text";
import { FontFamily, Spacing, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/*
 * The line (design guide §4.1, ported from `.orch/mockups/flow-b.html`):
 * you stand in front (bottom left, big and green on a floor spot); every
 * grey person is one person before you, seen from behind, shrinking toward
 * the doorway (top right) with the person being seen inside. The doorway's
 * distance and size follow the count: a long line puts it far and small, a
 * short one close and large. Paused / closed: the door is shut.
 */

/** The drawing's own units (the mockup's 380 × 182 at 412 dp wide). */
const W = 380;
const H = 182;
const BASE = 1.3;
/** Drawn people at most; past this the far end is one overlapping crowd and the words carry the count. */
const MAX_DRAWN = 80;
/** Free sky above the line at the top left, for the words (drawing units). */
const SKY_LONG = 56;
const SKY_SHORT = 30;

const PAUSE_PATH = "M6 19h4V5H6v14zm8-14v14h4V5h-4z";

type Paint = "body" | "hair";
type Shape =
  | { k: "rect"; x: number; y: number; w: number; h: number; rx: number }
  | { k: "path"; d: string }
  | { k: "circle"; cx: number; cy: number; r: number };
/** A named part of a person (the name is its React key). */
type Part = { id: string; s: Shape; paint: Paint; halo: boolean };

const SHAPES = {
  legs: { k: "rect", x: -6.5, y: -22, w: 13, h: 22, rx: 3 },
  shirt: { k: "rect", x: -10, y: -45, w: 20, h: 27, rx: 8 },
  kurta: { k: "rect", x: -10, y: -45, w: 20, h: 33, rx: 8 },
  dress: {
    k: "path",
    d: "M-9 -45 Q0 -47.5 9 -45 Q11 -24 11.5 -1.5 Q0 1 -11.5 -1.5 Q-11 -24 -9 -45Z",
  },
  head: { k: "circle", cx: 0, cy: -51.5, r: 7 },
  bun: { k: "circle", cx: 0, cy: -47, r: 3.6 },
  cap: { k: "path", d: "M-7 -55 Q0 -61 7 -55Z" },
  dupatta: {
    k: "path",
    d: "M-7.5 -52 A7.5 7.5 0 0 1 7.5 -52 L11 -28 L-11 -28Z",
  },
} as const satisfies Record<string, Shape>;
type ShapeId = keyof typeof SHAPES;

/**
 * A person seen from behind, feet at (0, 0), about 58 units tall, no face.
 * 0 shirt and trousers, 1 long kurta with a bun, 2 kurta and cap,
 * 3 dupatta; anything else: you.
 */
function person(type: number): Part[] {
  const p = (id: ShapeId, paint: Paint = "body", halo = true): Part => ({
    id,
    s: SHAPES[id],
    paint,
    halo,
  });
  switch (type) {
    case 1:
      return [p("dress"), p("head", "hair"), p("bun", "hair")];
    case 2:
      return [
        p("legs"),
        p("kurta"),
        p("head", "hair"),
        p("cap", "body", false),
      ];
    case 3:
      return [p("dress"), p("dupatta", "hair")];
    default:
      return [p("legs"), p("shirt"), p("head", "hair")];
  }
}

/** A small seeded generator (mulberry32), so the line never reshuffles. */
function seeded(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Looks of the people before you, by their distance from you (0 = right in
 * front of you). When the front person is served the others keep their
 * looks: only the spacing changes. No two neighbours dress alike.
 */
function looks(seed: string, n: number): { type: number; height: number }[] {
  const rand = seeded(seed);
  const out: { type: number; height: number }[] = [];
  for (let j = 0; j < n; j++) {
    let type = Math.floor(rand() * 4);
    if (j > 0 && type === out[j - 1].type) type = (type + 1) % 4;
    out.push({ type, height: 0.92 + rand() * 0.11 });
  }
  return out;
}

type Placed = { x: number; y: number; scale: number; type: number };

/** Where everything goes for `n` people before you (drawing units). */
function geometry(n: number, seed: string) {
  const sDoor =
    n > 20
      ? Math.max(0.3, 0.42 - (n - 20) * 0.006)
      : Math.max(0.42, 1 - 0.045 * (n + 2));
  const xY = 62;
  const yY = H - 6;
  const xD = xY + Math.min(292, 110 + 13 * n);
  const yD = yY - Math.min(104, 40 + 5 * n);
  // On long lines the nearest people get a little more room.
  const ease = n > 20 ? 0.75 : 1;
  const at = (t0: number): [number, number, number] => {
    const t = t0 ** ease;
    const sc = 1 / (1 + t * (1 / sDoor - 1));
    const f = (1 - sc) / (1 - sDoor);
    return [xY + f * (xD - xY), yY - f * (yY - yD), sc];
  };
  const drawn = Math.min(n, MAX_DRAWN);
  const look = looks(seed, drawn);
  const people: Placed[] = [];
  // Far to near, so nearer people overlap farther ones.
  for (let i = drawn - 1; i >= 0; i--) {
    const [x, y, sc] = at((i + 1) / (drawn + 2));
    people.push({
      x,
      y,
      scale: sc * BASE * look[i].height,
      type: look[i].type,
    });
  }
  const dw = 54 * sDoor * BASE;
  const dh = 86 * sDoor * BASE;
  const dx = xD + 4 * sDoor;
  const [, , seenScale] = at((drawn + 1) / (drawn + 2));
  return { xY, yY, xD, yD, dw, dh, dx, sDoor, people, seenScale };
}

function ShapeEl({
  s,
  fill,
  stroke,
}: {
  s: Shape;
  fill: string;
  stroke?: string;
}) {
  const sp = stroke ? { stroke, strokeWidth: 2.4 } : {};
  switch (s.k) {
    case "rect":
      return (
        <Rect
          x={s.x}
          y={s.y}
          width={s.w}
          height={s.h}
          rx={s.rx}
          fill={fill}
          {...sp}
        />
      );
    case "circle":
      return <Circle cx={s.cx} cy={s.cy} r={s.r} fill={fill} {...sp} />;
    default:
      return <Path d={s.d} fill={fill} {...sp} />;
  }
}

/**
 * One person. Each part first draws a halo in the background colour (the
 * mockup's `paint-order: stroke`), so parts and people stay separate.
 */
function Person({
  x,
  y,
  scale,
  type,
  body,
  hair,
  sep,
}: {
  x: number;
  y: number;
  scale: number;
  type: number;
  body: string;
  hair: string;
  sep: string;
}) {
  return (
    <G
      transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale.toFixed(3)})`}
    >
      {person(type).flatMap((p) => [
        p.halo ? (
          <ShapeEl key={`halo-${p.id}`} s={p.s} fill={sep} stroke={sep} />
        ) : null,
        <ShapeEl key={p.id} s={p.s} fill={p.paint === "hair" ? hair : body} />,
      ])}
    </G>
  );
}

export type QueueLineProps = {
  /** People before you (low end when it is a range). */
  before: number;
  /** High end with the priority lane on ("15–17 people"). */
  beforeHigh?: number | null;
  /** Label of the person being seen ("6", "P3"), or null. */
  nowServing: string | null;
  /** The screen's hero already says the count: no words for it here. */
  hideCount?: boolean;
  /** How many places you moved up since you joined; null = unknown (hidden). */
  movedUp?: number | null;
  /** "10:34 AM": when you joined (or rejoined). */
  joinedAtText?: string | null;
  rejoined?: boolean;
  /** Door shut, amber, pause mark. */
  paused?: boolean;
  /** Door shut, quiet, "Closed". */
  closed?: boolean;
  /** Your turn passed: the whole line greyed. */
  missed?: boolean;
  /** Seeds the people's looks (the ticket id): stable across updates. */
  seed: string;
};

function peopleWords(low: number, high?: number | null): string {
  if (high != null && high > low) return `${low}–${high} people`;
  if (low === 1) return "1 person";
  return `${low} people`;
}

/** The whole picture in one sentence, for screen readers. */
export function queueLineLabel(p: QueueLineProps): string {
  if (p.missed) {
    return "Your turn passed. You are out of the line until you rejoin.";
  }
  const parts = [
    p.before === 0 && !(p.beforeHigh && p.beforeHigh > 0)
      ? "Nobody before you."
      : `${peopleWords(p.before, p.beforeHigh)} before you.`,
  ];
  if (p.paused) parts.push("The queue is paused. Your place is kept.");
  else if (p.closed) parts.push("The queue is closed. Your number is kept.");
  else if (p.nowServing) parts.push(`Now serving ${p.nowServing}.`);
  if (!p.paused && p.movedUp != null && p.movedUp > 0) {
    parts.push(
      `You moved up ${p.movedUp} since you ${p.rejoined ? "rejoined" : "joined"}.`,
    );
  }
  return parts.join(" ");
}

/**
 * The line in depth from where you stand (the customer ticket's signature).
 * Drawn with react-native-svg from props; one accessibility label carries
 * the whole meaning. The words (count, "Moved up N") sit in the empty sky
 * at the top left; when large text needs more room, the picture moves
 * down instead of overlapping.
 */
export const QueueLine = memo(function QueueLine(props: QueueLineProps) {
  const {
    before,
    beforeHigh,
    nowServing,
    hideCount = false,
    movedUp,
    joinedAtText,
    rejoined,
    paused = false,
    closed = false,
    missed = false,
    seed,
  } = props;
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const [wordsH, setWordsH] = useState(0);
  const n = Math.max(0, before);
  const g = useMemo(() => geometry(n, seed), [n, seed]);
  const shut = paused || closed;

  const s = width / W;
  const showCount =
    !hideCount && (n > 3 || (beforeHigh != null && beforeHigh > 3));
  const showMoved = !missed && !paused && movedUp != null && movedUp > 0;
  // Door label: right of the door when there is room, else above it.
  const doorRight = g.dx + g.dw / 2;
  const doorTop = g.yD - g.dh;
  const roomRight = doorRight + 70 < W;
  const doorLabel = paused ? "Paused" : closed ? "Closed" : nowServing;
  // Without words the empty sky above the drawing is cut off (keeps the
  // ticket stub on the first screen, phone review 2026-12-06); room stays
  // for a door label drawn above the door.
  const crop =
    showCount || showMoved
      ? 0
      : Math.max(0, doorTop - (doorLabel && !roomRight ? 30 : 6));
  // Free sky under the words: on shorter lines the doorway stands in the
  // middle, so the words must stay above its top.
  const baseSky = showCount ? SKY_LONG : SKY_SHORT;
  const sky = (roomRight ? Math.min(baseSky, doorTop - 4) : baseSky) * s;
  // Room the words need above the drawing.
  const lift = crop === 0 ? Math.max(0, wordsH - sky) : 0;
  // Where drawing unit y = 0 sits in the view (above it when cropped).
  const top = lift - crop * s;
  const drawH = (H - crop) * s;

  // Colours: greyed when the turn passed.
  const people = missed ? theme.outline : theme.figure;
  const hair = missed ? theme.figure : theme.hair;
  const youBody = missed ? theme.figure : theme.you;
  const youHead = missed ? theme.hair : theme.youDeep;
  const spot = missed ? theme.surfaceLow : theme.youSoft;
  const doorFill = paused ? theme.pausedSoft : theme.surfaceLow;
  const doorLine = paused ? theme.paused : theme.muted;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={queueLineLabel(props)}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={styles.wrap}
    >
      {width > 0 ? (
        <View style={{ height: lift + drawH }}>
          <Svg
            width={width}
            height={drawH}
            viewBox={`0 ${crop} ${W} ${H - crop}`}
            style={{ marginTop: lift }}
          >
            <Path
              d={`M${g.xY} ${g.yY} L${g.xD} ${g.yD}`}
              stroke={theme.outline}
              strokeWidth={2}
              strokeDasharray="1 7"
              strokeLinecap="round"
              fill="none"
            />
            <Rect
              x={g.dx - g.dw / 2}
              y={doorTop}
              width={g.dw}
              height={g.dh}
              fill={doorFill}
            />
            {/* Paused: the pause mark; closed or nobody called: an empty
                doorway; else the person being seen. */}
            {paused ? (
              <G
                transform={`translate(${g.dx - 12 * Math.max(0.6, g.dw / 40)} ${g.yD - g.dh / 2 - 12 * Math.max(0.6, g.dw / 40)}) scale(${Math.max(0.6, g.dw / 40)})`}
              >
                <Path d={PAUSE_PATH} fill={doorLine} />
              </G>
            ) : !closed && nowServing ? (
              <Person
                x={g.dx}
                y={g.yD - 1}
                scale={g.seenScale * BASE * 0.95}
                type={0}
                body={missed ? theme.figure : theme.muted}
                hair={missed ? theme.hair : theme.onSurface}
                sep={theme.surfaceLow}
              />
            ) : null}
            <Path
              d={`M${g.dx - g.dw / 2} ${g.yD} V${doorTop} H${doorRight} V${g.yD}`}
              fill="none"
              stroke={doorLine}
              strokeWidth={Math.max(3, 5 * g.sDoor)}
              strokeLinejoin="round"
            />
            {g.people.map((p, i) => (
              <Person
                // biome-ignore lint/suspicious/noArrayIndexKey: position is the identity
                key={i}
                {...p}
                body={people}
                hair={hair}
                sep={theme.surface}
              />
            ))}
            <Ellipse cx={g.xY} cy={g.yY - 1} rx={23} ry={5} fill={spot} />
            <Person
              x={g.xY}
              y={g.yY}
              scale={BASE * 1.04}
              type={9}
              body={youBody}
              hair={youHead}
              sep={theme.surface}
            />
          </Svg>
          <Text
            maxFontSizeMultiplier={1.3}
            style={[
              styles.you,
              {
                color: missed ? theme.muted : theme.you,
                right: width - (g.xY - 20) * s,
                top: top + (g.yY - 34) * s - 17,
              },
            ]}
          >
            You
          </Text>
          {doorLabel ? (
            <Text
              maxFontSizeMultiplier={1.3}
              numberOfLines={1}
              style={[
                Type.small,
                styles.door,
                { color: paused ? theme.paused : theme.muted },
                paused ? styles.doorStrong : null,
                roomRight
                  ? {
                      left: (doorRight + 8) * s,
                      top: top + (doorTop + 14) * s - 14,
                    }
                  : {
                      right: width - doorRight * s,
                      top: top + (doorTop - 7) * s - 14,
                    },
              ]}
            >
              {shut ? (
                doorLabel
              ) : (
                <>
                  {"Now "}
                  <Text style={[styles.doorStrong, { color: theme.onSurface }]}>
                    {doorLabel}
                  </Text>
                </>
              )}
            </Text>
          ) : null}
        </View>
      ) : null}
      {width > 0 && (showCount || showMoved) ? (
        <View
          style={styles.words}
          onLayout={(e) => setWordsH(e.nativeEvent.layout.height)}
        >
          {showCount ? (
            <Text>
              <Text style={[Type.count, { color: theme.onSurface }]}>
                {peopleWords(n, beforeHigh)}
              </Text>
              <Text style={[Type.title, styles.before, { color: theme.muted }]}>
                {"  before you"}
              </Text>
            </Text>
          ) : null}
          {showMoved ? (
            <View style={styles.moved}>
              <Icon name="arrow_upward" size={16} color="you" />
              <ThemedText type="small" themeColor="muted" style={styles.flex}>
                <ThemedText type="smallStrong" themeColor="you">
                  {`Moved up ${movedUp}`}
                </ThemedText>
                <TimeText type="small" themeColor="muted">
                  {joinedAtText
                    ? ` since you ${rejoined ? "rejoined" : "joined"} at ${joinedAtText}`
                    : ` since you ${rejoined ? "rejoined" : "joined"}`}
                </TimeText>
              </ThemedText>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { width: "100%" },
  words: { position: "absolute", top: 0, left: 0, right: 0, gap: Spacing.half },
  before: { fontFamily: FontFamily.regular },
  moved: { flexDirection: "row", alignItems: "center", gap: Spacing.one },
  flex: { flexShrink: 1 },
  you: {
    position: "absolute",
    ...Type.bodyStrong,
    fontFamily: FontFamily.extrabold,
  },
  door: { position: "absolute" },
  doorStrong: { fontFamily: FontFamily.semibold },
});
