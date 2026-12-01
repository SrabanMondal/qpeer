import { BUSINESS_CATEGORY_LABELS, type BusinessCategory } from "./business";
import type { MapBusiness } from "./map";
import { markerStatus } from "./map-view";

/**
 * Search on the phone over the 25 km list (design guide §4.2, owner decision
 * 2026-12-01: a server `q=` comes later). Pure functions, no React: the
 * Home tiles, the typing suggestions and the results all use them.
 *
 * A place matches when every word typed is the start of a word in its name,
 * address, queue names, kind of place, or the everyday words for that kind
 * ("barber" finds salons, "OPD" finds clinics).
 */

/** Everyday words for each kind of place, besides its own label. */
export const CATEGORY_WORDS: Record<BusinessCategory, readonly string[]> = {
  clinic: ["doctor", "opd"],
  lab: ["test", "pathology", "blood"],
  service_centre: ["repair", "mechanic", "service", "center"],
  salon: ["parlour", "parlor", "barber", "beauty", "hair"],
  bank: ["bank", "atm"],
  government: [
    "office",
    "tehsil",
    "passport",
    "aadhaar",
    "aadhar",
    "municipal",
  ],
  other: [],
};

/** Lower case, accents dropped, split on anything that is not a letter or digit. */
export function searchWords(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0);
}

const KINDS = Object.keys(CATEGORY_WORDS) as BusinessCategory[];

/** Each kind's label words plus its everyday words. */
function kindWords(c: BusinessCategory): readonly string[] {
  return [...searchWords(BUSINESS_CATEGORY_LABELS[c]), ...CATEGORY_WORDS[c]];
}

const KIND_WORDS: Record<BusinessCategory, readonly string[]> = {
  clinic: kindWords("clinic"),
  lab: kindWords("lab"),
  service_centre: kindWords("service_centre"),
  salon: kindWords("salon"),
  bank: kindWords("bank"),
  government: kindWords("government"),
  other: kindWords("other"),
};

/** Every word typed starts some word of `words`. */
function allMatch(typed: readonly string[], words: readonly string[]): boolean {
  return (
    typed.length > 0 && typed.every((t) => words.some((w) => w.startsWith(t)))
  );
}

/** The words a place can be found by. */
function placeWords(
  b: Pick<MapBusiness, "name" | "address" | "category" | "queues">,
): string[] {
  return [
    ...searchWords(b.name),
    ...searchWords(b.address),
    ...b.queues.flatMap((q) => searchWords(q.name)),
    ...KIND_WORDS[b.category],
  ];
}

/** True when `b` matches what was typed (an empty search matches nothing). */
export function placeMatches(
  b: Pick<MapBusiness, "name" | "address" | "category" | "queues">,
  text: string,
): boolean {
  return allMatch(searchWords(text), placeWords(b));
}

/** The places that match what was typed, in their given order. */
export function searchPlaces<T extends MapBusiness>(
  items: readonly T[],
  text: string,
): T[] {
  const typed = searchWords(text);
  if (typed.length === 0) return [];
  return items.filter((b) => allMatch(typed, placeWords(b)));
}

/** The kinds of place whose name or everyday words match what was typed. */
export function matchingKinds(text: string): BusinessCategory[] {
  const typed = searchWords(text);
  return KINDS.filter((c) => allMatch(typed, KIND_WORDS[c]));
}

/**
 * The one kind a whole search names ("salon", "barber", "passport office"),
 * or null when it names none or several: the results then say "places".
 */
export function searchKind(text: string): BusinessCategory | null {
  const typed = searchWords(text);
  const whole = KINDS.filter((c) =>
    typed.length > 0 ? typed.every((t) => KIND_WORDS[c].includes(t)) : false,
  );
  return whole.length === 1 ? whole[0] : null;
}

/**
 * Places for the typing suggestions: names that start with the search
 * first, then names with a word that starts with it, then the rest (found by
 * address, queue or kind).
 */
export function rankByName<T extends MapBusiness>(
  items: readonly T[],
  text: string,
): T[] {
  const typed = searchWords(text);
  const whole = typed.join(" ");
  const rank = (b: T) => {
    const name = searchWords(b.name);
    if (name.join(" ").startsWith(whole)) return 0;
    if (allMatch(typed, name)) return 1;
    return 2;
  };
  return searchPlaces(items, text)
    .map((b, i) => ({ b, i, r: rank(b) }))
    .sort((x, y) => x.r - y.r || x.i - y.i)
    .map((x) => x.b);
}

const NOUNS: Record<BusinessCategory | "place", [string, string]> = {
  clinic: ["clinic", "clinics"],
  lab: ["lab", "labs"],
  service_centre: ["service centre", "service centres"],
  salon: ["salon", "salons"],
  bank: ["bank", "banks"],
  government: ["government office", "government offices"],
  other: ["place", "places"],
  place: ["place", "places"],
};

/** "salon" / "salons", "place" / "places" (lower case). */
export function placeNoun(
  kind: BusinessCategory | null,
  count: number,
): string {
  const [one, many] = NOUNS[kind ?? "place"];
  return count === 1 ? one : many;
}

/** How many places of each kind there are, and how many someone can join now. */
export function kindCounts(
  items: readonly Pick<MapBusiness, "category" | "queues" | "summary">[],
): Record<BusinessCategory, { total: number; open: number }> {
  const counts = Object.fromEntries(
    KINDS.map((c) => [c, { total: 0, open: 0 }]),
  ) as Record<BusinessCategory, { total: number; open: number }>;
  for (const b of items) {
    counts[b.category].total += 1;
    if (markerStatus(b) === "open") counts[b.category].open += 1;
  }
  return counts;
}

/**
 * Why nothing in a set is taking people (the "nothing open" state): only
 * what the data knows. `notOpenYet` = inside today's hours but no queue
 * open; `paused` = every open queue paused; `outsideHours` = outside the
 * hours; `firstOpensAt` = the earliest next opening among them (epoch ms),
 * null when unknown.
 */
export function closedReasons(
  items: readonly Pick<
    MapBusiness,
    "queues" | "summary" | "isOpenNow" | "opensAt"
  >[],
): {
  open: number;
  notOpenYet: number;
  paused: number;
  outsideHours: number;
  firstOpensAt: number | null;
} {
  let open = 0;
  let notOpenYet = 0;
  let paused = 0;
  let outsideHours = 0;
  let firstOpensAt: number | null = null;
  for (const b of items) {
    const status = markerStatus(b);
    if (status === "open") open += 1;
    else if (status === "paused") paused += 1;
    else if (b.isOpenNow) notOpenYet += 1;
    else outsideHours += 1;
    if (status !== "open" && b.opensAt != null) {
      firstOpensAt =
        firstOpensAt === null ? b.opensAt : Math.min(firstOpensAt, b.opensAt);
    }
  }
  return { open, notOpenYet, paused, outsideHours, firstOpensAt };
}
