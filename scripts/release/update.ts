/**
 * Publishes a JS-only over-the-air update with EAS Update (pilot part 2).
 *
 *   npm run app:update -- --profile production --message "Fix the claim keyboard"
 *   npm run app:update -- --profile demo --message "..." --dry-run
 *
 * Why not plain `eas update`: EXPO_PUBLIC_* values are inlined when the
 * bundle is made, and `eas update` does not read the build profile's `env`
 * in eas.json. Without them an update would talk to the demo server (the
 * app's default) or carry a local .env.local value. This script takes the
 * channel, the EAS environment and every `env` value from the eas.json
 * build profile, so an update always matches the APKs of that profile.
 *
 * Runs `npx eas-cli update --channel <channel> --environment <environment>
 * --message <message> --platform android --non-interactive` in apps/mobile.
 * Refuses a dirty git tree (the update is made from the files on disk)
 * unless --allow-dirty. Variables set in the EAS environment on expo.dev
 * win over these values, so keep EXPO_PUBLIC_API_URL there unset or equal.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const MOBILE_DIR = path.join(REPO_ROOT, "apps", "mobile");

interface Profile {
  extends?: string;
  channel?: string;
  environment?: string;
  developmentClient?: boolean;
  env?: Record<string, string>;
}

interface EasJson {
  build?: Record<string, Profile>;
}

/** The profile with its `extends` chain applied (child wins; env merged). */
function resolveProfile(
  eas: EasJson,
  name: string,
  seen: string[] = [],
): Profile & { env: Record<string, string> } {
  const p = eas.build?.[name];
  if (!p) throw new Error(`No build profile "${name}" in eas.json.`);
  if (seen.includes(name)) throw new Error(`eas.json extends loop: ${name}`);
  if (!p.extends) return { ...p, env: { ...p.env } };
  const base = resolveProfile(eas, p.extends, [...seen, name]);
  return { ...base, ...p, env: { ...base.env, ...p.env } };
}

const { values } = parseArgs({
  options: {
    profile: { type: "string" },
    message: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    "allow-dirty": { type: "boolean", default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

if (!values.profile) fail("Pass --profile production|demo|preview.");
const message = values.message?.trim();
if (!message) fail('Pass --message "<what changed>".');
// The command goes through the shell (npx is a .cmd on Windows): keep the
// message to plain text.
if (/["%^&|<>!`$\\]/.test(message)) {
  fail(
    "Keep --message to plain words (no quotes, %, ^, &, |, <, >, !, `, $ or \\).",
  );
}

const eas = JSON.parse(
  readFileSync(path.join(MOBILE_DIR, "eas.json"), "utf8"),
) as EasJson;
const profile = resolveProfile(eas, values.profile);
if (profile.developmentClient || !profile.channel) {
  fail(
    `Profile "${values.profile}" has no update channel (development builds load from Metro).`,
  );
}
if (!profile.environment) {
  fail(`Profile "${values.profile}" has no EAS environment in eas.json.`);
}
if (!profile.env.EXPO_PUBLIC_API_URL) {
  fail(`Profile "${values.profile}" has no EXPO_PUBLIC_API_URL in eas.json.`);
}

if (!values["allow-dirty"]) {
  const git = spawnSync("git", ["status", "--porcelain"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  if (git.status !== 0) fail("git status failed; run from the repository.");
  if (git.stdout.trim() !== "") {
    const why =
      "The git tree has changes: commit them first (or pass --allow-dirty).";
    if (!values["dry-run"]) fail(why);
    console.log(`(not refused in --dry-run) ${why}`);
  }
}

const args = [
  "eas-cli",
  "update",
  "--channel",
  profile.channel,
  "--environment",
  profile.environment,
  "--message",
  message,
  "--platform",
  "android",
  "--non-interactive",
];

console.log(`channel      ${profile.channel}`);
console.log(`environment  ${profile.environment} (EAS)`);
for (const [k, v] of Object.entries(profile.env)) console.log(`${k} = ${v}`);
console.log(
  `npx ${args.map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ")}`,
);
if (values["dry-run"]) {
  console.log("--dry-run: nothing published.");
  process.exit(0);
}

const run = spawnSync(
  "npx",
  args.map((a) => (a.includes(" ") ? `"${a}"` : a)),
  {
    cwd: MOBILE_DIR,
    stdio: "inherit",
    shell: true,
    env: { ...process.env, ...profile.env },
  },
);
process.exit(run.status ?? 1);
