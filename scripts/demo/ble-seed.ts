/**
 * Bluetooth gate demo seed (stage 1, 2026-12-14).
 *
 *   node scripts/demo/ble-seed.ts --env demo
 *   node scripts/demo/ble-seed.ts --local [--key <path to demo-key.json>]
 *   node scripts/demo/ble-seed.ts --env demo --bind QPDEMO01=2
 *
 * Without --bind it resets the room "Demo · Eye Clinic Room 1" near
 * Residency Road (approved, open, autoNext on, about 3 min a person):
 * 4 named tickets, #1 called, QPDEMO01 → #1 and QPDEMO02 → #2, and a new
 * receiver token, which goes to the gitignored
 * `tools/crowd-counter/.env.ble` (never printed). Re-running it starts the
 * room over and revokes the old token.
 *
 * With --bind (one or more `BEACON=<ticket number>`) it only moves beacon
 * ids to tickets of the current session, so one phone can play "the
 * current person" and then "the next person". Add --reset to start over
 * with those bindings instead.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadSigner, OWNER_SUB } from "./lib/jwt.ts";
import {
  assertTarget,
  log,
  makeApi,
  must,
  REPO_ROOT,
  resolveTarget,
} from "./lib/target.ts";

const { values } = parseArgs({
  options: {
    env: { type: "string" },
    local: { type: "boolean", default: false },
    "base-url": { type: "string" },
    key: { type: "string" },
    out: { type: "string" },
    bind: { type: "string", multiple: true },
    reset: { type: "boolean", default: false },
    budget: { type: "string", default: "10" },
    help: { type: "boolean", default: false },
  },
});

if (values.help) {
  console.log(
    "node scripts/demo/ble-seed.ts --env demo | --local [--bind QPDEMO01=2 ...] [--reset] [--key secrets/demo-key.json] [--out tools/crowd-counter/.env.ble]",
  );
  process.exit(0);
}

/** Answer of POST /v1/demo/ble/seed (packages/shared/src/ble.ts). */
interface BleSeedAnswer {
  businessName: string;
  queueId: string;
  token: string | null;
  tickets: {
    label: string;
    name: string | null;
    state: string;
    beaconIds: string[];
  }[];
}

const DEFAULT_OUT = path.join(REPO_ROOT, "tools", "crowd-counter", ".env.ble");

function parseBinds(list: string[] | undefined) {
  return (list ?? []).map((s) => {
    const m = /^([A-Za-z0-9]{8})=#?(\d{1,5})$/.exec(s.trim());
    if (!m?.[1] || !m[2]) {
      throw new Error(
        `--bind ${JSON.stringify(s)}: expected BEACON=<ticket number>, e.g. QPDEMO01=2`,
      );
    }
    return { beaconId: m[1].toUpperCase(), number: Number(m[2]) };
  });
}

async function main() {
  const target = resolveTarget({
    env: values.env,
    local: values.local,
    baseUrl: values["base-url"],
  });
  const bind = parseBinds(values.bind);
  const reset = bind.length === 0 || values.reset;
  const api = makeApi(target, Number(values.budget));
  const signer = loadSigner(values.key);
  const env = await assertTarget(api, target);
  log(
    `ble seed → ${target.baseUrl.origin} (env ${env}): ${reset ? "reset the room" : "rebind only"}`,
  );
  const owner = signer.token(OWNER_SUB, { registered: true });
  const s = must(
    await api.req<BleSeedAnswer>(
      "POST",
      "/v1/demo/ble/seed",
      "/demo/ble/seed",
      owner,
      { reset, bind },
    ),
    "ble seed",
  );
  log(`${s.businessName} (queue ${s.queueId})`);
  for (const t of s.tickets) {
    const beacons = t.beaconIds.length ? ` ← ${t.beaconIds.join(", ")}` : "";
    log(`  #${t.label} ${t.name ?? ""} · ${t.state}${beacons}`);
  }
  if (s.token !== null) {
    if (!/^qpb_[A-Za-z0-9_-]+$/.test(s.token)) {
      throw new Error("ble seed: unexpected token shape");
    }
    const lines = [
      `# Bluetooth gate demo receiver, written by scripts/demo/ble-seed.ts on ${new Date().toISOString()} (env ${env}).`,
      "# Secret: gitignored; never commit, paste or print it. A new reset revokes this token.",
      `QPEER_API_URL=${target.baseUrl.origin}`,
      `BLE_TOKEN=${s.token}`,
    ];
    const out = values.out ? path.resolve(values.out) : DEFAULT_OUT;
    writeFileSync(out, `${lines.join("\n")}\n`, { mode: 0o600 });
    log(`wrote the API URL and the receiver token to ${out} (not printed)`);
  } else {
    log("bindings changed; the receiver token in .env.ble stays valid");
  }
  log(`done: ${api.budget.used} requests`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
