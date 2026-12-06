import {
  type BusinessNoteBody,
  BusinessNoteResponse,
  type BusinessView,
  type ClaimInput,
  ClaimResponse,
  OwnerRatingsResponse,
  type RatingBody,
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

/** POST /v1/queues/:id/claim (EXT-01): a staff slip's code. */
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

/** PUT /v1/businesses/:id/note (owner): empty text clears the note. */
export function setBusinessNote(businessId: string, body: BusinessNoteBody) {
  return apiFetch(
    `/v1/businesses/${enc(businessId)}/note`,
    BusinessNoteResponse,
    { method: "PUT", body },
  );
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

/** The owner's public note; the business (page and Insights) follows. */
export function useSetBusinessNote(businessId: string) {
  const uid = useUid();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => setBusinessNote(businessId, { text }),
    onSuccess: (r) => {
      const key = queryKeys.business(uid, businessId);
      const current = queryClient.getQueryData<BusinessView>(key);
      if (current) queryClient.setQueryData(key, { ...current, note: r.note });
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
}
