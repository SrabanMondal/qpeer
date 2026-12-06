import type { ConsoleState, ConsoleToken } from "./queue";

/**
 * Pure helpers for the staff console (no React Native imports, so they are
 * unit-tested here).
 */

type NamedLists = Pick<ConsoleState, "serving" | "waiting" | "grace"> & {
  missed?: ConsoleState["missed"];
};

/**
 * C4: holder names come only with `GET /console` (and add-person), never on
 * socket messages or action answers. The app remembers every name it has
 * seen per queue in `known` and puts them back on later states: a ticket
 * that leaves the lists (served) and comes back (Undo) keeps its name
 * (phone review 4: "#10 Walk-in" after Undo of "Mark #10 served", because
 * only the previous state's names were kept). Updates `known`; returns the
 * state with the names filled in (the same object when nothing changes).
 */
export function fillHolderNames<S extends NamedLists>(
  known: Map<string, string>,
  state: S,
): S {
  const lists = [
    state.serving,
    state.waiting,
    state.grace,
    state.missed ?? [],
  ] as const;
  for (const list of lists) {
    for (const t of list) if (t.holderName) known.set(t.id, t.holderName);
  }
  let changed = false;
  const fill = (list: ConsoleToken[]) =>
    list.map((t) => {
      const name = t.holderName == null ? known.get(t.id) : undefined;
      if (name === undefined) return t;
      changed = true;
      return { ...t, holderName: name };
    });
  const next = {
    ...state,
    serving: fill(state.serving),
    waiting: fill(state.waiting),
    grace: fill(state.grace),
    missed: state.missed ? fill(state.missed) : state.missed,
  };
  return changed ? next : state;
}

/** What "Close for the day" does to the active tickets (console dialog). */
export interface CloseSummary {
  /** Active tickets that end (waiting, called, late). */
  ending: number;
  /** Waiting tickets valid beyond today: kept for the next session (C4). */
  kept: number;
  /** Paid tickets among `ending`: refunded in full automatically. */
  paidRefunded: number;
  /** Paid Priority Passes not checked in (BOOKED): not ended by a close. */
  booked: number;
}

/**
 * C4 + Step 4: a close ends every active ticket except waiting ones still
 * valid after `now` (they carry over); each paid ticket it ends (a
 * reservation, a checked-in or upgraded pass, at a counter or late) is
 * refunded in full. BOOKED passes are not touched by a close.
 */
export function closeSummary(
  state: Pick<ConsoleState, "serving" | "grace" | "waiting" | "counts">,
  now: number,
): CloseSummary {
  const keeps = (t: ConsoleToken) =>
    t.expiresAt != null && t.expiresAt > now && t.lane !== "triage";
  const ending = [
    ...state.waiting.filter((t) => !keeps(t)),
    ...state.serving,
    ...state.grace,
  ];
  return {
    ending: state.counts.total - state.waiting.filter(keeps).length,
    kept: state.waiting.filter(keeps).length,
    paidRefunded: ending.filter((t) => t.paid).length,
    booked: state.counts.booked ?? 0,
  };
}
