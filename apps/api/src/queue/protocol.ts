import type { AlertKind, LiveMessage } from "@qpeer/shared";

/**
 * WebSocket protocol (architecture doc §9.9). Message shapes are the shared
 * `LiveMessage` zod union; heartbeat is the Hibernation auto-response
 * `{"type":"ping"}` → `{"type":"pong"}` (set in the DO constructor).
 */
export { LIVE_PING, LIVE_PONG } from "@qpeer/shared";

/** Sockets attached to a token get `token` messages; console sockets get `queue`. */
export type SocketAttachment =
  | { kind: "token"; tokenId: string }
  | { kind: "console" };

export const tokenTag = (tokenId: string) => `t:${tokenId}`;
export const CONSOLE_TAG = "console";

/** Tokens within this many positions get every update; others at most every 30 s. */
export const NEAR_POSITIONS = 20;

export function encode(msg: LiveMessage): string {
  return JSON.stringify(msg);
}

/** Alert bits in `tokens.alert_flags` (ALR-04: each kind at most once per token). */
export const ALERT_BITS: Record<AlertKind, number> = {
  head_back: 1,
  next: 2,
  called: 4,
  grace_started: 8,
  queue_paused: 16,
  queue_closed: 32,
  refund_issued: 64,
  missed: 128,
  come_now: 256,
};

/**
 * Bluetooth wake bits (stage 2), in the same `alert_flags`: each wake
 * message at most once per ticket. Not reset by skip or rejoin (the app
 * keeps advertising until the ticket ends). Reset after a stop that did not
 * end the ticket (close with carry-over, last receiver gone) and by undo.
 */
export const BLE_WAKE_BITS = { ble_start: 512, ble_stop: 1024 } as const;

/** Head-back alert lead: fire when the expected call is this close. */
export const HEAD_BACK_LEAD_MS = 15 * 60_000;
/** No head-back alert in the first minutes after joining (walk-ins are on site). */
export const HEAD_BACK_MIN_AGE_MS = 10 * 60_000;

/**
 * English push texts (the app shows its own text in-app from `kind`).
 * Title = what happened + the ticket number; body = where, and the one thing
 * to do. Never the same words twice.
 */
export function alertText(
  kind: AlertKind,
  ctx: {
    queueName: string;
    businessName: string;
    /** Ticket label as shown on the ticket ("4", "P2"). */
    ticket: string;
    counter: number | null;
    graceMinutes: number;
  },
): { title: string; body: string } {
  const n = `#${ctx.ticket}`;
  const place = placeName(ctx.queueName, ctx.businessName);
  switch (kind) {
    case "head_back":
      return {
        title: `Start heading back · ${n}`,
        body: `Your turn at ${place} is about ${HEAD_BACK_LEAD_MS / 60_000} min away.`,
      };
    case "next":
      return { title: `You're next · ${n}`, body: `${place}. Stay close.` };
    case "called":
      return {
        title: `Your turn · ${n}`,
        body:
          ctx.counter !== null
            ? `Go to counter ${ctx.counter} at ${place}.`
            : `Go to the counter at ${place}.`,
      };
    case "grace_started":
      // HLD §5.2 step 1: "you were called, come now".
      return {
        title: `You were called · ${n}`,
        body: `Come within ${ctx.graceMinutes} min to keep your place at ${place}.`,
      };
    case "missed":
      // ALR-08 (R3, decided 2026-10-18).
      return {
        title: `Missed your turn · ${n}`,
        body: `When you get to ${place}, open the ticket and tap I'm here.`,
      };
    case "queue_paused":
      return {
        title: `Line paused · ${n}`,
        body: `${place}. Your place is kept.`,
      };
    case "queue_closed":
      return {
        title: `Line closed for the day · ${n}`,
        body: `${place}. You can join again when it opens.`,
      };
    case "refund_issued":
      return { title: "Refund issued", body: "Your refund is on its way." };
    case "come_now":
      // Bluetooth gate early call (2026-12-14): the person ahead is 20%
      // into their service; the formal call comes when they are done.
      return {
        title: `You're next · ${n}`,
        body: `Come to the door now. ${place}.`,
      };
  }
}

/** "Eye OPD, Residency Road Eye Care", or just one name when they match. */
export function placeName(queueName: string, businessName: string): string {
  const q = queueName.trim();
  const b = businessName.trim();
  if (!b || q.toLowerCase() === b.toLowerCase()) return q || b;
  if (!q) return b;
  return `${q}, ${b}`;
}
