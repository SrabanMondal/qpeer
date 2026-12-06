import { type Href, Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { PlainSection } from "@/components/plain-section";
import {
  AppSwitch,
  Button,
  ConfirmDialog,
  ErrorState,
  ExpandableSection,
  ListItem,
  LoadingState,
  OverflowMenu,
  Screen,
  StatusBanner,
} from "@/components/ui";
import {
  useBusiness,
  useSetBusinessStatus,
  useUpdateBusiness,
} from "@/lib/api";
import {
  categoryLabel,
  formatLatLng,
  listingStatus,
  todayText,
} from "@/lib/format";
import { useOffline } from "@/lib/network";
import { queueStateText } from "@/lib/place-format";
import { writeStored } from "@/lib/storage";
import { showErrorToast } from "@/lib/toast";

/**
 * One business (BIZ-07). Job: an owner checks whether it is listed on the
 * map and opens the part to change: profile, pin, hours, queues, payments
 * or the public page. The app bar title is the business name; the rare,
 * serious "Deactivate" sits behind the app bar menu (⋮). The connection
 * strip at the top says when actions are offline.
 */
export default function BusinessScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const offline = useOffline();
  const business = useBusiness(id);
  const setStatus = useSetBusinessStatus(id);
  const update = useUpdateBusiness(id);
  const [showArchived, setShowArchived] = useState(false);

  // Insights opens on the business last opened here.
  useEffect(() => {
    if (id) void writeStored("lastBusiness", id);
  }, [id]);

  if (!business.data) {
    return (
      <Screen>
        {business.isError ? (
          <ErrorState
            title="Could not load this business"
            error={business.error}
            onRetry={() => business.refetch()}
            retrying={business.isFetching}
          />
        ) : (
          <LoadingState />
        )}
      </Screen>
    );
  }

  const b = business.data;
  const status = listingStatus(b);
  const active = b.status === "active";
  const activeQueues = b.queues.filter((q) => q.status === "active");
  const archivedQueues = b.queues.filter((q) => q.status === "archived");
  // The address shows once, on the pin row.
  const profileLine = [
    categoryLabel(b.category),
    b.location ? null : b.address,
    b.phone,
  ]
    .filter(Boolean)
    .join(" · ");

  const onDeactivate = async () => {
    const ok = await ConfirmDialog.show({
      title: "Deactivate business?",
      message:
        "It will be hidden from the map and nobody can join its queues. Your data is kept, and you can activate it again later.",
      confirmLabel: "Deactivate",
    });
    if (!ok) return;
    try {
      await setStatus.mutateAsync(false);
    } catch (e) {
      showErrorToast("Could not deactivate", e);
    }
  };

  const onPublicStats = async (publicStats: boolean) => {
    try {
      await update.mutateAsync({ publicStats });
    } catch (e) {
      showErrorToast("Could not change public stats", e);
    }
  };

  const onActivate = async () => {
    try {
      await setStatus.mutateAsync(true);
    } catch (e) {
      showErrorToast("Could not activate", e);
    }
  };

  const createQueue = () =>
    router.push({ pathname: "/business/[id]/new-queue", params: { id } });

  return (
    <Screen
      refreshing={business.isRefetching}
      onRefresh={() => {
        void business.refetch();
      }}
    >
      <Stack.Screen
        options={{
          title: b.name,
          headerRight: active
            ? () => (
                <OverflowMenu
                  accessibilityLabel="More business actions"
                  disabled={offline || setStatus.isPending}
                  items={[
                    {
                      label: "Deactivate business",
                      destructive: true,
                      onPress: () => void onDeactivate(),
                    },
                  ]}
                />
              )
            : undefined,
        }}
      />

      {/* A banner only when not listed or inactive (listed is normal). */}
      {status ? (
        <StatusBanner
          tone={status.tone}
          title={status.title}
          detail={status.detail}
        />
      ) : null}
      {active ? null : (
        // Inactive: activating is this state's one primary action.
        <Button
          title="Activate business"
          size="large"
          icon="storefront"
          onPress={onActivate}
          loading={setStatus.isPending}
          disabled={offline}
        />
      )}

      <PlainSection title="Set up">
        <ListItem
          icon="edit"
          title="Edit profile"
          subtitle={profileLine || "Name, category, address, phone"}
          onPress={() =>
            router.push({ pathname: "/business/[id]/edit", params: { id } })
          }
        />
        <ListItem
          icon="location_on"
          title={b.location ? "Move pin" : "Set pin"}
          subtitle={
            b.location
              ? // The place in words; the raw coordinates only without an address.
                b.address || formatLatLng(b.location.lat, b.location.lng)
              : "No pin yet. Needed to show on the map."
          }
          onPress={() =>
            router.push({
              pathname: "/business/[id]/location",
              params: { id },
            })
          }
        />
        <ListItem
          icon="schedule"
          title="Opening hours"
          subtitle={todayText(b.hours)}
          onPress={() =>
            router.push({ pathname: "/business/[id]/hours", params: { id } })
          }
        />
      </PlainSection>

      <PlainSection
        // "Active" meant "not archived" and read as "open" (phone review
        // 2026-12-06); each row says whether it is open.
        title={
          activeQueues.length === 0
            ? "Queues"
            : activeQueues.length === 1
              ? "1 queue"
              : `${activeQueues.length} queues`
        }
        sub={
          activeQueues.length === 0
            ? "You need at least one to show on the map."
            : undefined
        }
      >
        {activeQueues.map((q) => (
          <ListItem
            key={q.id}
            icon="queue"
            title={q.name}
            // "Open · 14 waiting", "Paused", "Closed".
            subtitle={queueStateText(q.live)}
            onPress={() =>
              router.push({ pathname: "/queue/[id]", params: { id: q.id } })
            }
          />
        ))}
        <Button
          title={
            activeQueues.length === 0
              ? "Create your first queue"
              : "Create queue"
          }
          icon="add"
          variant={activeQueues.length === 0 ? "ink" : "outlined"}
          size={activeQueues.length === 0 ? "large" : "medium"}
          onPress={createQueue}
        />
      </PlainSection>
      {archivedQueues.length > 0 ? (
        <ExpandableSection
          title={`Archived (${archivedQueues.length})`}
          summary="Cannot be edited or joined"
          expanded={showArchived}
          onToggle={() => setShowArchived((s) => !s)}
        >
          {archivedQueues.map((q) => (
            <ListItem
              key={q.id}
              icon="archive"
              title={q.name}
              onPress={() =>
                router.push({ pathname: "/queue/[id]", params: { id: q.id } })
              }
            />
          ))}
        </ExpandableSection>
      ) : null}

      {b.myRole === "owner" ? (
        <PlainSection title="Money">
          <ListItem
            icon="receipt_long"
            title="Payments"
            subtitle="Reservations, Priority Passes, refunds and your share"
            onPress={() =>
              router.push(
                `/business/${encodeURIComponent(id)}/payments` as Href,
              )
            }
          />
        </PlainSection>
      ) : null}

      <PlainSection title="Public page">
        {b.myRole === "owner" ? (
          <AppSwitch
            label="Show public stats"
            description="Average wait and service time on your public page. Shown automatically after 14 days on the map."
            value={b.publicStats === true}
            onValueChange={(v) => void onPublicStats(v)}
            disabled={update.isPending || offline}
          />
        ) : null}
        <ListItem
          icon="storefront"
          title="View public page"
          subtitle="What customers see on the map"
          onPress={() =>
            router.push({ pathname: "/business/[id]/public", params: { id } })
          }
        />
      </PlainSection>
    </Screen>
  );
}
