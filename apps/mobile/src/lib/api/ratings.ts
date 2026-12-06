import {
  type ClaimInput,
  ClaimResponse,
  OwnerRatingsResponse,
  type RatingBody,
  RatingItem,
  RatingResponse,
  type TokenView,
} from "@qpeer/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiFetch } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/keys";
import { mergeToken, storeToken } from "@/lib/api/tokens";
import { useAuth } from "@/lib/auth";

const enc = encodeURIComponent;

function useUid(): string | null {
  return useAuth().user?.uid ?? null;
}

/** POST /v1/tokens/:id/rating (Step 6): 1–5 stars each, once per served ticket. */
export function rateToken(tokenId: string, body: RatingBody) {
  return apiFetch(`/v1/tokens/${enc(tokenId)}/rating`, RatingResponse, {
    method: "POST",
    body,
  });
}

/** POST /v1/queues/:id/claim (EXT-01): a staff slip's number + code. */
export function claimTicket(queueId: string, body: ClaimInput) {
  return apiFetch(`/v1/queues/${enc(queueId)}/claim`, ClaimResponse, {
    method: "POST",
    body,
  });
}

/** GET /v1/businesses/:id/ratings (owner and staff). */
export function getOwnerRatings(businessId: string) {
  return apiFetch(
    `/v1/businesses/${enc(businessId)}/ratings`,
    OwnerRatingsResponse,
  );
}

/** POST /v1/ratings/:id/reply (owner). */
export function replyToRating(ratingId: string, text: string) {
  return apiFetch(`/v1/ratings/${enc(ratingId)}/reply`, RatingItem, {
    method: "POST",
    body: { text },
  });
}

/** Rate a served ticket; the ticket in the cache and the lists follow. */
export function useRateToken(tokenId: string) {
  const uid = useUid();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RatingBody) => rateToken(tokenId, body),
    onSuccess: (r) => {
      const current = queryClient.getQueryData<TokenView>(
        queryKeys.token(uid, tokenId),
      );
      if (current)
        mergeToken(queryClient, uid, { ...current, rating: r.rating });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.myTokensAll(uid),
      });
    },
  });
}

export function useClaimTicket(queueId: string) {
  const uid = useUid();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ClaimInput) => claimTicket(queueId, body),
    onSuccess: (r) => storeToken(queryClient, uid, r.token),
  });
}

export function useOwnerRatings(businessId: string | null) {
  const uid = useUid();
  return useQuery({
    queryKey: queryKeys.ownerRatings(uid, businessId ?? ""),
    queryFn: () => getOwnerRatings(businessId ?? ""),
    enabled: uid !== null && businessId !== null,
    staleTime: 30_000,
  });
}

export function useReplyToRating(businessId: string) {
  const uid = useUid();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ratingId, text }: { ratingId: string; text: string }) =>
      replyToRating(ratingId, text),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.ownerRatings(uid, businessId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.business(uid, businessId),
      });
    },
  });
}
