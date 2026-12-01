import { Tabs } from "expo-router/js-tabs";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HeaderModeSwitch } from "@/components/header-mode-switch";
import { ThemedView } from "@/components/themed-view";
import { Icon, type IconName, LoadingState } from "@/components/ui";
import { Radius, Spacing, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useActiveTickets } from "@/lib/active-ticket";
import { useAuth } from "@/lib/auth";
import { useAppMode } from "@/lib/mode";

/** Longest wait for the first /v1/me answer before the tabs open anyway. */
const STARTUP_WAIT_MS = 2500;

/** Navigation bar (design guide §2): 56 × 28 dp pill indicator, 72 dp tall bar. */
const INDICATOR_W = 56;
const INDICATOR_H = 28;
const BAR_HEIGHT = 72;

/**
 * Navigation bar item icon: selected = filled icon on a `surfaceHigh` pill;
 * unselected = outlined icon. The tab bar draws this twice (selected and
 * not) and cross-fades between them.
 */
function tabIcon(name: IconName, dot = false) {
  return function TabIcon({ focused }: { focused: boolean }) {
    return <TabIconPill name={name} focused={focused} dot={dot} />;
  };
}

/** The green dot on the Queue tab while a ticket is active (design guide §5). */
const DOT = 8;

function TabIconPill({
  name,
  focused,
  dot,
}: {
  name: IconName;
  focused: boolean;
  dot: boolean;
}) {
  const theme = useTheme();
  return (
    <View
      style={[
        tabStyles.pill,
        focused && { backgroundColor: theme.surfaceHigh },
      ]}
    >
      <Icon
        name={name}
        size={22}
        filled={focused}
        color={focused ? "onSurface" : "muted"}
      />
      {dot ? (
        <View style={[tabStyles.dot, { backgroundColor: theme.you }]} />
      ) : null}
    </View>
  );
}

const tabStyles = StyleSheet.create({
  pill: {
    width: INDICATOR_W,
    height: INDICATOR_H,
    borderRadius: Radius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: {
    position: "absolute",
    top: Spacing.half,
    right: 14,
    width: DOT,
    height: DOT,
    borderRadius: Radius.full,
  },
});

/**
 * Bottom tabs (design guide §4). Customer: Home, Queue, Profile. Business:
 * Queue, Business, Insights, Profile. Tabs of the other mode are hidden with
 * `href: null`; tabs whose step is not built show a placeholder card.
 */
export default function TabsLayout() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { initializing } = useAuth();
  const { mode, me, registered } = useAppMode();
  const [waitedLongEnough, setWaitedLongEnough] = useState(false);
  // Once the tabs are shown they stay shown (B1). Before, a refetch of /v1/me
  // without data reset the query to "pending", which put "Starting…" back,
  // unmounted the tabs, and the remounted screens refetched again: a loop.
  const [opened, setOpened] = useState(false);
  const ticketActive = useActiveTickets(mode !== "business").length > 0;

  // A registered user may have chosen Business mode: briefly wait for the
  // first /v1/me answer so the wrong set of tabs does not flash. Never block
  // on the network: on the first failure (e.g. offline) or after 2.5 s, open
  // in Customer mode and switch when /v1/me arrives.
  const settled =
    !initializing &&
    (!registered ||
      me.data !== undefined ||
      me.isError ||
      me.failureCount > 0 ||
      waitedLongEnough);
  // Latch during render (React's "derived state" pattern, no extra effect).
  if (settled && !opened) setOpened(true);

  useEffect(() => {
    if (initializing) return;
    const timer = setTimeout(() => setWaitedLongEnough(true), STARTUP_WAIT_MS);
    return () => clearTimeout(timer);
  }, [initializing]);

  if (!opened && !settled) {
    return (
      <ThemedView style={{ flex: 1, justifyContent: "center" }}>
        <LoadingState label="Starting…" />
      </ThemedView>
    );
  }

  const business = mode === "business";
  const customerOnly = business ? null : undefined;
  const businessOnly = business ? undefined : null;

  return (
    <Tabs
      screenOptions={{
        // Navigation bar on the platform tab bar (colours and sizes only):
        // surface with a hairline on top, labels always shown.
        tabBarActiveTintColor: theme.onSurface,
        tabBarInactiveTintColor: theme.muted,
        tabBarStyle: {
          backgroundColor: theme.surface,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: theme.outline,
          height: BAR_HEIGHT + insets.bottom,
        },
        tabBarItemStyle: { paddingTop: Spacing.twoHalf },
        tabBarIconStyle: { width: INDICATOR_W, height: INDICATOR_H },
        tabBarLabelStyle: { ...Type.navLabel, marginTop: Spacing.half },
        headerStyle: { backgroundColor: theme.surface },
        headerShadowVisible: false,
        headerTintColor: theme.onSurface,
        headerTitleStyle: { ...Type.title },
        sceneStyle: { backgroundColor: theme.surface },
      }}
    >
      <Tabs.Screen
        name="(home)"
        options={{
          title: "Home",
          href: customerOnly,
          // Home and search draw their own tops (design guide §4.2).
          headerShown: false,
          // The search keyboard gets the whole bottom of the screen.
          tabBarHideOnKeyboard: true,
          tabBarIcon: tabIcon("home"),
        }}
      />
      <Tabs.Screen
        name="queue"
        options={{
          title: "Queue",
          headerTitle: business ? "Queue console" : "Your tickets",
          tabBarIcon: business
            ? tabIcon("queue")
            : tabIcon("confirmation_number", ticketActive),
          tabBarAccessibilityLabel:
            !business && ticketActive
              ? "Queue, you have an active ticket"
              : undefined,
        }}
      />
      <Tabs.Screen
        name="business"
        options={{
          title: "Business",
          headerTitle: "My businesses",
          href: businessOnly,
          tabBarIcon: tabIcon("storefront"),
          // The mode toggle sits in the top app bar (business-interface.jpg).
          // B3: title on the left takes the free space and truncates; the
          // toggle is compact on the right and never shrinks.
          headerTitleAlign: "left",
          headerTitleContainerStyle: { flex: 1, maxWidth: "100%" },
          headerRightContainerStyle: { flexGrow: 0, flexBasis: "auto" },
          headerRight: () => <HeaderModeSwitch />,
        }}
      />
      <Tabs.Screen
        name="insights"
        options={{
          title: "Insights",
          href: businessOnly,
          tabBarIcon: tabIcon("insights"),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: "Profile", tabBarIcon: tabIcon("person") }}
      />
    </Tabs>
  );
}
