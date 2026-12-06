/**
 * TanStack Query keys. Everything except `me` is scoped by Firebase uid, so a
 * sign-out or account switch never shows another user's cached data.
 */
export const queryKeys = {
  /** Prefix for every `/v1/me` entry of one user. */
  meAll: (uid: string | null) => ["me", uid] as const,
  /** The provider part refetches after linking Google/phone (same uid, new providers). */
  me: (uid: string | null, provider: string) => ["me", uid, provider] as const,
  myBusinesses: (uid: string | null) => ["businesses", uid, "mine"] as const,
  business: (uid: string | null, id: string) => ["business", uid, id] as const,
  queue: (uid: string | null, id: string) => ["queue", uid, id] as const,
  /** Staff console state of one queue (Step 2). */
  console: (uid: string | null, queueId: string) =>
    ["console", uid, queueId] as const,
  token: (uid: string | null, id: string) => ["token", uid, id] as const,
  /** Prefix for every `/v1/map` box (Step 3). */
  mapAll: (uid: string | null) => ["map", uid] as const,
  /** One `/v1/map` request: its query string carries the box and filters. */
  map: (uid: string | null, query: string) => ["map", uid, query] as const,
  /** Prefix for both "My tokens" lists. */
  myTokensAll: (uid: string | null) => ["tokens", uid, "mine"] as const,
  myTokens: (uid: string | null, status: "active" | "recent") =>
    ["tokens", uid, "mine", status] as const,
  /** Step 4: the caller's payment history (PAY-11). */
  myPayments: (uid: string | null) => ["payments", uid, "mine"] as const,
  /** Step 4: an owner's business payments with the net split. */
  businessPayments: (uid: string | null, businessId: string) =>
    ["payments", uid, "business", businessId] as const,
  /** Step 5: business analytics (INS-01…06). */
  analytics: (
    uid: string | null,
    businessId: string,
    range: number,
    queueId: string | null,
  ) => ["insights", uid, businessId, "analytics", range, queueId] as const,
  /** Step 5: business earnings (INS-07), paged events. */
  earnings: (uid: string | null, businessId: string, range: number) =>
    ["insights", uid, businessId, "earnings", range] as const,
  /** Step 6: a business's ratings for its owner and staff. */
  ownerRatings: (uid: string | null, businessId: string) =>
    ["ratings", uid, businessId] as const,
  /** Step 4: the honest Priority Pass preview (PRI-02). */
  priorityPreview: (uid: string | null, queueId: string) =>
    ["priority-preview", uid, queueId] as const,
};
