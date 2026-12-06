import {
  isActiveState,
  type TokenSummary,
  type TokenView,
} from "@qpeer/shared";

import { useMyTokens, useToken } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSavedTickets } from "@/lib/storage";

/**
 * The customer's active tickets for Home's banner and the Tickets tab's dot
 * (design guide §4.2, §5): the server's list when it has answered, else the
 * tickets saved on this phone (offline, cold start).
 */

export type ActiveTicket = {
  id: string;
  /** The last full view (people before you, likely time), when known. */
  view: TokenView | null;
  summary: Pick<
    TokenSummary,
    "label" | "state" | "businessName" | "queueName" | "queueId"
  >;
};

/** Active tickets, newest first. `enabled` false in Business mode. */
export function useActiveTickets(enabled = true): ActiveTicket[] {
  const uid = useAuth().user?.uid ?? null;
  const server = useMyTokens("active", enabled);
  const saved = useSavedTickets(uid);
  if (!enabled) return [];
  const views = new Map(saved.tickets.map((t) => [t.view.id, t.view]));
  if (server.data) {
    return server.data.items
      .filter((t) => isActiveState(t.state))
      .sort((a, b) => b.joinedAt - a.joinedAt)
      .map((t) => {
        const view = views.get(t.id) ?? null;
        // The saved view may be older than the server's state.
        return {
          id: t.id,
          view: view && isActiveState(view.state) ? view : null,
          summary: t,
        };
      });
  }
  return saved.tickets
    .filter((t) => isActiveState(t.view.state))
    .map((t) => ({ id: t.view.id, view: t.view, summary: t.view }));
}

/**
 * The live ticket this person holds in each queue (queue id → ticket), from
 * the tickets the app already has: the business page and the join screen
 * offer "Open ticket" instead of Join (phone review 2026-12-06). No extra
 * server call beyond the cached "My tickets" list.
 */
export function useHeldTickets(): Map<string, ActiveTicket> {
  const all = useActiveTickets();
  const held = new Map<string, ActiveTicket>();
  // Newest first: the newest ticket of a queue wins.
  for (const t of all) {
    if (!held.has(t.summary.queueId)) held.set(t.summary.queueId, t);
  }
  return held;
}

/**
 * The newest active ticket with a fresh view: its view is fetched again
 * while the screen shows it (and saved on the phone).
 */
export function useLatestTicket(): ActiveTicket | null {
  const all = useActiveTickets();
  const first = all[0] ?? null;
  const fresh = useToken(first?.id ?? "");
  if (!first) return null;
  const view = fresh.data ?? first.view;
  if (view && !isActiveState(view.state)) return null;
  return { ...first, view };
}
