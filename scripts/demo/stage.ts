/**
 * Stage demo at MIET (2026-12-19): hands-free check-in and the auto call,
 * with one terminal command during the show and no business-side taps.
 * Run sheet: tools/crowd-counter/BLE_DEMO.md, "Stage demo (MIET)".
 *
 *   node scripts/demo/stage.ts --env demo prepare [--lat <deg> --lng <deg>]
 *   node scripts/demo/stage.ts --env demo step
 *   node scripts/demo/stage.ts --env demo status
 *   node scripts/demo/stage.ts --env demo rehearse [--lat <deg> --lng <deg>]
 *   (--local instead of --env demo: a local `wrangler dev`)
 *
 * prepare: preflight (API health, D1 rows written in the last 24 h, the laptop's
 *   Bluetooth adapter, phones on adb if any, no rehearsal dashboard
 *   running), then the room starts over: #1 at the counter (called and
 *   checked in by its demo beacon QPDEMO01), #2 waiting (QPDEMO02),
 *   auto-next on, 3 min a person, a new receiver token in the gitignored
 *   tools/crowd-counter/.env.ble (never printed). No history seed.
 * step: the staff Next (#1 served, #2 called), then the gate's `arrived` for
 *   QPDEMO02, so #2 is at the counter; QPeer's early call reaches #3 36 s
 *   later. Only from that starting point.
 * status: the room: at the counter, waiting, the early call.
 * rehearse: like prepare, with #3 and #4 as pretend people bound to the
 *   virtual phones QPDEMO03 / QPDEMO04; start the dashboard with
 *   --rehearse. The live dashboard refuses a rehearsal token file, and a
 *   later prepare revokes its token.
 * arrive <n>: last-resort fallback when the laptop does not hear a phone:
 *   binds the demo id QPDEMO0<n> to ticket #n and sends the gate's
 *   `arrived` for it, exactly as if the phone had been heard at the door.
 *
 *   node scripts/demo/stage.ts --env demo arrive 3
 * --lat/--lng pin the room somewhere else (a home rehearsal); the default is
 * the public MIET point. A location given here is never printed.
 * PowerShell drops npm's `--`, so call node directly.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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
  type Target,
} from "./lib/target.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: "string" },
    local: { type: "boolean", default: false },
    "base-url": { type: "string" },
    key: { type: "string" },
    lat: { type: "string" },
    lng: { type: "string" },
    out: { type: "string" },
    "skip-phones": { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

const USAGE = `node scripts/demo/stage.ts --env demo | --local  prepare | step | status | rehearse | arrive <n>
  prepare / rehearse: [--lat <deg> --lng <deg>] (pin elsewhere; never printed)
  prepare: [--skip-phones] (no adb check)
  all: [--out <token file>] (default tools/crowd-counter/.env.ble; the dashboard's --ble-env)`;
const COMMANDS = ["prepare", "step", "status", "rehearse", "arrive"] as const;
type Command = (typeof COMMANDS)[number];

const CROWD_DIR = path.join(REPO_ROOT, "tools", "crowd-counter");
const API_DIR = path.join(REPO_ROOT, "apps", "api");
const ENV_BLE = values.out
  ? path.resolve(values.out)
  : path.join(CROWD_DIR, ".env.ble");
/** `demoQueueId(BLE_DEMO_INDEX, 1)` in apps/api/src/modules/demo/catalog.ts. */
const ROOM_QUEUE_ID = "de300001-0000-4000-8000-000000002011";
const ROOM_PER_PERSON_MIN = 3;
const EARLY_CALL_S = Math.round(0.2 * ROOM_PER_PERSON_MIN * 60);
/** D1 free plan: 100k rows written a day, account-wide (hit on 2026-12-18). */
const D1_DAILY_LIMIT = 100_000;
const D1_WARN_AT = 70_000;
const DASHBOARD = "http://127.0.0.1:8000";

// ---------- shapes (packages/shared) ----------

interface SeedAnswer {
  businessName: string;
  queueId: string;
  token: string | null;
  tickets: { label: string; name: string | null; state: string }[];
}
interface GateTicket {
  label: string;
  name: string | null;
  arrivedAt: number | null;
  hereAt: number | null;
  comeNowAt: number | null;
}
interface EventAnswer {
  outcome: string;
  label: string | null;
  served: string[];
  called: string | null;
  state: {
    roomName: string;
    perPersonMs: number;
    current: GateTicket | null;
    next: GateTicket | null;
    earlyCall: {
      forLabel: string;
      dueAt: number;
      sentAt: number | null;
      sentTo: string | null;
    } | null;
  };
}
interface ConsoleTicket {
  label: string;
  holderName?: string | null;
  method: string;
  calledAt: number | null;
  arrivedAt?: number | null;
  hereAt?: number | null;
}
interface ConsoleAnswer {
  status: string;
  serving: ConsoleTicket[];
  waiting: ConsoleTicket[];
  earlyCall?: {
    forLabel: string;
    dueAt: number;
    sentAt: number | null;
    sentTo: string | null;
  } | null;
}

// ---------- small helpers ----------

const hms = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", { hour12: false });

/**
 * Stops with a message. Thrown, not process.exit: exiting with fetch sockets
 * still open trips a libuv assertion on Windows.
 */
function fail(msg: string): never {
  throw new Error(msg);
}

function pinFromArgs(): { lat: number; lng: number } | undefined {
  if (values.lat === undefined && values.lng === undefined) return undefined;
  const lat = Number(values.lat);
  const lng = Number(values.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    fail("--lat and --lng go together, as decimal degrees.");
  }
  return { lat, lng };
}

function readEnvBle(): Record<string, string> {
  if (!existsSync(ENV_BLE)) {
    fail(`No ${ENV_BLE}: run prepare (or rehearse) first.`);
  }
  const out: Record<string, string> = {};
  for (const raw of readFileSync(ENV_BLE, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const i = line.indexOf("=");
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

function writeEnvBle(
  target: Target,
  env: string,
  token: string,
  mode: "live" | "rehearsal",
) {
  if (!/^qpb_[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error("seed: unexpected token shape");
  }
  const lines = [
    `# Bluetooth gate receiver, written by scripts/demo/stage.ts on ${new Date().toISOString()} (env ${env}).`,
    "# Secret: gitignored; never commit, paste or print it. The next prepare/rehearse revokes this token.",
    `QPEER_API_URL=${target.baseUrl.origin}`,
    `BLE_TOKEN=${token}`,
    `QPEER_QUEUE_ID=${ROOM_QUEUE_ID}`,
    `STAGE_MODE=${mode}`,
  ];
  writeFileSync(ENV_BLE, `${lines.join("\n")}\n`, { mode: 0o600 });
}

/**
 * Runs a local tool; never throws (a missing tool is an answer too). `npx`
 * is a .cmd on Windows and needs a shell; its arguments here are constants.
 */
function run(cmd: string, args: string[], cwd = REPO_ROOT, timeout = 60_000) {
  const viaShell = process.platform === "win32" && cmd === "npx";
  const opts = { cwd, encoding: "utf8" as const, timeout };
  const r = viaShell
    ? spawnSync([cmd, ...args].join(" "), { ...opts, shell: true })
    : spawnSync(cmd, args, opts);
  return {
    ok: r.status === 0,
    out: `${r.stdout ?? ""}`,
    err: `${r.stderr ?? ""}${r.error ? String(r.error) : ""}`,
  };
}

// ---------- preflight (read only) ----------

/** rows_written_24h of the demo D1 (wrangler d1 info), or null. */
function d1RowsWritten(): number | null {
  const r = run(
    "npx",
    ["wrangler", "d1", "info", "DB", "--env", "demo", "--json"],
    API_DIR,
    90_000,
  );
  if (!r.ok) return null;
  const m = /"rows_written_24h"\s*:\s*(\d+)/.exec(r.out);
  return m?.[1] ? Number(m[1]) : null;
}

function checkD1(target: Target) {
  if (target.env === "local") {
    log("D1: local database, no daily limit");
    return;
  }
  const rows = d1RowsWritten();
  if (rows === null) {
    log(
      "D1: WARN could not read rows written (is wrangler logged in?). Check: cd apps/api; npx wrangler d1 info DB --env demo",
    );
    return;
  }
  const pct = Math.round((rows / D1_DAILY_LIMIT) * 100);
  log(
    rows > D1_WARN_AT
      ? `D1: WARN ${rows} rows written in the last 24 h (${pct}% of ${D1_DAILY_LIMIT}). The free limit counts per UTC day (resets 05:30 IST), so this may include yesterday. A prepare writes about 100 rows; avoid history seeds today.`
      : `D1: ${rows} rows written in 24 h (${pct}% of ${D1_DAILY_LIMIT}), ok`,
  );
}

function checkBluetooth() {
  const r = run(
    "uv",
    ["run", "--no-sync", "python", "-m", "ble_gate", "scan", "--seconds", "3"],
    CROWD_DIR,
  );
  const line = r.out.split(/\r?\n/).find((l) => l.startsWith("adapter found"));
  log(
    r.ok && line
      ? `Bluetooth: ${line}`
      : `Bluetooth: WARN ${line ?? "the scan did not run"}. Windows: Settings > Bluetooth & devices > Bluetooth on (not airplane mode).`,
  );
}

const APP = "com.qpeer.app";
const PERMS = {
  "android.permission.POST_NOTIFICATIONS": "notifications",
  "android.permission.BLUETOOTH_ADVERTISE": "nearby devices",
} as const;

/** Phones on USB debugging: model, app version, the hands-free permissions. Read only. */
function checkPhones() {
  const list = run("adb", ["devices"]);
  if (!list.ok) {
    log("Phones: adb not available (optional check skipped)");
    return;
  }
  const serials = list.out
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/))
    .filter((p) => p.length === 2 && p[1] === "device")
    .map((p) => p[0] as string);
  if (serials.length === 0) {
    log("Phones: none on adb (optional check skipped)");
    return;
  }
  for (const s of serials) {
    const sh = (...a: string[]) => run("adb", ["-s", s, "shell", ...a]).out;
    const model = sh("getprop", "ro.product.model").trim() || "phone";
    const pkg = sh("dumpsys", "package", APP);
    const version = /versionName=(\S+)/.exec(pkg)?.[1];
    if (!version) {
      log(`Phone ${model}: QPeer not installed`);
      continue;
    }
    const perms = Object.entries(PERMS).map(([p, name]) => {
      const m = new RegExp(
        `${p.replace(/\./g, "\\.")}: granted=(true|false)`,
      ).exec(pkg)?.[1];
      return `${name} ${m === "true" ? "yes" : m === "false" ? "NO" : "?"}`;
    });
    const idle = sh("dumpsys", "deviceidle", "whitelist");
    const exempt = idle.includes(APP);
    const bg = /: (\w+)/.exec(
      sh("cmd", "appops", "get", APP, "RUN_ANY_IN_BACKGROUND"),
    )?.[1];
    log(
      `Phone ${model}: app ${version}${version === "1.0.2" ? "" : " (WARN: the demo needs 1.0.2)"} · ${perms.join(" · ")} · battery exemption ${exempt ? "yes" : "no"} · background ${bg ?? "?"}`,
    );
  }
}

/** A dashboard already running on :8000, and in which mode. */
async function dashboardMode(): Promise<string | null> {
  try {
    const r = await fetch(`${DASHBOARD}/api/display`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!r.ok) return null;
    return ((await r.json()) as { mode?: string }).mode ?? null;
  } catch {
    return null;
  }
}

// ---------- the room ----------

async function main() {
  const cmd = positionals[0] as Command | undefined;
  if (values.help || !cmd || !COMMANDS.includes(cmd)) {
    console.log(USAGE);
    process.exitCode = values.help ? 0 : 1;
    return;
  }
  const target = resolveTarget({
    env: values.env,
    local: values.local,
    baseUrl: values["base-url"],
  });
  const api = makeApi(target, 12);
  const env = await assertTarget(api, target);
  log(`QPeer API ${target.baseUrl.origin} (env ${env}): healthy`);
  const owner = loadSigner(values.key).token(OWNER_SUB, { registered: true });

  const consoleOf = async () =>
    must(
      await api.req<ConsoleAnswer>(
        "GET",
        `/v1/queues/${ROOM_QUEUE_ID}/console`,
        "/queues/:id/console",
        owner,
      ),
      "room",
    );
  const gate = async (token: string, beaconId: string) =>
    must(
      await api.req<EventAnswer>(
        "POST",
        "/v1/ble/events",
        "/ble/events",
        token,
        {
          beaconId,
          type: "arrived",
        },
      ),
      `gate arrived ${beaconId}`,
    );

  if (cmd === "status") {
    printRoom(await consoleOf());
    return;
  }

  if (cmd === "arrive") {
    const n = Number(positionals[1]);
    if (!Number.isInteger(n) || n < 1 || n > 99) {
      fail("arrive needs the ticket number, e.g. arrive 3");
    }
    const e = readEnvBle();
    if (e.QPEER_API_URL !== target.baseUrl.origin || !e.BLE_TOKEN) {
      fail(`${ENV_BLE} is for another server: run prepare for this one.`);
    }
    const beaconId = `QPDEMO${String(n).padStart(2, "0")}`;
    must(
      await api.req("POST", "/v1/demo/ble/seed", "/demo/ble/seed", owner, {
        reset: false,
        bind: [{ beaconId, number: n }],
      }),
      `bind ${beaconId} to #${n}`,
    );
    const a = await gate(e.BLE_TOKEN, beaconId);
    const did = [
      a.served.length
        ? `served ${a.served.map((x) => `#${x}`).join(", ")}`
        : "",
      a.called ? `called #${a.called}` : "",
    ].filter(Boolean);
    log(
      `#${n} heard at the door (${beaconId}): ${a.outcome}${did.length ? ` · ${did.join(" · ")}` : ""}`,
    );
    printRoom(await consoleOf());
    return;
  }

  if (cmd === "step") {
    const e = readEnvBle();
    if (e.QPEER_API_URL !== target.baseUrl.origin || !e.BLE_TOKEN) {
      fail(`${ENV_BLE} is for another server: run prepare for this one.`);
    }
    const before = await consoleOf();
    const cur = before.serving[0];
    const head = before.waiting[0];
    if (cur?.label !== "1" || !cur.arrivedAt || head?.label !== "2") {
      printRoom(before);
      fail(
        "step starts from #1 at the counter and #2 next. Already done, or the room moved on: run prepare to start over.",
      );
    }
    // The early call goes to whoever waits after #2 when it is due, once:
    // with nobody there yet it would be spent on no one.
    if (!before.waiting[1]) {
      printRoom(before);
      fail(
        "Nobody waits after #2 yet: join from the phones first (#3, #4), then run step.",
      );
    }
    must(
      await api.req(
        "POST",
        `/v1/queues/${ROOM_QUEUE_ID}/next`,
        "/queues/:id/next",
        owner,
        {},
      ),
      "staff Next",
    );
    log("Next: #1 served, #2 called");
    const a = await gate(e.BLE_TOKEN, "QPDEMO02");
    if (a.outcome !== "arrived") {
      fail(`QPDEMO02 arrived: QPeer answered "${a.outcome}"`);
    }
    const ec = a.state.earlyCall;
    log(
      `#2 checked in at the counter. "Come to the door now" goes to #${a.state.next?.label ?? "?"} at ${ec ? hms(ec.dueAt) : "?"} (in ${ec ? Math.round((ec.dueAt - Date.now()) / 1000) : "?"} s).`,
    );
    return;
  }

  // prepare | rehearse
  const rehearse = cmd === "rehearse";
  const place = pinFromArgs();
  const running = await dashboardMode();
  if (running && running !== (rehearse ? "rehearsal" : "live")) {
    log(
      `WARN a ${running.toUpperCase()} dashboard is running on :8000: it will refuse the new token. Stop it (Ctrl+C) and start the ${rehearse ? "rehearsal" : "live"} one after this.`,
    );
  } else if (running) {
    log("Dashboard on :8000 is running: it picks up the new token within 3 s.");
  }
  checkD1(target);
  if (!rehearse) {
    checkBluetooth();
    if (!values["skip-phones"]) checkPhones();
  }

  const s = must(
    await api.req<SeedAnswer>(
      "POST",
      "/v1/demo/ble/seed",
      "/demo/ble/seed",
      owner,
      rehearse
        ? {
            reset: true,
            people: 4,
            ...(place ? { place } : {}),
            bind: [1, 2, 3, 4].map((n) => ({
              beaconId: `QPDEMO0${n}`,
              number: n,
            })),
          }
        : { reset: true, people: 2, ...(place ? { place } : {}) },
    ),
    "room reset",
  );
  if (s.queueId !== ROOM_QUEUE_ID) {
    fail(`Unexpected room ${s.queueId}: update ROOM_QUEUE_ID in stage.ts.`);
  }
  if (!s.token) fail("room reset: no receiver token in the answer");
  writeEnvBle(target, env, s.token, rehearse ? "rehearsal" : "live");
  log(
    `${s.businessName}: room reset ${place ? "at the location you gave (not shown)" : "at MIET, Kot Bhalwal"}; receiver token written to ${ENV_BLE} (not printed)`,
  );
  const first = await gate(s.token, "QPDEMO01");
  if (first.outcome !== "arrived") {
    fail(`QPDEMO01 arrived: QPeer answered "${first.outcome}"`);
  }
  printRoom(await consoleOf());
  console.log(rehearse ? REHEARSAL_SHEET : RUN_SHEET);
  log(`done: ${api.budget.used} requests`);
}

function printRoom(c: ConsoleAnswer) {
  // Staff-added tickets are the pretend people; the rest joined from a phone.
  const who = (t: ConsoleTicket) =>
    t.method === "staff"
      ? `#${t.label} ${t.holderName ?? ""} (sim)`
      : `#${t.label} (phone)`;
  console.log(`\nRoom: ${c.status}`);
  const cur = c.serving[0];
  console.log(
    `  At the counter  ${
      cur
        ? `${who(cur)} · ${cur.arrivedAt ? `checked in ${hms(cur.arrivedAt)}` : `called ${cur.calledAt ? hms(cur.calledAt) : ""}, not here yet`}`
        : "nobody"
    }`,
  );
  if (c.waiting.length === 0) console.log("  Waiting         nobody");
  c.waiting.forEach((t, i) => {
    const notes = [
      t.hereAt ? `at the door since ${hms(t.hereAt)}` : null,
      c.earlyCall?.sentTo === t.label && c.earlyCall.sentAt
        ? `come-now sent ${hms(c.earlyCall.sentAt)}`
        : null,
    ].filter(Boolean);
    console.log(
      `  ${i === 0 ? "Waiting       " : "              "}  ${who(t)}${notes.length ? ` · ${notes.join(" · ")}` : ""}`,
    );
  });
  const ec = c.earlyCall;
  console.log(
    `  Early call      ${
      !ec
        ? "none (starts when someone checks in)"
        : ec.sentAt
          ? `for #${ec.forLabel}: sent to ${ec.sentTo ? `#${ec.sentTo}` : "nobody"} at ${hms(ec.sentAt)}`
          : `for #${ec.forLabel}: due ${hms(ec.dueAt)} (in ${Math.max(0, Math.round((ec.dueAt - Date.now()) / 1000))} s)`
    }\n`,
  );
}

const RUN_SHEET = `Next (BLE_DEMO.md, "Stage demo (MIET)"):
  1. cd tools/crowd-counter; uv run python -m crowd_dashboard
     Window 1: http://localhost:8000 (cameras). Window 2: http://localhost:8000/counter (projector).
  2. Both phones: open QPeer, join "Demo · Eye Clinic Room 1" (owner first, then the friend): #3 and #4.
     Keep both phones away from the laptop (outside the room) until their notification.
  3. When you are ready: node scripts/demo/stage.ts --env demo step
     #1 served, #2 at the counter; your phone gets "come to the door now" ${EARLY_CALL_S} s later.
  4. Walk in: #2 served, you are at the counter. The friend gets the call ${EARLY_CALL_S} s later.
  5. Friend walks in, you walk out: you are served, the friend is at the counter.
  If stuck: node scripts/demo/stage.ts --env demo status`;

const REHEARSAL_SHEET = `REHEARSAL (virtual phones #3 and #4, no real phones):
  1. cd tools/crowd-counter; uv run python -m crowd_dashboard --no-tiles --rehearse
     Open http://localhost:8000/counter: it says REHEARSAL.
  2. node scripts/demo/stage.ts --env demo step
     ${EARLY_CALL_S} s later #3 gets the call and walks in; ${EARLY_CALL_S} s after that #4 walks in and #3 walks out.
  3. Before the live demo: Ctrl+C the dashboard, run prepare, start it again without --rehearse.`;

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
