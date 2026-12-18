import {
  estimateWait,
  etaPriorMinutes,
  type ServiceRate,
  serviceRate,
  type WaitEstimate,
} from "@qpeer/shared";
import type { QueueStore } from "./storage";

/**
 * DO side of the wait estimate (§9.6). The math is in `@qpeer/shared/eta`;
 * this file only reads the inputs from DO storage.
 */
export interface EtaContext {
  rate: ServiceRate;
  intervalStartedAt: number | null;
  pausedInIntervalMs: number;
}

/** Paused time so far in this session, including an ongoing pause. */
export function pausedTotalNow(store: QueueStore, now: number): number {
  const since = store.get("paused_since");
  return store.get("paused_total_ms") + (since === null ? 0 : now - since);
}

/**
 * The queue's per-person time: the EWMA of this session's calls blended with
 * the prior, which is the 4-week average service time (sent by the Worker
 * on open) or, with too few samples, the configured service time.
 */
export function currentRate(store: QueueStore): ServiceRate {
  return serviceRate(store.get("ewma"), priorMinutes(store));
}

/** The prior per-person time (minutes): 4-week average or the configured one. */
export function priorMinutes(store: QueueStore): number {
  return etaPriorMinutes(
    store.get("settings").serviceMinutesHint,
    store.get("service_avg"),
  );
}

export function etaContext(store: QueueStore, now: number): EtaContext {
  return {
    rate: currentRate(store),
    // Only a service in progress shortens the wait. With nobody CALLED the
    // last call can be long past (served, no-show, idle counter): counting
    // that time made a queue with people waiting look "due now".
    intervalStartedAt:
      store.countState("CALLED") > 0 ? store.get("last_call_at") : null,
    pausedInIntervalMs:
      pausedTotalNow(store, now) - store.get("paused_at_last_call"),
  };
}

export function estimateFor(
  ctx: EtaContext,
  now: number,
  peopleAhead: number,
): WaitEstimate {
  return estimateWait({ now, peopleAhead, ...ctx });
}
