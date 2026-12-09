import {
  DevSeedMapResponse,
  DevUnseedMapResponse,
  MapResponse,
} from "@qpeer/shared";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { config } from "@/config";
import { apiFetch } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/keys";
import { useAuth } from "@/lib/auth";

/**
 * MAP-03: refresh the visible area this often while the map is on screen:
 * 30 s, or `EXPO_PUBLIC_MAP_POLL_MS` (the demo build: 5 s, so crowd levels
 * follow the counter dashboard).
 */
export const MAP_REFRESH_MS = config.mapPollMs;

/** GET /v1/map?<query> — `query` from `mapQueryString()` (shared). */
export function getMap(query: string): Promise<MapResponse> {
  return apiFetch(`/v1/map?${query}`, MapResponse);
}

/**
 * Businesses in the visible box (MAP-01…04). `query` is null until the map
 * has reported its bounds. The previous box's answer stays on screen while a
 * new box loads (no flicker); refetches every `MAP_REFRESH_MS` while `live`
 * (only while the screen is on top and the app in front).
 */
export function useMapBusinesses(query: string | null, live: boolean) {
  const uid = useAuth().user?.uid ?? null;
  return useQuery({
    queryKey: queryKeys.map(uid, query ?? ""),
    queryFn: () => getMap(query ?? ""),
    enabled: uid !== null && query !== null,
    placeholderData: keepPreviousData,
    staleTime: Math.min(15_000, MAP_REFRESH_MS),
    refetchInterval: live ? MAP_REFRESH_MS : false,
    refetchIntervalInBackground: false,
  });
}

/** Dev only: POST /v1/dev/seed-map or /unseed-map, then reload the map. */
export function useDevMapSeed() {
  const uid = useAuth().user?.uid ?? null;
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.mapAll(uid) });
  const seed = useMutation({
    mutationFn: () =>
      apiFetch("/v1/dev/seed-map", DevSeedMapResponse, { method: "POST" }),
    onSuccess: refresh,
  });
  const unseed = useMutation({
    mutationFn: () =>
      apiFetch("/v1/dev/unseed-map", DevUnseedMapResponse, { method: "POST" }),
    onSuccess: refresh,
  });
  return { seed, unseed };
}
