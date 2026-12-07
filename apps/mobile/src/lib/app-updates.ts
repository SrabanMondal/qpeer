import Constants from "expo-constants";
import * as Updates from "expo-updates";

import { config } from "@/config";

/**
 * Pilot part 2: over-the-air updates (expo-updates, EAS Update). The app
 * checks at every launch without waiting, downloads a new update in the
 * background and runs it from the next cold start (app.config.ts
 * `updates`). Profile → About shows a quiet "Update ready" row to restart
 * sooner. In development builds and Expo Go updates are off: nothing shows.
 */

/** True once a newer update has been downloaded and waits for a restart. */
export function useUpdateReady(): boolean {
  const { isUpdatePending } = Updates.useUpdates();
  return Updates.isEnabled && isUpdatePending;
}

/** Restarts the app into the downloaded update (rejects when updates are off). */
export function restartIntoUpdate(): Promise<void> {
  return Updates.reloadAsync();
}

/** "1.0.0", plus the running update's short id when it is not the built-in one. */
export function versionText(): string {
  const version = Constants.expoConfig?.version ?? "unknown";
  const id = Updates.isEnabled && !Updates.isEmbeddedLaunch && Updates.updateId;
  return id ? `${version} · update ${id.slice(0, 8)}` : version;
}

export const PRODUCTION_API_URL =
  "https://qpeer-api-production.qpeer-api.workers.dev";

const SERVER_LABELS: Record<string, string> = {
  "https://qpeer-api-dev.qpeer-api.workers.dev": "Dev server",
  "https://qpeer-api-demo.qpeer-api.workers.dev": "Demo server",
};

/**
 * Which server a non-production build talks to ("Demo server"), for Profile
 * → About; null on production, where nothing is shown.
 */
export function serverLabel(apiUrl: string = config.apiUrl): string | null {
  if (apiUrl === PRODUCTION_API_URL) return null;
  return (
    SERVER_LABELS[apiUrl] ?? `Server ${apiUrl.replace(/^https?:\/\//, "")}`
  );
}
