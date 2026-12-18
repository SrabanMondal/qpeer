/**
 * Crowd counter demo seed (2026-12-09).
 *
 *   node scripts/demo/crowd-seed.ts --env demo
 *   node scripts/demo/crowd-seed.ts --local [--key <path to demo-key.json>]
 *
 * Creates (or updates) the 4 crowd demo businesses around Residency Road,
 * Jammu: approved, one open queue each with its minutes per customer, and
 * a new crowd counter each with its people per customer and service points
 * (crowd chain, 2026-12-10). Older counters of those businesses are
 * revoked, so every run hands out new tokens. Then (unless --no-history)
 * each one's synthetic history for Insights: queue hours and crowd camera
 * hours, replaced on every run. Writes the API URL and the 4 tokens to the
 * gitignored `tools/crowd-counter/.env.demo` for the dashboard. Tokens are
 * never printed.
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
    weeks: { type: "string", default: "6" },
    seed: { type: "string", default: "qpeer-demo" },
    "no-history": { type: "boolean", default: false },
    budget: { type: "string", default: "20" },
    help: { type: "boolean", default: false },
  },
});

if (values.help) {
  console.log(
    "node scripts/demo/crowd-seed.ts --env demo | --local [--key secrets/demo-key.json] [--out tools/crowd-counter/.env.demo] [--weeks 6] [--seed qpeer-demo] [--no-history]",
  );
  process.exit(0);
}

/** Answer of POST /v1/demo/crowd/seed (packages/shared/src/demo.ts). */
interface CrowdSeedAnswer {
  catalogSize: number;
  businessId: string;
  businessName: string;
  queueId: string;
  serviceMinutes: number;
  groupSize: number;
  servicePoints: number;
  envKey: string;
  token: string;
}

/** Answer of POST /v1/demo/seed/history. */
interface HistoryAnswer {
  analyticsRows: number;
  crowdRows: number;
  payments: number;
}

const DEFAULT_OUT = path.join(REPO_ROOT, "tools", "crowd-counter", ".env.demo");

async function main() {
  const target = resolveTarget({
    env: values.env,
    local: values.local,
    baseUrl: values["base-url"],
  });
  const api = makeApi(target, Number(values.budget));
  const signer = loadSigner(values.key);
  const env = await assertTarget(api, target);
  log(`crowd seed → ${target.baseUrl.origin} (env ${env})`);
  const owner = signer.token(OWNER_SUB, { registered: true });

  const lines = [
    `# Crowd counter demo tokens, written by scripts/demo/crowd-seed.ts on ${new Date().toISOString()} (env ${env}).`,
    "# Secret: gitignored; never commit, paste or print it. A new seed run revokes these tokens.",
    `QPEER_API_URL=${target.baseUrl.origin}`,
  ];
  let size = 1;
  for (let i = 1; i <= size; i++) {
    const s = must(
      await api.req<CrowdSeedAnswer>(
        "POST",
        "/v1/demo/crowd/seed",
        "/demo/crowd/seed",
        owner,
        { index: i },
      ),
      `crowd business ${i}`,
    );
    size = s.catalogSize;
    if (!/^[A-Z0-9_]+$/.test(s.envKey) || !/^[A-Za-z0-9_-]+$/.test(s.token)) {
      throw new Error(`crowd business ${i}: unexpected answer shape`);
    }
    lines.push(`${s.envKey}=${s.token}`);
    log(
      `${i}/${size} ${s.businessName}: ${s.serviceMinutes} min a customer, ${s.groupSize} per customer, ${s.servicePoints} service point(s) → ${s.envKey}`,
    );
    if (values["no-history"]) continue;
    // Insights history: queue hours and crowd camera hours (2026-12-18).
    const h = must(
      await api.req<HistoryAnswer>(
        "POST",
        "/v1/demo/seed/history",
        "/demo/seed/history",
        owner,
        { crowdIndex: i, weeks: Number(values.weeks), seed: values.seed },
      ),
      `history of crowd business ${i}`,
    );
    log(
      `   history: ${h.analyticsRows} queue hours, ${h.crowdRows} camera hours, ${h.payments} payments`,
    );
  }
  const out = values.out ? path.resolve(values.out) : DEFAULT_OUT;
  writeFileSync(out, `${lines.join("\n")}\n`, { mode: 0o600 });
  log(`wrote the API URL and ${size} tokens to ${out} (not printed)`);
  log(`done: ${api.budget.used} requests`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
