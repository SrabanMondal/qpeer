import { useSyncExternalStore } from "react";

/**
 * Pilot (owner 2026-12-07): the server's payments switch, from
 * `GET /v1/health` (`paymentsEnabled`), which the clock check calls at
 * startup and on every return to the foreground. Off until the server
 * says on, so a production build never flashes a price; a server that
 * does not send the field (older) takes payments.
 *
 * When off the app says nothing about money: no "Reserve or skip the
 * line", no Priority Pass or "Be seen sooner" offers, no fees in queue
 * settings, no Earnings, no payment lists (unless the person has old
 * payments to look at).
 */

let enabled = false;
const listeners = new Set<() => void>();

/** Called with each health answer. */
export function setPaymentsEnabled(value: boolean | undefined) {
  const next = value ?? true;
  if (next === enabled) return;
  enabled = next;
  for (const listener of listeners) listener();
}

/** The current switch, outside React. */
export function paymentsEnabled(): boolean {
  return enabled;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The payments switch; re-renders when the server changes it. */
export function usePaymentsEnabled(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => enabled,
    () => enabled,
  );
}
