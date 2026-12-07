import { type ErrorCode, RateLimitDetails } from "@qpeer/shared";

import { formatClock } from "@/lib/queue-format";

/**
 * Friendly English text for every API error code (architecture doc section 7),
 * plus the codes the app itself produces. The API only sends a code and a short
 * fallback; what the user reads is decided here, in one place.
 */
const API_MESSAGES: Record<ErrorCode, string> = {
  invalid_input: "Some details are not valid. Check the form and try again.",
  unauthorized: "Your session has expired. Close and reopen the app.",
  forbidden: "You are not allowed to do that.",
  registration_required: "Sign in to do this.",
  not_found: "We could not find that. It may have been removed.",
  conflict: "Something changed at the same time. Refresh and try again.",
  already_in_queue: "You are already in this queue.",
  device_in_queue:
    "This phone already has a ticket in this queue, from another account.",
  queue_closed: "This queue is closed right now.",
  queue_paused: "This queue is paused right now.",
  queue_full: "This queue is full.",
  quota_full: "No more reservations are available for this hour.",
  priority_off: "This queue has no priority lane right now.",
  sold_out: "Priority Passes are sold out for today. Try again tomorrow.",
  pass_limit:
    "Only one Priority Pass per person and per phone, per queue, each day. You or this phone already have one here today.",
  reservations_off: "This queue does not take reservations from home.",
  invalid_state: "That is not possible right now.",
  too_far: "You are too far from the business to join as a walk-in.",
  mock_location: "Turn off mock location to join.",
  no_location_fix: "We could not get your location. Try again outdoors.",
  free_lane_blocked:
    "You missed several turns recently, so walk-in joins are paused for a while.",
  rate_limited: "Too many tries. Wait a moment and try again.",
  payments_off: "Payments are not available yet. Joining the line is free.",
  already_claimed:
    "This ticket is already on a phone. Ask the counter if it isn't yours.",
  already_rated: "You already rated this visit.",
  payment_provider_error:
    "The payment service had a problem. You were not charged. Try again in a moment.",
  internal: "The server had a problem. Try again.",
};

/** Codes created by the app (see `apiFetch`). */
const CLIENT_MESSAGES: Record<string, string> = {
  network: "Could not reach the server. Check your internet connection.",
  no_user: "Still connecting. Try again in a moment.",
  invalid_response: "The server sent an unexpected response. Try again.",
  no_device_id: "Priority Passes can only be bought on an Android phone.",
  payment_unavailable:
    "Payments are not available in this version of the app. Update QPeer and try again.",
  payment_dismissed: "Payment not completed. You were not charged.",
  payment_failed: "The payment did not go through. You were not charged.",
};

/**
 * NFR-11: the one rate-limit sentence (join, claim, sign-ups…), with the
 * time from the server's `retryAt` when it sent one.
 */
export function rateLimitText(details: unknown): string {
  const parsed = RateLimitDetails.safeParse(details);
  return parsed.success
    ? `Too many tries. Try again after ${formatClock(parsed.data.retryAt)}.`
    : API_MESSAGES.rate_limited;
}

export function messageForCode(
  code: string,
  status?: number,
  details?: unknown,
): string {
  if (code === "rate_limited") return rateLimitText(details);
  if (code in API_MESSAGES) return API_MESSAGES[code as ErrorCode];
  const client = CLIENT_MESSAGES[code];
  if (client) return client;
  if (status !== undefined && status >= 500) return API_MESSAGES.internal;
  return "Something went wrong. Try again.";
}

/** The user-facing message of any thrown value (ApiError messages come from the map above). */
export function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Try again.";
}
