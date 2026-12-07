# QPeer Build Progress Notes

## Status
<!-- updated 2026-12-07 -->
**Pilot release (owner decided 2026-12-07: scoped pilot, no Play Store) — state 2026-12-07:**
- Part 1 merged + deployed (dev, demo, production): payments switch, business approval + `/admin`, waitlist API, Google-only sign-in, rate limits. Migration 0011 on dev/demo/prod.
- Part 2 merged + deployed: production Worker `https://qpeer-api-production.qpeer-api.workers.dev` (D1 `qpeer-prod`, migrations 0000–0011, `PAYMENTS_ENABLED=false`, own ticket key `ticket-6244db7c` in gitignored `secrets/`, `ADMIN_EMAILS` = srabanmondal1@gmail.com, `WAITLIST_ORIGINS` = qpeer.pages.dev + previews). expo-updates installed with plain `npm install` (`npx expo install` fails with EALLOWSCRIPTS). EAS production env vars copied from preview. Production + demo APKs building (first builds with OTA).
- Part 3 site: `apps/site` deployed to Cloudflare Pages project `qpeer` → https://qpeer.pages.dev (`/` waitlist, `/pilot` noindex download page — APK_URL still TODO in `pilot.html`, `/privacy`). Deploy from repo root: `npx wrangler pages deploy apps/site --project-name qpeer --branch main`. Waitlist CORS checked from the site origin.
- Not done: Cloudflare Access for `/admin` (needs owner: Zero Trust team + API token; workers.dev host) — until then `/admin` is 403 and new businesses cannot be approved; phone check of the production APK; set APK_URL; site visual round 2 (owner wants an Awwwards-level look).
- Lesson: never put Markdown with backticks inside a double-quoted shell string (2026-12-07 it ran the quoted commands, incl. a stray Pages preview deploy). Edit NOTES with the Edit tool.
Next step: when APKs finish → install production APK, phone-check (Google sign-in, no money UI, new business pending, QR join); set APK_URL on `/pilot`; Access setup with owner; then site design round 2.

**Step 6 polish found on the phone (not fixed):**
1. Claim: the keyboard stays open after the claim succeeds and the ticket opens.
2. Insights: heading "RATINGS" sits right above the panel's own "RATINGS · LAST 90 DAYS" (said twice); "Newest ratings" lists up to 20 rows (long scroll before Note/Earnings) — show ~5 + "See all"?
3. Insights note sheet: the 2-line placeholder is clipped in the field.
4. "Qpeer" still in ~40 in-app strings (e.g. Insights "Qpeer share"); app name is "QPeer".
5. Done screen: "The ticket is closed." after "You've been seen" repeats the state.
6. Staff "Add a person" result paragraph is long (code + rejoin explanation).
- Demo data: 11 test ratings `seed-r1…11` (token `seed-t*`, user `seed-user`) on Residency Road Eye Care + its `rating_summary`; a note on that business. Remove with `DELETE FROM ratings WHERE id LIKE 'seed-%'` + summary rebuild, or a demo reset.

- Round 5: text in rows (icon + flex text) inside every bottom sheet ran off the right edge (close-for-the-day sheet, "Reserve or skip the line"). Cause: the `@expo/ui` `RNHostView` (matchContents vertical) does not bound row children; fix = explicit content width in `components/ui/sheet.tsx` (`min(window, 640)`). Column text always wrapped. Verified on the phone.
- Note (not a bug): Eye OPD after reopen says "2 waiting · joining now waits about 11 min" (4-week avg ~8 min) because today's many quick test calls are blended in (prior weight 5 vs n intervals); real use converges.

**Round-2/3/4 history:** briefs `.orch/briefs/redesign-phone-fixes-2.md`, `-3.md`, `-4.md`. Round-4: client aged map snapshots with no floor (`waitRangeAt` now ages like the DO; `waitIsStale` + stale sort last); ETA prior = queue's 4-week avg service time (`service_avg` DO meta, sent on `openQueue`, ≥ 20 samples else configured time; owner decided 2026-12-06); console names kept across undo (`fillHolderNames`); "See all" only when the full list has more. Round-3 root causes: ETA subtracted idle time since the last call + learned rate from quick calls; undo text guessed from lists (now `ConsoleState.lastNext` from the server); `now_serving` fell back to last served (removed, QueueDO schema v5). Push texts rewritten (`alertText`: title = what + #N, body = place + one action); notification small icon `assets/images/notification-icon.png`; app name `QPeer`; console app-bar icon = queue QR, "Scan a ticket" in ⋮ (owner agreed 2026-12-06).

**Redesign state (all merged to `main`, pushed):**
- Approved mockups in `.orch/mockups/` (gitignored): ticket `flow-b.html`, Home/search `map.html`, new queue `new-queue.html`, console `console-calm.html` (+ `console.html` for rejoin sheet / close dialog / start of day). Design guide `docs/QPeer_v1_UI_Design_Guide.md` rewritten to match (2026-12-01) and is the law for UI work.
- Merges: server batch `7436e4f`, part A `d2432d3`, B2 `13b17bf`, B1 `468ab46`, owner's icon `0d6a6df`, phone-fix batch + in-app Appearance `5881594`. Tests: API 283, shared 199.
- Deployed 2026-12-02: dev + demo Workers with migration `0008_reservations_enabled`. Demo reseeded 2026-12-06 on owner phone +918082352132 (14 businesses, 19 queues incl. "Tawi Valley Co-operative Bank", "Rail Head Complex Revenue Office").
- Demo data changed during the recheck: "Residency Road Eye Care" pin moved to the owner's phone location (32.7335, 74.8721) and its "Eye OPD" queue left open (3 staff-added + owner's served ticket #4). 8 simulator queues left open with many waiting.
- APK installed on the phone: `.orch/apk/qpeer-demo-step6.apk` (EAS build of `02ad997`, demo API). Phone left in Business mode; Eye OPD reopened 16:26, test tokens #1–#3 served.
- Older small polish not done: pausedAt in TokenView + ConsoleState ("Paused since 1:02 PM"); `packages/shared/src/insights.ts` sentence still says "No-shows"; urgent-case confirm is a native alert; grace bar starts full from first seen value.

**Done earlier (pushed, GitHub private `https://github.com/SrabanMondal/qpeer`, push after every merge, chain with `&&` — INC-074):** Steps 0–5, load test, payments, README. Every bug and fix: `docs/runbook/` (INC-001…075). Decisions per step: architecture §23.

## Environments
- `dev` Worker `https://qpeer-api-dev.qpeer-api.workers.dev`, D1 `qpeer-dev`; migrations 0000–0008. Secrets: TICKET_SIGNING_KEY, RAZORPAY_* (3), DEMO_JWKS.
- `demo` Worker `https://qpeer-api-demo.qpeer-api.workers.dev`, D1 `qpeer-demo`; migrations 0000–0008; seeded (above). Razorpay webhook NOT pointed at demo (only dev has one).
- `loadtest` Worker `https://qpeer-api-loadtest.qpeer-api.workers.dev`, D1 `qpeer-loadtest`; `LOADTEST_JWKS`.
- `production` Worker `https://qpeer-api-production.qpeer-api.workers.dev` (name `qpeer-api-production`: wrangler adds `-<env>`), D1 `qpeer-prod` (`b5e8c4b2-…`, created by the owner 2026-12-07); `PAYMENTS_ENABLED="false"`. No dev/demo/loadtest routes or test keys (allow-list gates, `apps/api/test/production.test.ts`).
  - Secrets needed: `TICKET_SIGNING_KEY` (its own key, `secrets/ticket-signing-key.production.json`), `ADMIN_EMAILS` (for `/admin`, with the Access vars). Optional: `EXPO_ACCESS_TOKEN` (only with Expo push security). Not while payments are off: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (no Razorpay webhook points at production). **Never** `DEMO_JWKS` or `LOADTEST_JWKS` (ignored there anyway).
  - Vars to fill in `wrangler.jsonc` + redeploy when ready: `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` (empty → `/admin` 403), `WAITLIST_ORIGINS` (product page).
- Free plan: max 5 cron triggers per account; each env has only `*/15` (INC-056): dev + demo + loadtest + production = 4. Never `wrangler deploy` without `--env` (a `qpeer-api` Worker would take a 5th). A 6-week demo seed ≈ 10k D1 rows written (free plan 100k/day): about one reset+seed per day.
- Demo scripts (Git Bash): `npm run demo:reset -- --env demo --owner-phone +918082352132`; `npm run demo:simulate -- --env demo --queues 8 --minutes 60 --joins-per-min 3 --next-every 60` (queues stay open after).
- EAS profiles: development (dev API, no update channel), preview (dev API, channel `preview`), demo (demo API, channel `demo`), production (production API, channel `production`, APK, phone sign-in off). APKs in `G:\dev\qpeer\.orch\apk\` (gitignored). All use package `com.qpeer.app` (Google sign-in is registered for it): a demo and a production APK **replace each other** on one phone. EAS environments: preview and demo share `preview`; production uses `production`, which needs `EXPO_PUBLIC_MAPBOX_TOKEN`, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` and the `GOOGLE_SERVICES_JSON` file variable like `preview`. Keep `EXPO_PUBLIC_API_URL` out of the EAS environments (or equal to eas.json): EAS environment values win over eas.json in `eas update`.
- **App releases (over-the-air, expo-updates + EAS Update):** runtime version = app `version` in `app.config.ts` (now 1.0.0); an update reaches only APKs of the same version and channel. The app checks at launch without waiting, downloads in the background, runs the update from the next cold start (Profile → About "Update ready" restarts sooner).
  - JS-only change (screens, text, logic, assets): merge, then from Git Bash at the repo root `npm run app:update -- --profile production --message "<what changed>"` (also `--profile demo`; `--dry-run` shows channel, environment and EXPO_PUBLIC values). The script refuses a dirty tree, and passes eas.json's env because `eas update` does not read it.
  - Native change (new native module or config plugin, permission, `app.config.ts` native fields, Expo SDK, `expo-updates` config): bump `version` (1.0.0 → 1.0.1), then `npx eas-cli build --profile production --platform android` and share the new APK. Old APKs keep getting only updates made for their version.
  - Roll back: `npx eas-cli update:republish --channel production --group <older group id> --message "Roll back to <id>"` (group ids: `npx eas-cli update:list --branch production`), or `npx eas-cli update:roll-back-to-embedded --channel production --runtime-version 1.0.0 --message "Back to the APK's own code" --platform android`; or interactively `npx eas-cli update:rollback`. Phones pick it up at the next launch + cold start.
- **Production first run (owner, after merging `feat/pilot-2`, Git Bash):** in order: `npx expo install expo-updates` in apps/mobile → `npm run check` → `npx wrangler d1 migrations apply DB --env production --remote` (apps/api) → `npm run ticket-keys:gen -- --env production --app` → `npx wrangler secret put TICKET_SIGNING_KEY --env production < ../../secrets/ticket-signing-key.production.json` → commit the app's `ticket-public-keys.json` → `npx wrangler deploy --env production` → `curl …/v1/health` (env production, paymentsEnabled false) → `ADMIN_EMAILS` + Access vars → EAS `production` environment variables → `npx eas-cli build --profile production --platform android`.
- Pilot vars (2026-12-07, `wrangler.jsonc` per env): `PAYMENTS_ENABLED` ("true" on dev/demo/loadtest; production "false"), `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` (empty until the owner sets up Access → `/admin` is 403), `WAITLIST_ORIGINS` (empty → no browser origin may post); secret `ADMIN_EMAILS` (`wrangler secret put ADMIN_EMAILS --env <env>`).
- Secrets live only in gitignored `secrets/` (razorpay-test.env, ticket-signing-key.json, loadtest/demo keys). Upload with `wrangler secret put … < file`; never print values.

## Plan
1. ~~UI redesign~~ done 2026-12-06.
2. **Step 6 extras (built + phone-checked 2026-12-06; polish list in Status):** claim code, verified ratings (decided 2026-10-18; HLD §6.7, RAT-01…05). (Staff "Add a person" already built in the redesign.)
3. **Step 7: Business verification and payouts** (decided by the owner, 2026-11-14; build after Step 6): Razorpay Route linked account per business, business share transferred per paid ticket, Razorpay KYC = identity check, "Verify location" at the pin, "Report this business", admin document review for free-only businesses. Owner must enable Route on the Razorpay test account first. HLD §6.8, architecture §23, checklist VER-01…07, PAYOUT-01…05.
4. **Finish:** ~~NFR-11 rate limits~~ (pilot-1, 2026-12-07); leave-home-by; optional R8 shrinking; full demo rehearsal on `demo` with the phone; server `q=` text search for bigger cities.
- Later latency win: fold `checkJoin` into `allocate`.

## Decisions
- Owner agreed 2026-10-16: offline degrades, never blocks (B13); queue state decides "open", hours inform (B16); auto-close 30 min after the last hours range with Keep open (B20); device hash per walk-in (C2); signed offline ticket (C3); per-queue ticket validity with carry-over (C4). Architecture §23.
- Owner decided 2026-10-18: missed-turn rules A + R1–R4, Priority Pass + upgrade + C1–C6, ratings RT1/RT2, Skip uses the rejoin delay, R2 check code. 2026-10-30: when no regular waits, the priority head is called at once.
- Owner decided 2026-11-14: businesses created before Step 7 (dev/demo) stay unverified, no migration; the database starts clean at the real release (VER-07).
- Owner decided 2026-12-06 (Step 6): claim code = the existing 4-letter check code on a staff-added slip, entered **alone** (no number) after scanning the queue QR, to take over that ticket, once; codes unique among active tickets of a queue. Business page drops the "LAST 4 WEEKS" averages card (only the live wait answers "how long"; averages stay in Insights). Per-rating replies replaced by **one public note from the business** (owner writes/updates it in Insights; shown under the ratings with its date). Ratings: RT1/RT2 as before, **stars only (no tags)**; ask Rapido/ride-app style — when a ticket is served the Done screen shows "How was your visit to <place>?" with 5 big stars (experience), a second star row for service quality appears after the first tap, Submit + small Skip; a skipped rating comes back as a "Rate your visit" card on Home and on the past ticket for 3 days. Map and cards show one number (regular-customer experience); the business page shows the full split by lane (regular vs Priority Pass) in the stats card.
- Owner decided 2026-12-01 (redesign): look = Mukta, black/white/grey, green only for you/done/go; ticket "people before you" = the line in depth (style B), art only at called/done; search-first Home (map shows results); calm console (Call = served, rare actions in ⋮); 3-step new queue; AM/PM small beside times; UI changes by state not clock; categories Bank + Government office; "Urgent case" naming + staff Add a person; ConsoleState `nextCall`; map payload extras; phone-side search over the 25 km list. 2026-12-06: in-app Appearance Light | Dark | System (default System).
- My calls in Step 5 (owner may revisit): earnings owner-only (staff see analytics only); demo key accepted on dev too.
- My calls in pilot part 2 (owner may revisit): runtime version = app version (not fingerprint, architecture §23 "Pilot part 2"); the app never waits for an update at launch (`fallbackToCacheTimeout: 0`); Profile gets an About section (version, "Update ready" restart, "Demo server"/"Dev server" on non-production builds); production's ticket public key joins the one bundled key set.
- Owner decided 2026-12-07 (pilot release, `feat/pilot-1`): a scoped pilot with known clinics, APK sideloaded via a QR → download page, **no Play Store**; **payments off at the start** (Worker var `PAYMENTS_ENABLED`, app hides all money); **Google-only sign-in** (`EXPO_PUBLIC_PHONE_SIGNIN`, default off); **businesses approved on an admin page** (`/admin` on the Worker) **protected by Cloudflare Access** — new businesses pending and hidden from discovery, QR joins work at once (replaces VER-07's "stay unverified" for the map rule: migration 0011 approves every existing business); **waitlist by email** (+ optional WhatsApp, business fields) stored on our server (`POST /v1/waitlist`) for the coming product page on Cloudflare Pages; NFR-11 rate limits built (D1 fixed windows); "any doctor" multi-queue balancing = future. Architecture §23 "Decided 2026-12-07", checklist PILOT-01…06.

## Open questions
- ₹100 Priority Pass refund (dev, paid 2026-10-30 19:23) stuck `refund_due`: Razorpay test mode answers 400 `BAD_REQUEST_ERROR` "invalid request sent" to every refund on that payment. Owner can issue it from the Razorpay dashboard; since INC-067 our server adopts dashboard refunds.
- Real fees and revenue split.
- Paused illustration (shutter half up) never redone; paused uses the line with an amber door, so it may not be needed.
- B11 (watch, INC-016): process killed once during fast taps; not reproduced.

## Working rules
- Real work → Opus subagents with a brief in `.orch/briefs/`, one branch per task, `isolation: worktree` (subagents link/copy node_modules, `expo-env.d.ts`, `.expo/types` from main). I review, run `npm run check`, merge `--no-ff`, push. After: stop any leftover node processes holding the worktree (by PID) and delete it with `Remove-Item -LiteralPath '\\?\G:\dev\qpeer\.claude\worktrees\<name>' -Recurse -Force` (long paths), then `git worktree prune`.
- Commits: one line `<type>: <message>`, no body, no trailer, no engine names (`COMMIT_GUIDELINES.md`, gitignored).
- Never change phone settings without the owner's OK (approved: airplane mode; the owner approved switching to light mode 2026-12-06, done via the in-app switch instead). Never `am force-stop` when testing alerts. Never type the phone PIN; ask the owner to unlock.
- UI work: follow the app-ui skill (`C:\Users\HP\temp\.claude\skills\app-ui`): moment → archetype → mockup → render (`scripts/render-mockup.mjs --pw C:/Users/HP/temp/teaching-visuals/node_modules/playwright-core`) → 8-test critique, 2 rounds, before code.

## Phone testing how-to
- Connect: `adb devices` (if none or "unauthorized", ask the owner to replug, unlock, allow USB debugging with "Always allow"). Phone: Samsung A9 SM-A920F, 1080×2220, screenshots are 1:1 pixels.
- Screenshots: `adb exec-out screencap -p > file.png` from **Git Bash** (PowerShell corrupts the binary). Take one after **every** tap: blind tap chains on 2026-12-06 hit "Directions" and opened Google Maps twice.
- Tabs (y≈2020): Customer = Home 180 / Tickets 540 / Profile 900; Business = Queue 136 / Business 405 / Insights 674 / Profile 945. Profile: mode Customer (290,456) / Business (787,456); Appearance Light (208,745) / Dark (540,745) / System (870,745). Console ⋮ at (1020,150). Pushed screens have no tab bar; Back arrow (75,137).
- `uiautomator dump` needs `MSYS_NO_PATHCONV=1` in Git Bash and does not see Compose sheet text.
- Dev client (if needed): `CI=1 npx expo start --port 8081` in `apps/mobile`, `adb reverse tcp:8081 tcp:8081`, open `exp+qpeer://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081`.
- Check server state with `npx wrangler d1 execute DB --env demo --remote --json --command "<SQL>"` in `apps/api`.
- Ticket test with one phone: move a demo business pin to the phone (Business → place → Move pin → locate button → Save pin), open its queue in the console, add people with ⋮ → Add a person, switch to Customer and Join, drive calls from the console.

## Load test how-to (Step 3.5)
- Run from **Git Bash** in `G:\dev\qpeer` (PowerShell eats `--`): `npm run loadtest:baseline` (50 customers, 2 min) or `npm run loadtest:full` (300 customers, 5 min). Both reset first, write `scripts/loadtest/reports/<timestamp>-<preset>.md/.json` and append a result line below. Exit 0 = green, 1 = red, 2 = config error.
- Runs over 10 minutes go in the background, one at a time (INC-034 area).
- Key setup, local runs and flags: `node scripts/loadtest/run.ts --help`, architecture doc §19.1.

### Load test results
- Earlier red runs and their fixes: runbook INC-020 to INC-034.
- 2026-10-29T18:53Z `baseline` 50 customers / 120 s: **green**, 488 requests, join p95 901 ms, next p95 912 ms — [report](scripts/loadtest/reports/2026-10-29T18-53-25-202Z-baseline.md)
