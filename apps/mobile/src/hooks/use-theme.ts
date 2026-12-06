/**
 * Learn more about light and dark modes:
 * https://docs.expo.dev/guides/color-schemes/
 */

import { Colors, type ThemeColors } from "@/constants/theme";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { useThemeChoice } from "@/lib/theme-choice";

/**
 * Dark or light: the person's choice in Profile → Appearance, or the
 * phone's setting with System (the default).
 */
export function useIsDark(): boolean {
  const { choice } = useThemeChoice();
  const system = useColorScheme();
  return choice === "system" ? system === "dark" : choice === "dark";
}

/** The colour tokens for the current light/dark scheme. */
export function useTheme(): ThemeColors {
  return useIsDark() ? Colors.dark : Colors.light;
}
