import { DisplayName } from "@qpeer/shared";
import { type Href, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";

import { PlainSection } from "@/components/plain-section";
import { ThemedText } from "@/components/themed-text";
import {
  Button,
  ConfirmDialog,
  ErrorState,
  InfoRow,
  ListItem,
  LoadingState,
  ModeSwitch,
  Screen,
  Segmented,
  TextField,
} from "@/components/ui";
import { RIPPLE_ALPHA, Spacing, Target } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useDevMapSeed, useMyPayments, useUpdateMe } from "@/lib/api";
import {
  restartIntoUpdate,
  serverLabel,
  useUpdateReady,
  versionText,
} from "@/lib/app-updates";
import { authErrorMessage, providerOf, useAuth } from "@/lib/auth";
import { errorText } from "@/lib/error-messages";
import { type FieldErrors, useFieldErrors } from "@/lib/form";
import { goHome, useAppMode, useModeToggle } from "@/lib/mode";
import { usePaymentsEnabled } from "@/lib/payments-switch";
import { openBatterySettings } from "@/lib/push";
import { type ThemeChoice, useThemeChoice } from "@/lib/theme-choice";
import { showErrorToast, showToast } from "@/lib/toast";
import { useBackPressGuard } from "@/lib/unsaved-changes";

/** Profile → Appearance: the app's theme; System follows the phone. */
const THEME_CHOICES: readonly { value: ThemeChoice; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

function validateDisplayName(name: string): FieldErrors {
  return DisplayName.safeParse(name).success
    ? {}
    : { name: "Enter a name of 1 to 60 letters." };
}

const PROVIDER_LABELS: Record<string, string> = {
  anonymous: "Guest (not signed in)",
  "google.com": "Google",
  phone: "Phone",
};

function signInMethod(provider: string): string {
  return provider
    .split(", ")
    .map((p) => PROVIDER_LABELS[p] ?? p)
    .join(", ");
}

/**
 * IDN-06 profile, IDN-08 mode switch, sign in/out (guide §4.5, plain
 * utility). Job: switch mode, check or change the name, reach payments,
 * sign in or out. Developer tools only in dev builds.
 */
export default function ProfileTab() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const { me } = useAppMode();
  const { mode, registered, switching, change } = useModeToggle();
  const updateMe = useUpdateMe();
  const theme = useTheme();
  const appearance = useThemeChoice();
  // Pilot: with payments off "My payments" shows only to someone who has
  // old payments (refunds, past passes) to look at.
  const payments = usePaymentsEnabled();
  const pastPayments = useMyPayments(!payments);
  const showPayments =
    payments || (pastPayments.data?.pages[0]?.items.length ?? 0) > 0;

  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState("");
  const nameForm = useFieldErrors(validateDisplayName);
  const [signingOut, setSigningOut] = useState(false);

  const profile = me.data?.user;
  const nameDirty = editingName && name !== (profile?.displayName ?? "");
  const closeNameEditor = useCallback(() => setEditingName(false), []);
  // B8: Android back while the name has unsaved edits asks first.
  useBackPressGuard(nameDirty, closeNameEditor);

  const startEditName = () => {
    setName(profile?.displayName ?? "");
    nameForm.reset();
    setEditingName(true);
  };

  const saveName = async () => {
    if (!nameForm.validateAll(name)) return;
    try {
      await updateMe.mutateAsync({ displayName: name.trim() });
      setEditingName(false);
      showToast({ title: "Name saved", tone: "success" });
    } catch (e) {
      nameForm.showErrors({ name: errorText(e) });
    }
  };

  const onSignOut = async () => {
    const ok = await ConfirmDialog.show({
      title: "Sign out?",
      message:
        "You will continue as a guest. Your businesses stay in your account.",
      confirmLabel: "Sign out",
    });
    if (!ok) return;
    setSigningOut(true);
    try {
      await signOut();
      goHome("customer");
    } catch (e) {
      showToast({
        title: "Could not sign out",
        message: authErrorMessage(e),
        tone: "danger",
      });
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <Screen
      bottomInset={false}
      refreshing={me.isRefetching}
      onRefresh={() => {
        void me.refetch();
      }}
    >
      <PlainSection
        title="Mode"
        sub={
          registered
            ? undefined
            : "Business mode needs an account. Choosing it asks you to sign in first."
        }
      >
        <View style={styles.switchRow}>
          <View style={styles.flex}>
            <ModeSwitch
              mode={mode}
              onChange={(m) => {
                void change(m);
              }}
              disabled={switching}
            />
          </View>
          {switching ? (
            <ActivityIndicator
              color={theme.action}
              accessibilityLabel="Switching mode"
            />
          ) : null}
        </View>
      </PlainSection>

      <PlainSection title="Appearance">
        <Segmented
          accessibilityLabel="Appearance"
          options={THEME_CHOICES}
          value={appearance.choice}
          onChange={appearance.set}
        />
      </PlainSection>

      <PlainSection title="You">
        {me.isError && !profile ? (
          <ErrorState
            title="Could not load your profile"
            error={me.error}
            onRetry={() => me.refetch()}
            retrying={me.isFetching}
          />
        ) : !profile ? (
          <LoadingState />
        ) : (
          <View>
            {editingName ? (
              <View style={styles.gap}>
                <TextField
                  label="Your name"
                  value={name}
                  onChangeText={(v) => {
                    setName(v);
                    nameForm.revalidate(v, "name");
                  }}
                  error={nameForm.errors.name}
                  autoFocus
                  maxLength={60}
                  autoCapitalize="words"
                  returnKeyType="done"
                  onSubmitEditing={saveName}
                  hint="Staff see it in their console when you join."
                />
                <View style={styles.editActions}>
                  <Button
                    title="Cancel"
                    variant="link"
                    onPress={() => setEditingName(false)}
                    disabled={updateMe.isPending}
                  />
                  <Button
                    title="Save name"
                    onPress={saveName}
                    loading={updateMe.isPending}
                  />
                </View>
              </View>
            ) : (
              <Pressable
                onPress={startEditName}
                accessibilityRole="button"
                accessibilityLabel={`Name: ${profile.displayName ?? "not set"}. Edit name`}
                android_ripple={{ color: theme.onSurface, alpha: RIPPLE_ALPHA }}
                style={[styles.nameRow, { borderBottomColor: theme.outline }]}
              >
                <View style={styles.flex}>
                  <ThemedText type="small" themeColor="muted">
                    Name
                  </ThemedText>
                  <ThemedText type="bodyStrong">
                    {profile.displayName ?? "Not set"}
                  </ThemedText>
                </View>
                <ThemedText type="bodyStrong" style={styles.underline}>
                  Edit
                </ThemedText>
              </Pressable>
            )}
            {profile.email ? (
              <InfoRow label="Email" value={profile.email} />
            ) : null}
            {profile.phone ? (
              <InfoRow label="Phone" value={profile.phone} />
            ) : null}
            <InfoRow
              label="Signed in with"
              value={signInMethod(providerOf(user))}
            />
          </View>
        )}
      </PlainSection>

      {showPayments ? (
        <PlainSection title="Payments">
          <ListItem
            icon="receipt_long"
            title="My payments"
            subtitle={
              user?.isAnonymous
                ? "Sign in to reserve or buy a Priority Pass"
                : "Reservations, passes, refunds"
            }
            onPress={() => router.push("/payments" as Href)}
          />
        </PlainSection>
      ) : null}

      {Platform.OS === "android" ? (
        <PlainSection title="Alerts">
          <ListItem
            icon="battery_saver"
            title="Alerts and battery"
            subtitle="Let QPeer run in the background so alerts arrive on time"
            onPress={() => void openBatterySettings()}
          />
        </PlainSection>
      ) : null}

      <PlainSection title="Account">
        {user?.isAnonymous ? (
          <Button
            title="Sign in"
            icon="login"
            size="large"
            onPress={() => router.push("/sign-in")}
          />
        ) : user ? (
          <View style={styles.start}>
            <Button
              title="Sign out"
              icon="logout"
              variant="danger"
              onPress={onSignOut}
              loading={signingOut}
            />
          </View>
        ) : null}
        {profile ? (
          <InfoRow label="User ID" value={profile.id} selectable />
        ) : null}
      </PlainSection>

      <AboutSection />

      {__DEV__ ? (
        <PlainSection title="Developer">
          <ListItem
            icon="map"
            title="Map check"
            subtitle="Mapbox test map on Jammu"
            onPress={() => router.push("/map-check")}
          />
          <ListItem
            icon="bluetooth"
            title="Beacon test"
            subtitle="Advertise a test id from the beacon module"
            onPress={() => router.push("/beacon-test" as Href)}
          />
          <DemoMapTools />
        </PlainSection>
      ) : null}
    </Screen>
  );
}

/**
 * Pilot part 2: the app version, a quiet "Update ready" row once an
 * over-the-air update has downloaded (it also runs by itself from the next
 * cold start), and which server a non-production build uses.
 */
function AboutSection() {
  const updateReady = useUpdateReady();
  const server = serverLabel();

  const onRestart = () => {
    restartIntoUpdate().catch((e: unknown) => {
      showErrorToast("Could not restart", e);
    });
  };

  return (
    <PlainSection title="About">
      {updateReady ? (
        <ListItem
          icon="restart_alt"
          title="Update ready"
          subtitle="Restart QPeer to use the new version"
          onPress={onRestart}
        />
      ) : null}
      <InfoRow label="Version" value={versionText()} selectable />
      {server ? (
        <ThemedText type="small" themeColor="muted">
          {server}
        </ThemedText>
      ) : null}
    </PlainSection>
  );
}

/**
 * Dev builds only: add/remove the 8 "Demo · " businesses around Jammu on a
 * local Worker (`wrangler dev`; POST /v1/dev/seed-map, /unseed-map are 404 on
 * demo and production). Needs a signed-in account.
 */
function DemoMapTools() {
  const { seed, unseed } = useDevMapSeed();
  const busy = seed.isPending || unseed.isPending;

  const onSeed = async () => {
    const ok = await ConfirmDialog.show({
      title: "Add demo businesses?",
      message:
        "Adds 8 “Demo · ” businesses with open queues around Jammu on the local server. Everyone using the local server sees them.",
      confirmLabel: "Add",
      destructive: false,
    });
    if (!ok) return;
    try {
      const r = await seed.mutateAsync();
      showToast({
        title: "Demo businesses added",
        message: `${r.businesses} businesses, ${r.queues} queues (${r.created} new).`,
        tone: "success",
      });
    } catch (e) {
      showErrorToast("Could not add demo businesses", e);
    }
  };

  const onUnseed = async () => {
    const ok = await ConfirmDialog.show({
      title: "Remove demo businesses?",
      message:
        "Deletes every “Demo · ” business, its queues and tickets from the local server.",
      confirmLabel: "Remove",
    });
    if (!ok) return;
    try {
      const r = await unseed.mutateAsync();
      showToast({
        title: "Demo businesses removed",
        message: `${r.businesses} removed.`,
        tone: "success",
      });
    } catch (e) {
      showErrorToast("Could not remove demo businesses", e);
    }
  };

  return (
    <>
      <ListItem
        icon="add_location_alt"
        title="Add demo businesses"
        subtitle={seed.isPending ? "Adding…" : "8 demo places around Jammu"}
        onPress={busy ? undefined : () => void onSeed()}
      />
      <ListItem
        icon="wrong_location"
        title="Remove demo businesses"
        subtitle={unseed.isPending ? "Removing…" : "Deletes the demo places"}
        onPress={busy ? undefined : () => void onUnseed()}
      />
    </>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.two, paddingBottom: Spacing.two },
  switchRow: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  editActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: Spacing.two,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    minHeight: Target.primary,
    paddingVertical: Spacing.two,
    borderBottomWidth: 1,
  },
  underline: { textDecorationLine: "underline" },
  start: { alignItems: "flex-start" },
  flex: { flex: 1 },
});
