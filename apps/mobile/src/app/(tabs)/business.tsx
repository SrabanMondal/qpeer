import { Redirect, useRouter } from "expo-router";

import { ThemedText } from "@/components/themed-text";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  ListItem,
  LoadingState,
  Screen,
} from "@/components/ui";
import { useMyBusinesses } from "@/lib/api";
import { categoryIcon, categoryLabel, listingBadge } from "@/lib/format";
import { useAppMode } from "@/lib/mode";
import { verificationShort } from "@/screens/verification-status";

/**
 * Business mode home: the owner's businesses (BIZ-09, BIZ-15), each with
 * its category icon and a badge only when it is not listed or inactive.
 * The mode switch is in Profile.
 */
export default function BusinessTab() {
  const router = useRouter();
  const { mode } = useAppMode();
  const list = useMyBusinesses(mode === "business");

  if (mode !== "business") return <Redirect href="/" />;

  const create = () => router.push("/business/new");

  return (
    <Screen
      bottomInset={false}
      refreshing={list.isRefetching}
      onRefresh={() => {
        void list.refetch();
      }}
    >
      {list.isPending ? (
        <LoadingState label="Loading your businesses…" />
      ) : list.isError ? (
        <ErrorState
          title="Could not load your businesses"
          error={list.error}
          onRetry={() => list.refetch()}
          retrying={list.isFetching}
        />
      ) : list.data.items.length === 0 ? (
        <EmptyState
          icon="storefront"
          title="Create your first business"
          message="Add your clinic, lab, salon or service centre, then create a queue for it."
          action={
            <Button title="Create business" icon="add" onPress={create} />
          }
        />
      ) : (
        <>
          {list.data.items.map((b) => {
            const badge = listingBadge(b);
            // Pilot: a calm line while the admin hasn't approved it.
            const approval = verificationShort(b);
            return (
              <ListItem
                key={b.id}
                icon={categoryIcon(b.category)}
                title={b.name}
                subtitle={[categoryLabel(b.category), b.address]
                  .filter(Boolean)
                  .join(" · ")}
                // A badge only when something needs attention.
                footer={
                  badge || approval ? (
                    <>
                      {approval ? (
                        <ThemedText type="small" themeColor="muted">
                          {approval}
                        </ThemedText>
                      ) : null}
                      {badge ? (
                        <Badge label={badge.label} tone={badge.tone} />
                      ) : null}
                    </>
                  ) : undefined
                }
                accessibilityLabel={[b.name, approval, badge?.label]
                  .filter(Boolean)
                  .join(", ")}
                onPress={() =>
                  router.push({
                    pathname: "/business/[id]",
                    params: { id: b.id },
                  })
                }
              />
            );
          })}
          <Button
            title="Add another business"
            icon="add"
            variant="outlined"
            onPress={create}
          />
        </>
      )}
    </Screen>
  );
}
