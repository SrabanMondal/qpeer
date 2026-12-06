import { useEffect } from "react";
import { Appearance } from "react-native";

import { type StoredValue, useStored } from "@/lib/storage";

/** Profile → Appearance: Light, Dark, or follow the phone (System, default). */
export type ThemeChoice = StoredValue<"themeChoice">;

/** The person's choice; System until they pick one. */
export function useThemeChoice(): {
  choice: ThemeChoice;
  set: (c: ThemeChoice) => void;
} {
  const stored = useStored("themeChoice");
  return {
    choice: stored.value ?? "system",
    set: (c) => stored.set(c === "system" ? undefined : c),
  };
}

/**
 * Hands the choice to Android (`Appearance.setColorScheme`, the app's night
 * mode), so native parts follow it too: the status and navigation bar
 * icons, the Compose sheets and menus, system dialogs. Mounted once at the
 * root; a change applies at once. The splash is native and stays with the
 * phone's setting.
 */
export function useApplyThemeChoice(): void {
  const { choice } = useThemeChoice();
  useEffect(() => {
    Appearance.setColorScheme(choice === "system" ? "unspecified" : choice);
  }, [choice]);
}
