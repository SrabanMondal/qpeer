import { Stack } from "expo-router";

import { useTheme } from "@/hooks/use-theme";

export const unstable_settings = { initialRouteName: "index" };

/**
 * The Home tab's own stack (design guide §4.2): Home, then search and its
 * results on top, with the navigation bar still under them. Both screens
 * draw their own top: Home has no app bar, search has the search bar.
 */
export default function HomeStack() {
  const theme = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: theme.surface },
      }}
    />
  );
}
