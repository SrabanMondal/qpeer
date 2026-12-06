import { useLocalSearchParams } from "expo-router";
import { View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { ErrorState, LoadingState, Screen } from "@/components/ui";
import { useOwnerRatings } from "@/lib/api";
import { RatingRow } from "@/screens/insights/ratings-section";

/**
 * Insights → "See all ratings": every newest rating the server sends (up to
 * 20), newest first. Insights itself shows 5 (phone review step 6).
 */
export default function AllRatingsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ratings = useOwnerRatings(id ?? null);
  const data = ratings.data;

  if (!data) {
    return (
      <Screen>
        {ratings.isError ? (
          <ErrorState
            title="Could not load ratings"
            error={ratings.error}
            onRetry={() => void ratings.refetch()}
            retrying={ratings.isFetching}
          />
        ) : (
          <LoadingState />
        )}
      </Screen>
    );
  }

  return (
    <Screen
      refreshing={ratings.isRefetching}
      onRefresh={() => {
        void ratings.refetch();
      }}
    >
      {data.recent.length === 0 ? (
        <ThemedText type="body" themeColor="muted">
          No ratings yet.
        </ThemedText>
      ) : (
        <View>
          {data.recent.map((r) => (
            <RatingRow key={r.id} r={r} />
          ))}
        </View>
      )}
    </Screen>
  );
}
