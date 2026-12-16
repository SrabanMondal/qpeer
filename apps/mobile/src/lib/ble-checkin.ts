import {
  type BleTicket,
  type BleWakeData,
  decideBle,
  isActiveState,
  placeName,
  TokenView,
} from "@qpeer/shared";
import { getAuth } from "@react-native-firebase/auth";

import { ApiError, apiFetch } from "@/lib/api/client";
import {
  type BleMemory,
  readStored,
  saveTicketView,
  writeStored,
} from "@/lib/storage";
import * as Beacon from "../../modules/qpeer-beacon";

/**
 * Bluetooth check-in (Bluetooth gate stage 2, slice 3; architecture §12):
 * the one place that starts and stops the beacon. The background task
 * (`ble-task.ts`), the app and the ticket screen (`use-ble-checkin.ts`) all
 * end in `reconcile`: it compares the tickets saved on this phone with what
 * the service does and corrects it. The rules are pure functions in
 * `packages/shared/src/ble-checkin.ts` (`decideBle`).
 *
 * No React and no screens here: it also runs headless, with the app closed.
 * Nothing throws, and a build without the native module does nothing. Never
 * log a ticket or its beacon.
 */

const EMPTY: BleMemory = { wakes: {}, muted: [], blocked: false };
/** Wake notes are dropped after this long (a ticket lasts a day at most). */
const WAKE_KEEP_MS = 24 * 3_600_000;
/** The one quick try for a missing secret: Android gives about 10 s in all. */
const WAKE_FETCH_MS = 4_000;
/** The app coming back asks the server about its tickets at most this often. */
const REFRESH_MIN_MS = 15_000;
/** The developer's beacon test (`app/beacon-test.tsx`) is left alone. */
const TEST_TOKEN_ID = "beacon-test";

type SavedBleTicket = BleTicket & { view: TokenView };

/** True from a sign-out until the next user: nothing is sent. */
let suspended = false;
/** This phone turned out not to advertise at all (until the app restarts). */
let unsupported = false;

export function isUnsupported(): boolean {
  return unsupported;
}

function currentUid(): string | null {
  return getAuth().currentUser?.uid ?? null;
}

async function memory(): Promise<BleMemory> {
  return (await readStored("bleCheckin")) ?? EMPTY;
}

/** Changes the memory; resolves when it is on disk (readers see it at once). */
async function remember(
  change: (m: BleMemory) => Partial<BleMemory>,
): Promise<void> {
  const m = await memory();
  await writeStored("bleCheckin", { ...m, ...change(m) });
}

/**
 * The tickets the beacon may be for: the signed-in user's, and any ticket a
 * wake message named (it came for this phone, whoever is signed in by now).
 * While Firebase does not know the user yet, the running one counts too.
 */
async function candidates(
  mem: BleMemory,
  runningId: string | null,
): Promise<SavedBleTicket[]> {
  const all = (await readStored("tickets")) ?? {};
  const uid = currentUid();
  const byId = new Map<string, SavedBleTicket>();
  for (const [owner, mine] of Object.entries(all)) {
    for (const { view, savedAt } of Object.values(mine)) {
      const wake = mem.wakes[view.id];
      const ours =
        owner === uid ||
        wake !== undefined ||
        (uid === null && view.id === runningId);
      const known = byId.get(view.id);
      if (!ours || (known && known.savedAt >= savedAt)) continue;
      byId.set(view.id, { view, savedAt, wake });
    }
  }
  return [...byId.values()];
}

/** The notification's Stop was tapped (maybe with JS dead): keep it here. */
async function takeUserStop(): Promise<void> {
  const id = Beacon.status().userStoppedTokenId;
  if (!id) return;
  await remember((m) => ({
    muted: m.muted.includes(id) ? m.muted : [...m.muted, id],
  }));
  Beacon.clearUserStop();
}

async function step(): Promise<void> {
  await takeUserStop();
  const s = Beacon.status();
  if (__DEV__ && s.running && s.tokenId === TEST_TOKEN_ID) return;
  const mem = await memory();
  const nowMs = Date.now();
  const action = decideBle({
    tickets: suspended ? [] : await candidates(mem, s.tokenId),
    muted: mem.muted,
    running: s.running ? { tokenId: s.tokenId, untilMs: s.untilMs } : null,
    nowMs,
  });
  if (action.do === "stop") {
    await Beacon.stop();
  } else if (action.do === "start") {
    const { view } = action.ticket;
    const { beacon } = view;
    // Without the permission Android refuses the service: the ticket screen
    // asks for it.
    if (!beacon || unsupported || !Beacon.hasAdvertisePermission()) return;
    await Beacon.start({
      serviceUuid: beacon.serviceUuid,
      ids: Beacon.windowsFor(beacon.secret, {
        nowMs,
        count: action.windows,
        windowSec: beacon.windowSec,
        epochSec: beacon.epochSec,
      }),
      placeName: placeName(view.queueName, view.businessName),
      tokenId: view.id,
      windowSec: beacon.windowSec,
      epochSec: beacon.epochSec,
    });
  }
}

/** One step at a time, so two callers never decide on the same old state. */
let chain: Promise<void> = Promise.resolve();

/** Makes the beacon match the saved tickets. Local only, no network call. */
export function reconcile(): Promise<void> {
  if (!Beacon.isAvailable()) return Promise.resolve();
  // A failed step (storage, native) must not stop the next ones.
  chain = chain.then(step).catch(() => undefined);
  return chain;
}

// The person tapped Stop in the notification, or the phone cannot advertise:
// the service must not go on saying "Checking you in".
Beacon.addStateListener((s) => {
  if (
    s.running &&
    (s.lastError === "advertiser_unavailable" ||
      s.lastError === "advertise_failed_feature_unsupported")
  ) {
    unsupported = true;
    void Beacon.stop().catch(() => undefined);
  } else if (!s.running && s.userStoppedTokenId) {
    void reconcile();
  }
});

// ---------- asking the server ----------

/** Saves a fresh view of a ticket; a ticket the server refuses is let go. */
async function refreshTicket(id: string): Promise<void> {
  const uid = currentUid();
  if (!uid) return;
  // The asking time: a wake that arrives meanwhile is newer than the answer.
  const askedAt = Date.now();
  try {
    const view = await apiFetch(
      `/v1/tokens/${encodeURIComponent(id)}`,
      TokenView,
    );
    await saveTicketView(uid, view, askedAt);
  } catch (e) {
    if (!(e instanceof ApiError) || (e.status !== 403 && e.status !== 404)) {
      return; // Offline or a server problem: keep what we know.
    }
    await remember((m) => {
      const { [id]: _gone, ...wakes } = m.wakes;
      return { wakes };
    });
    const saved = (await readStored("tickets"))?.[uid]?.[id];
    if (saved) {
      const { beacon: _secret, ...rest } = saved.view;
      await saveTicketView(uid, { ...rest, beaconOff: true }, askedAt);
    }
  }
}

let refreshedAt = 0;

/**
 * Asks the server about every ticket the beacon may be for, so one that
 * ended while the app was closed (and whose stop wake got lost) is stopped.
 */
export async function refreshTickets(force = false): Promise<void> {
  if (!Beacon.isAvailable()) return;
  const now = Date.now();
  if (!force && now - refreshedAt < REFRESH_MIN_MS) return;
  refreshedAt = now;
  const s = Beacon.status();
  const ids = (await candidates(await memory(), s.tokenId))
    .filter((t) => t.view.beacon && isActiveState(t.view.state))
    .map((t) => t.view.id);
  for (const id of ids) await refreshTicket(id);
  await reconcile();
}

// ---------- what happens ----------

/**
 * A wake message arrived. `ble_start` starts from the saved ticket before
 * any network call (Android lets the app start the service for about 10 s);
 * only a ticket saved without its secret is asked for, once and quickly.
 */
export async function handleWake(wake: BleWakeData): Promise<void> {
  if (!Beacon.isAvailable()) return;
  const at = Date.now();
  const m = await memory();
  // `writeStored` changes the value in memory at once, so the step below
  // sees it; only the disk write is waited for at the end.
  const stored = writeStored("bleCheckin", {
    ...m,
    wakes: {
      ...Object.fromEntries(
        Object.entries(m.wakes).filter(([, w]) => at - w.at < WAKE_KEEP_MS),
      ),
      [wake.tokenId]: { kind: wake.kind, at },
    },
    // An ended ticket needs no mute any more.
    muted:
      wake.kind === "ble_stop" && !isActiveState(wake.state)
        ? m.muted.filter((id) => id !== wake.tokenId)
        : m.muted,
  });
  await reconcile();
  if (wake.kind === "ble_start") {
    const known = (await candidates(await memory(), wake.tokenId)).some(
      (t) => t.view.id === wake.tokenId && t.view.beacon,
    );
    if (!known) {
      await Promise.race([
        refreshTicket(wake.tokenId),
        new Promise<void>((resolve) => setTimeout(resolve, WAKE_FETCH_MS)),
      ]);
      await reconcile();
    }
  }
  await stored;
}

/** Sign-out (before it happens): stop, and forget what the wakes said. */
export async function stopForSignOut(): Promise<void> {
  if (!Beacon.isAvailable()) return;
  suspended = true;
  await remember(() => ({ wakes: {} }));
  await reconcile();
}

/** There is a user (again), or the app is back on screen. */
export function resume(): void {
  suspended = false;
}

/**
 * The ticket screen's one action: the permission, then Bluetooth, then the
 * beacon. Also takes back a Stop from the notification.
 */
export async function turnOn(tokenId: string): Promise<void> {
  if (!Beacon.isAvailable()) return;
  try {
    await reconcile(); // takes a fresh Stop note first
    await remember((m) => ({ muted: m.muted.filter((id) => id !== tokenId) }));
    if (!Beacon.hasAdvertisePermission()) {
      const answer = await Beacon.askAdvertisePermission();
      await remember(() => ({ blocked: answer === "blocked" }));
      if (answer !== "granted") return;
    }
    if (!Beacon.isBluetoothOn()) {
      // Refused or no dialog: the service still starts and waits for it.
      await Beacon.requestEnableBluetooth().catch(() => false);
    }
    await reconcile();
  } catch {
    // The ticket works without it.
  }
}
