/**
 * Design tokens (docs/QPeer_v1_UI_Design_Guide.md §2, rewritten
 * 2026-12-01; approved mockups in `.orch/mockups/`). Components use only
 * these tokens: no hex values anywhere else (the QR print colours live here
 * too).
 *
 * Black, white and grey carry the app; each colour has one meaning:
 * `action` (ink) is the one primary button per state, `you` (green) is only
 * "you / your turn / done / go", `paused` (amber) is paused and missed-turn
 * rows, `error` (red) is leaving and errors.
 */

import "@/global.css";

import type { TextStyle } from "react-native";

const light = {
  /** Screen background. */
  surface: "#FFFFFF",
  /** Soft panels, preview boxes, map land. */
  surfaceLow: "#F3F4F5",
  /** Icon circles, pressed rows, nav indicator. */
  surfaceHigh: "#E8EAEC",
  /** Text and icons. */
  onSurface: "#111315",
  /** Secondary text (≥ 4.5:1 on surface). */
  muted: "#5C6166",
  /** Dividers, outlined buttons and chips. */
  outline: "#D5D8DC",
  /** The one primary button per state ("ink pill"); selected chips. */
  action: "#111315",
  onAction: "#FFFFFF",
  /** Only "you", "your turn", "done", "go". */
  you: "#0A7D4F",
  onYou: "#FFFFFF",
  /** Near-the-front and consequence panels. */
  youSoft: "#E3F3EB",
  /** Head of the green "you" figure in the line. */
  youDeep: "#06573A",
  /** Paused, missed-turn alert rows. */
  paused: "#8A5300",
  pausedSoft: "#FFF1DA",
  /** Leave, Didn't come, Close for the day, field errors. */
  error: "#B3261E",
  errorSoft: "#FCE8E6",
  /** People before you in the line. */
  figure: "#B4B9BF",
  /** Hair, caps and dupattas on line figures. */
  hair: "#80868D",
  /** Snackbar panel, its text and its action. */
  inverse: "#2B2E31",
  onInverse: "#F1F2F3",
  inverseAction: "#7EDBA8",
  /**
   * The called moment: the flood under the open-door art (`flow-b.html`,
   * light `#0B5D3B`, dark `#0C2E20`), its text, and its one filled button.
   */
  flood: "#0B5D3B",
  onFlood: "#FFFFFF",
  floodAction: "#FFFFFF",
  onFloodAction: "#0B5D3B",
  /** Track of the "Come within" bar on the flood. */
  floodTrack: "rgba(255, 255, 255, 0.28)",
  /** Outline of the secondary button on the flood. */
  floodOutline: "rgba(255, 255, 255, 0.6)",
  /** Text and icons over the top of an illustration (header). */
  onArt: "#FFFFFF",
  /** Top gradient under the header on art (from, to). */
  artScrim: "rgba(0, 0, 0, 0.42)",
  artScrimEnd: "rgba(0, 0, 0, 0)",
  /** Dims the art in dark (none in light). */
  artDim: "rgba(0, 0, 0, 0)",
  /** Behind sheets and dialogs. */
  scrim: "#000000",
} as const;

const dark = {
  surface: "#0F1011",
  surfaceLow: "#1B1D1F",
  surfaceHigh: "#26292C",
  onSurface: "#ECEDEE",
  muted: "#A3A8AE",
  outline: "#33373B",
  action: "#ECEDEE",
  onAction: "#0F1011",
  you: "#4FC48D",
  onYou: "#00210F",
  youSoft: "#12301F",
  youDeep: "#2B8A5C",
  paused: "#F2B544",
  pausedSoft: "#33240A",
  error: "#FF9C8F",
  errorSoft: "#3B1512",
  figure: "#5A6067",
  hair: "#3A3F44",
  inverse: "#E3E4E5",
  onInverse: "#1A1C1E",
  inverseAction: "#0A6B44",
  flood: "#0C2E20",
  onFlood: "#FFFFFF",
  floodAction: "#4FC48D",
  onFloodAction: "#00210F",
  floodTrack: "rgba(255, 255, 255, 0.28)",
  floodOutline: "rgba(255, 255, 255, 0.6)",
  onArt: "#FFFFFF",
  artScrim: "rgba(0, 0, 0, 0.42)",
  artScrimEnd: "rgba(0, 0, 0, 0)",
  artDim: "rgba(0, 0, 0, 0.18)",
  scrim: "#000000",
} as const;

type Base = { [K in keyof typeof light]: string };

/**
 * Transition names: the Material 3 roles the screens not yet redone (part B
 * of the redesign) still use, each mapped to the nearest new token so they
 * compile and look calm. New code uses the names above; part B removes
 * these.
 */
function legacyRoles(c: Base) {
  return {
    /** @deprecated use `action` */
    primary: c.action,
    /** @deprecated use `onAction` */
    onPrimary: c.onAction,
    /** @deprecated use `surfaceHigh` */
    primaryContainer: c.surfaceHigh,
    /** @deprecated use `onSurface` */
    onPrimaryContainer: c.onSurface,
    /** @deprecated use `surfaceHigh` */
    secondaryContainer: c.surfaceHigh,
    /** @deprecated use `onSurface` */
    onSecondaryContainer: c.onSurface,
    /** @deprecated use `you` */
    tertiary: c.you,
    /** @deprecated use `youSoft` */
    tertiaryContainer: c.youSoft,
    /** @deprecated use `onSurface` */
    onTertiaryContainer: c.onSurface,
    /** @deprecated use `errorSoft` */
    errorContainer: c.errorSoft,
    /** @deprecated use `error` */
    onErrorContainer: c.error,
    /** @deprecated use `surfaceLow` */
    surfaceContainerLow: c.surfaceLow,
    /** @deprecated use `surfaceLow` */
    surfaceContainer: c.surfaceLow,
    /** @deprecated use `surfaceHigh` */
    surfaceContainerHigh: c.surfaceHigh,
    /** @deprecated use `surfaceHigh` */
    surfaceContainerHighest: c.surfaceHigh,
    /** @deprecated use `muted` */
    onSurfaceVariant: c.muted,
    /** @deprecated use `outline` */
    outlineVariant: c.outline,
    /** @deprecated use `inverse` */
    inverseSurface: c.inverse,
    /** @deprecated use `onInverse` */
    inverseOnSurface: c.onInverse,
    /** @deprecated use `inverseAction` */
    inversePrimary: c.inverseAction,
    /** @deprecated use `scrim` */
    shadow: c.scrim,
  };
}

export const Colors = {
  light: { ...light, ...legacyRoles(light) },
  dark: { ...dark, ...legacyRoles(dark) },
} as const;

/**
 * Print colours of QR codes: always dark ink on white paper, in both
 * themes, so every scanner reads them (the queue's printable card and the
 * ticket code's quiet zone).
 */
export const PrintColors = {
  ink: "#000000",
  paper: "#FFFFFF",
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;
export type ThemeColors = { [K in ThemeColor]: string };

/**
 * Mukta, the one face (Devanagari too, for a later Hindi UI), bundled with
 * the expo-font config plugin and `useFonts` in the root layout. On Android
 * the family name is the file name. Each file is one weight, so every role
 * sets `fontWeight: "normal"` (a bold weight on top would be synthesised).
 */
export const FontFamily = {
  regular: "Mukta_400Regular",
  semibold: "Mukta_600SemiBold",
  extrabold: "Mukta_800ExtraBold",
} as const;

const w400 = { fontFamily: FontFamily.regular, fontWeight: "normal" } as const;
const w600 = { fontFamily: FontFamily.semibold, fontWeight: "normal" } as const;
const w800 = {
  fontFamily: FontFamily.extrabold,
  fontWeight: "normal",
} as const;
const tabular = { fontVariant: ["tabular-nums"] } as TextStyle;

/** Size of AM/PM and units next to a figure (design guide §2: ~55%). */
export const SMALL_UNIT_RATIO = 0.55;

/**
 * Type roles (design guide §2). Sizes are sp and scale with the phone's
 * text size; heroes may cap at 1.3× (`ThemedText` does it).
 */
const roles = {
  /** The answer: "11:22–11:42 AM", "2 people before you". */
  hero: { ...w800, ...tabular, fontSize: 44, lineHeight: 48 },
  /** The answer when its words are long ("Your place is kept"). */
  heroLong: { ...w800, ...tabular, fontSize: 36, lineHeight: 42 },
  /** "Counter 2" (called), "#6" (console). */
  heroNumber: { ...w800, ...tabular, fontSize: 72, lineHeight: 78 },
  /** Setup questions ("What is this queue for?"). */
  question: { ...w800, fontSize: 30, lineHeight: 36 },
  /** A stepper's value ("8 min"). */
  stepperValue: { ...w800, ...tabular, fontSize: 52, lineHeight: 56 },
  /** The number on the ticket stub ("#22"). */
  ticketNumber: { ...w800, ...tabular, fontSize: 30, lineHeight: 34 },
  /** A count beside words ("15 people before you"). */
  count: { ...w800, ...tabular, fontSize: 24, lineHeight: 30 },
  /** App bar titles, names in rows. */
  title: { ...w600, fontSize: 20, lineHeight: 26 },
  /** Everything people read. */
  body: { ...w400, fontSize: 16, lineHeight: 22 },
  bodyStrong: { ...w600, fontSize: 16, lineHeight: 22 },
  /** Captions, row sublines. */
  small: { ...w400, fontSize: 14, lineHeight: 19 },
  smallStrong: { ...w600, fontSize: 14, lineHeight: 19 },
  /** "YOUR TURN, LIKELY", "STEP 1 OF 3": +14% tracking, capitals. */
  overline: {
    ...w600,
    fontSize: 13,
    lineHeight: 16,
    letterSpacing: 13 * 0.14,
    textTransform: "uppercase",
  },
  /** Navigation bar labels. */
  navLabel: { ...w600, fontSize: 12, lineHeight: 16 },
  /** Button labels (56 dp pills). */
  label: { ...w600, fontSize: 17, lineHeight: 22 },
  /** The 72 dp console Call button. */
  labelHero: { ...w800, ...tabular, fontSize: 26, lineHeight: 32 },
  /** The wait at the end of a place row ("~15 min", "No wait"). */
  rowWait: { ...w800, ...tabular, fontSize: 17, lineHeight: 21 },

  // ----- Transition names (Material 3 roles) for screens not yet redone
  // (part B). Each is Mukta at the nearest new size; part B removes them.
  /** @deprecated use `heroNumber` */
  displayLarge: { ...w800, ...tabular, fontSize: 57, lineHeight: 64 },
  /** @deprecated use `hero` */
  displayMedium: { ...w800, ...tabular, fontSize: 44, lineHeight: 48 },
  /** @deprecated use `heroLong` */
  displaySmall: { ...w800, fontSize: 36, lineHeight: 42 },
  /** @deprecated use `question` */
  headlineLarge: { ...w800, fontSize: 32, lineHeight: 38 },
  /** @deprecated use `question` */
  headlineMedium: { ...w800, fontSize: 28, lineHeight: 34 },
  /** @deprecated use `count` */
  headlineSmall: { ...w800, fontSize: 24, lineHeight: 30 },
  /** @deprecated use `title` */
  titleLarge: { ...w600, fontSize: 20, lineHeight: 26 },
  /** @deprecated use `bodyStrong` */
  titleMedium: { ...w600, fontSize: 16, lineHeight: 22 },
  /** @deprecated use `smallStrong` */
  titleSmall: { ...w600, fontSize: 14, lineHeight: 19 },
  /** @deprecated use `body` */
  bodyLarge: { ...w400, fontSize: 16, lineHeight: 22 },
  /** @deprecated use `small` */
  bodyMedium: { ...w400, fontSize: 14, lineHeight: 19 },
  /** @deprecated use `small` */
  bodySmall: { ...w400, fontSize: 13, lineHeight: 17 },
  /** @deprecated use `smallStrong` */
  labelLarge: { ...w600, fontSize: 14, lineHeight: 19 },
  /** @deprecated use `smallStrong` */
  labelMedium: { ...w600, fontSize: 13, lineHeight: 17 },
  /** @deprecated use `overline` */
  labelSmall: { ...w600, fontSize: 12, lineHeight: 16 },
  /** @deprecated use `count` */
  figure: { ...w800, ...tabular, fontSize: 22, lineHeight: 28 },
  /** @deprecated use `title` */
  appTitle: { ...w600, fontSize: 20, lineHeight: 26 },
} as const satisfies Record<string, TextStyle>;

export const Type = roles;

export type TypeToken = keyof typeof Type;

/**
 * Corner radii (design guide §2): buttons and chips a full pill, option
 * cards and panels 20, fields 12, alert rows 16, sheets over art 24.
 */
export const Radius = {
  full: 999,
  /** Option cards, panels, steppers. */
  panel: 20,
  /** Alert rows, soft cards. */
  alert: 16,
  /** Outlined fields, the ticket stub. */
  field: 12,
  /** Sheets over art or maps (top corners). */
  sheet: 24,
  /** Small tags. */
  tag: 8,
  // ----- Transition names (part B removes them) -----
  /** @deprecated use `tag` */
  xs: 4,
  /** @deprecated use `tag` */
  sm: 8,
  /** @deprecated use `field` */
  md: 12,
  /** @deprecated use `alert` */
  lg: 16,
  /** @deprecated use `sheet` */
  xl: 28,
  /** @deprecated use `panel` */
  card: 20,
  /** @deprecated chips are full pills: use `full` */
  chip: 999,
  /** @deprecated use `field` */
  input: 12,
} as const;

/**
 * Material 3 Standard springs in the physics form (mass 1,
 * damping = 2 × ratio × √stiffness). Effects springs never bounce.
 */
export const Spring = {
  fastSpatial: { mass: 1, stiffness: 1400, damping: 67.3 },
  defaultSpatial: { mass: 1, stiffness: 700, damping: 47.6 },
  slowSpatial: { mass: 1, stiffness: 300, damping: 31.2 },
  fastEffects: { mass: 1, stiffness: 3800, damping: 123.3 },
  defaultEffects: { mass: 1, stiffness: 1600, damping: 80 },
  slowEffects: { mass: 1, stiffness: 800, damping: 56.6 },
} as const;

/**
 * Depth is flat (outlines and soft panels). Shadows only on things that
 * float: menus, the snackbar, map pins, the recenter button.
 */
export const Elevation = {
  level3:
    "0px 1px 3px 0px rgba(0, 0, 0, 0.3), 0px 4px 8px 3px rgba(0, 0, 0, 0.15)",
  /** Map pins. */
  pin: "0px 1px 3px 0px rgba(0, 0, 0, 0.18)",
} as const;

/** Pressed state layer: the content colour at 10 % (M3), via `android_ripple`. */
export const RIPPLE_ALPHA = 0.1;

/** Disabled controls: 38 % opacity (design guide §3), the reason shown next to the cause. */
export const DISABLED_ALPHA = 0.38;
/** @deprecated use `DISABLED_ALPHA` on the whole control */
export const DISABLED_CONTAINER_ALPHA = 0.1;
/** @deprecated use `DISABLED_ALPHA` on the whole control */
export const DISABLED_CONTENT_ALPHA = 0.38;

/** A `#RRGGBB` token at an opacity, as `rgba(…)` (for state layers). */
export function withAlpha(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * Spacing on a 4 dp base. Side margin 20 (`side`; 16 on lists and the
 * console), 8–12 inside a group, 24–32 between sections.
 */
export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  twoHalf: 12,
  three: 16,
  side: 20,
  four: 24,
  five: 32,
  six: 64,
} as const;

/** Real touch targets (design guide §2). */
export const Target = {
  min: 48,
  primary: 56,
  hero: 72,
} as const;
