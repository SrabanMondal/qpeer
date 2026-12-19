# QPeer Build Progress Notes

## Status
<!-- updated 2026-12-16 -->
Current task: **Bluetooth check-in, stage 2.** Slices 1–3 are merged, live on demo and tested on the owner's Samsung A9 (Android 10) with real tickets.
Next step: finish the open phone tests below, then the room test (slice 4).

**App:** demo 1.0.1, EAS build `8050900c-31ac-4079-bff6-6e137ab63416`, https://expo.dev/artifacts/eas/Nd4C8uZRracDxc6uTBKc1TmoSd7N52aiXPyN_fBwmEs.apk (copy: `.orch/apk/qpeer-demo-1.0.1-ble.apk`). 1.0.0 APKs get no more updates made from main (runtime = version). Demo Worker `6605e300-a043-4cd6-8639-358f89d9fb8f`.

**Passed on the phone (2026-12-16):**
- App swiped away, process dead, moved to 3 ahead: sending about 7 s after Next; only the "Checking you in at…" notification.
- At the counter 75 min, screen off, USB power: an ID switch every 5 min, never served by mistake.
- Walked away with the app closed: served, next called, notification gone about 5 s later.
- Called while already near: arrived at once (fixed today; before, it waited for the next ID switch).
- Weak signal (about -68 dBm, outside the room) over 3 ID switches: kept its place through the new `seen` event; then really left: served (fixed today).
- Notification Stop, "Turn on again", Bluetooth off row, queue close.

**Oppo CPH2757, Android 16, ColorOS (2026-12-18), app 1.0.2:**
- Passed: "Nearby devices" asked from the ticket row (one tap); start from a swiped-away app with the screen off (5 s after Next, "Background started FGS: Allowed"); wait range fixed ("about 1–7 min" with 4 ahead).
- **Default "Smart mode" battery setting fails.** Unplugged and screen off, ColorOS force-releases the wake lock and freezes the app: the ID did not change for 18 min (1.0.1), the alarm did not fire on time either (1.0.2), and the phone went silent for 21 s, so the gate served a person who was still at the counter.
- **With QPeer set to "Allow background activity": passed.** 24 min unplugged, screen off, app swiped away: the ID changed every 5 min within 5 s, gaps usually 5–7 s (longest 15 s), never served by mistake; walked away: served.
- So on Oppo (and likely Vivo, Realme, Xiaomi) hands-free check-in needs that setting. **Built and passed (OTA to 1.0.2, update group `35db714f-ad5e-4ac7-96a1-5d670a8110ac`):** on strict brands without the battery exemption, the ticket row says "Let your phone check you in" with Open settings; the owner followed it on the Oppo and the row turned "on" by itself. The owner decided `leaveS` stays 30 s.
- Windows (bleak, passive) reports a phone about once a second, not 10 times; 5 s gaps are normal on the laptop side. Per-second logger: `.orch/airlog.py`.
- Claiming a slip now asks for notifications (1.0.2); without notification permission there is no push token, so no wake.
- App 1.0.2: EAS build `fe0780de-43cb-433f-9ee7-92508a8d1b5f`, https://expo.dev/artifacts/eas/MVsSAE0jxjFiokYCtYclcSF-fGNtJcu8s6MjPZ9jLKo.apk. Demo Worker `c7305d3b-65d9-4cbd-88e0-eebe8a3e822f`. Demo walk-away time is now 20 s.

**Not tested:** turning Bluetooth on from the ticket row (the dialog was shown; the resume was not watched); sign-out; light mode; battery saver; two tickets; a carried-over ticket after reopen; receiver revoked; a 1.0.0 app against the new server.

**To decide or know:**
- Just outside the room still reads about -68 dBm, close to the "arrived" limit (-65). Choose `enterDbm` / `exitDbm` in the real room.
- Stop, Bluetooth off or a dead battery at the counter looks like leaving: served after `leaveS` (30 s; 20 s in demo mode).
- Two receivers on one queue do not know about each other: a `left` from either counts.
- Receiver and server: deploy the server first when `BleEventType` changes. `bleReceiver` limit is 120/min (50 phones, an estimate).
- The wait range looked far too wide ("3:40–7:47 PM" with nobody ahead) after very uneven test calls [cause not checked].

**Insights crowd analytics (2026-12-18, owner approved; the professor asked for footfall, queue patterns and service utilisation):** merged, live on demo (migration 0017 `crowd_hourly` + `analytics_hourly.open_ms`, Worker `ebee1a6b-6890-4558-9587-60ade749427f`, demo history re-seeded, OTA group `05e36d0e-0a7b-4cbf-b5d0-211aa0d489cf`). New sections: People here (camera, never called visits; "People a day" is a labelled estimate), Fullest hours, By week (28 days), Counter use (busy share = served × time per person ÷ open time). Seen on the Oppo 2026-12-19 (the owner account was added as staff of the 19 demo businesses in demo D1, since the seed links owners by phone only). Then fixed (OTA `84a13f41-7942-4c1e-a678-1a7bfa2163d9`, Worker `e7a2219a-f5f4-4825-8859-39a0637d1c6f`): heat-strip legend true in dark mode, no change vs the period before unless that period has full data, idle times only when idle ≥ 2 times and ≥ half, chart date axis, and every Insights text made short and plain (owner asked). The fixed version was seen on the Oppo (dark mode) 2026-12-19 and looked right. Production needs 0013–0017 before any Worker deploy.

**Stage demo for MIET (built 2026-12-19, owner approved the simple flow):** demo room pinned at MIET (OSM node 9792271703, 32.812439, 74.8190809, radius 1000 m; a point, maybe not the main building). Commands: `node scripts/demo/stage.ts --env demo prepare | step | status | rehearse | arrive <n>` (`--lat/--lng` pins it elsewhere for a home rehearsal); dashboard `uv run python -m crowd_dashboard` (`--rehearse` for laptop-only practice). `/counter` is display only with a 128×64 OLED preview; `GET /api/display` is the ESP32 contract ("Display state" in BLE_DEMO.md). Flow: prepare (#1 at counter, #2 waiting) → owner and friend join → `step` → come-now 36 s after each check-in → walk in / out. A seed reset now clears the room's learned per-person time (`demoForgetRate`). Server chain tested; local rehearsal passed. Not yet: real phones end to end, the friend's Redmi (Xiaomi background setting unmeasured), phones at MIET, the projector. `wrangler d1 info` counts the last 24 h, while the free limit is per UTC day. Demo Worker `e95922ef-63ef-46dd-8f8a-1a3659455c42`.

**Phone test tools:** `.orch/room.ts` (staff side: `Q=$(cat .orch/room.id) node .orch/room.ts state|next|add <name>|close|open`), `.orch/ui.sh` (tap by text), `qpeer://claim/<queueId>` with the slip code gives the phone a real ticket without GPS. Stopping a background `ble_gate run` leaves its python processes alive: check, or two receivers report at once.

**Stage 2 slices** (owner chose our own Kotlin Expo module; a new APK is fine, they want a download link):
1. **Server: done, live on demo.** Brief `ble-stage2-slice1-server.md`. Per-ticket secret shown only to the owner (`TokenView.beacon`); 8-byte ID = "QP" + 6 HMAC bytes, 300 s window (my estimate), server accepts ±1; silent pushes `ble_start` (3 or fewer ahead, or called) and `ble_stop` (ticket ends). Migration 0016 on demo. The app ignores these pushes as banners (OTA sent).
2. **Native module: done, merged, phone-tested (see above).** Brief `ble-stage2-slice2-native.md`; API in the module's README.
3. **App integration: done, see above.** Brief `ble-stage2-slice3-app.md`. Beacon and wakes only for queues with a live receiver.
4. **Room test: not started.** The 1.0.1 demo APK exists. Choose thresholds in a real room, Android 12+ phone, battery saver.

**Bluetooth stage 1: live on demo, and the owner tested it** (2026-12-14): arrived → walked away → #1 served, #2 called. Guide: `tools/crowd-counter/BLE_DEMO.md`. Page: http://localhost:8000/counter.
- The early call ("come to the door now" at 20% of the per-person time) passed only in the local simulated run. Demo tickets have no phone, so no real push has been seen.
- Auto-next is a server/admin setting; the app has no switch for it.
- Arrived above −65 dBm for 2 s; left below −80 dBm or unheard for 30 s (20 s in demo mode). Not calibrated in a real room.

**Live on demo only, not on production:**
- Crowd counter and crowd → wait → level; Mapbox Standard map and map fixes; Bluetooth server.
- **Production has migrations up to 0012. Apply 0013–0016 before ANY production Worker deploy** (owner's OK needed): main's code needs them.

**Before a demo** (queues close by cron about 23:30; re-seeding reopens them and issues new tokens). PowerShell drops npm's `--`, so call node directly:
- `node scripts/demo/crowd-seed.ts --env demo`
- `node scripts/demo/ble-seed.ts --env demo` (one phone: `--bind QPDEMO01=2` to play the next person)
- in `tools/crowd-counter`: `uv run python -m crowd_dashboard` (`--no-tiles` for the gate alone)

**Agreed or proposed next:**
- **Concierge, text first, voice later:** the owner's idea, I agreed. After Bluetooth. Build with a fake model; ask with costs before any paid call.
- **4 quick wins, proposed, not decided:** leave-by time with a reminder, rating push after served, "best pick nearby", time-based early call without the gate.
- **Hero video:** outline in `docs/PRODUCT.md` §11; storyboard not started. Full-size shots in both modes: `.orch/screens/raw/` (some show the phone's location, keep private).

**Waiting on the owner:**
- Razorpay test webhook (Environments).
- Moving the 7 superseded docs to `docs/archive/` (`docs/archive/INVENTORY.md`), and edits to `docs/PRODUCT.md`.
- Site hero says "Join from anywhere", but a free join needs GPS within 150 m in the pilot: soften it?
- College timeline and grading (asked, not answered), and a campus pilot for real-use evidence.

**Known bugs:**
- Insights "People served per day" chart shows "…" instead of dates.
- `tools/crowd-counter/detector.py` defines `touches_inner_border` twice (left as benchmarked).

**Owner rules for this project:**
- No incident numbers on public pages: "Those incidents are my story to tell through mouth, not through text."
- Presenting: `/` is the product story, `/engineering` is the system design (noindex, linked from the footer).
- The camera only counts people. It never decides served, and no frames are stored.

**College critique (2026-12-09), the reason for the crowd counter and Bluetooth:** "too simple", "needs a human operator", "use cameras, make it automatic". Our answer: automatic by default, manual by exception. Also proposed, not built: service time = check-in → next "Next", arrival delay = call → check-in (`arrived_at` exists only in the queue's own storage so far).

**Live now (production):**
- API `https://qpeer-api-production.qpeer-api.workers.dev`: D1 `qpeer-prod`, `PAYMENTS_ENABLED=false`, ticket key `ticket-6244db7c`, `ADMIN_EMAILS` = srabanmondal1@gmail.com.
- Admin `/admin` (Google sign-in). Site https://qpeer.pages.dev; `/pilot` links production APK EAS build 5a94820a, 1.0.0 (local copy `.orch/apk/qpeer-production-1.0.0.apk`).
- Test business "QPeer Test Clinic" (owner account 5pom0pom5@gmail.com) is **pending**, hidden from the map.
- Demo leftovers: that account is staff on "Residency Road Eye Care" and owns the deactivated "Sunrise Family Clinic".

**Small open items:** Google sign-in branding in Google Cloud console (app name QPeer, logo, support email) so the web popup says "QPeer" (owner step, optional); new-account data deletion has no admin action — manual DB job on request (owner not yet answered whether to build one); demo-era phone sign-ins persist after installing the production APK over a demo one; section 7 of the site needs real partner names; name discussion parked (QPeer kept; WaitMap favoured).
- Lesson: never put Markdown with backticks inside a double-quoted shell string (2026-12-07 it ran the quoted commands, incl. a stray Pages preview deploy). Edit NOTES with the Edit tool or write blocks from a file.

**Earlier history (pushed):** redesign + 5 phone review rounds (briefs `.orch/briefs/redesign-phone-fixes-*.md`), Step 6 claim code + verified ratings + business note + polish, pilot parts 1–3. Design guide `docs/QPeer_v1_UI_Design_Guide.md` is the law for UI work. Demo env still has 11 seed ratings (`seed-r*`) on Residency Road Eye Care.

**Done earlier (pushed, GitHub private `https://github.com/SrabanMondal/qpeer`, push after every merge, chain with `&&` — INC-074):** Steps 0–5, load test, payments, README. Every bug and fix: `docs/runbook/` (INC-001…075). Decisions per step: architecture §23.

## Environments
- **`dev` deleted 2026-12-10 (owner: "we will maintain a demo and a prod environment").** The `qpeer-api-dev` Worker and D1 `qpeer-dev` (`a9adedc6-…`) are gone. A backup export is at `.orch/backup/qpeer-dev-2026-12-10.sql`.
  - Code cleanup done (`chore/remove-dev-env`): no `env.dev`, `deploy:dev` or `--env dev` left; the app default and the eas `development`/`preview` profiles use demo; allow-lists are local/demo; docs list local, demo, loadtest, production.
  - Plain `wrangler dev` (local) is unaffected.
  - The Razorpay **test** webhook pointed at dev, so it is now dead. Owner step: point it at demo `/v1/webhooks/razorpay` and set `RAZORPAY_WEBHOOK_SECRET` on demo. Until then, demo payments are confirmed by the app's verify call and the 15-min `recover_orders` cron.
- `demo` Worker `https://qpeer-api-demo.qpeer-api.workers.dev`, D1 `qpeer-demo`; migrations 0000–0016; seeded. Now the only non-production env besides loadtest.
- `loadtest` Worker `https://qpeer-api-loadtest.qpeer-api.workers.dev`, D1 `qpeer-loadtest`; `LOADTEST_JWKS`.
- `production` Worker `https://qpeer-api-production.qpeer-api.workers.dev` (name `qpeer-api-production`: wrangler adds `-<env>`), D1 `qpeer-prod` (`b5e8c4b2-…`, created by the owner 2026-12-07; migrations 0000–0012); `PAYMENTS_ENABLED="false"`. No dev/demo/loadtest routes or test keys (allow-list gates, `apps/api/test/production.test.ts`).
  - Secrets needed: `TICKET_SIGNING_KEY` (its own key, `secrets/ticket-signing-key.production.json`), `ADMIN_EMAILS` (Google emails allowed on `/admin`). Optional: `EXPO_ACCESS_TOKEN` (only with Expo push security). Not while payments are off: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (no Razorpay webhook points at production). **Never** `DEMO_JWKS` or `LOADTEST_JWKS` (ignored there anyway).
  - Vars to fill in `wrangler.jsonc` + redeploy when ready: `ADMIN_FIREBASE_API_KEY`, `ADMIN_FIREBASE_AUTH_DOMAIN`, `ADMIN_FIREBASE_APP_ID` (empty API key → the `/admin` page says sign-in is not configured), `WAITLIST_ORIGINS` (product page).
  - **Admin sign-in setup (owner, 2026-12-08):** (1) Firebase console → Project settings → General → Your apps → Add app → Web, nickname `QPeer admin` (no Hosting) → copy `apiKey`, `authDomain`, `appId` (public, not secrets) into `ADMIN_FIREBASE_API_KEY`, `ADMIN_FIREBASE_AUTH_DOMAIN`, `ADMIN_FIREBASE_APP_ID` in `wrangler.jsonc` `env.production.vars` (and demo if wanted). (2) Firebase console → Authentication → Settings → Authorized domains → add `qpeer-api-production.qpeer-api.workers.dev` (and `qpeer-api-demo…` if wanted). (3) Google provider is already on (the app uses it). (4) `ADMIN_EMAILS` secret is already set on production; redeploy `npx wrangler deploy --env production` (apps/api), open `/admin`, sign in. Popup blocked → the page falls back to a redirect, which can fail in browsers that block third-party storage (architecture §23 "Decided 2026-12-08").
- Free plan: max 5 cron triggers per account; each env has only `*/15` (INC-056): demo + loadtest + production = 3. Never `wrangler deploy` without `--env` (a `qpeer-api` Worker would take a 5th). A 6-week demo seed ≈ 10k D1 rows written (free plan 100k/day): about one reset+seed per day.
- Demo scripts (Git Bash): `npm run demo:reset -- --env demo --owner-phone +918082352132`; `npm run demo:simulate -- --env demo --queues 8 --minutes 60 --joins-per-min 3 --next-every 60` (queues stay open after).
- EAS profiles: development (demo API, no update channel), preview (demo API, channel `preview`), demo (demo API, channel `demo`), production (production API, channel `production`, APK, phone sign-in off). APKs in `G:\dev\qpeer\.orch\apk\` (gitignored). All use package `com.qpeer.app` (Google sign-in is registered for it): a demo and a production APK **replace each other** on one phone. EAS environments: preview and demo share `preview`; production uses `production`, which needs `EXPO_PUBLIC_MAPBOX_TOKEN`, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` and the `GOOGLE_SERVICES_JSON` file variable like `preview`. Keep `EXPO_PUBLIC_API_URL` out of the EAS environments (or equal to eas.json): EAS environment values win over eas.json in `eas update`.
- **App releases (over-the-air, expo-updates + EAS Update):** runtime version = app `version` in `app.config.ts` (now 1.0.0); an update reaches only APKs of the same version and channel. The app checks at launch without waiting, downloads in the background, runs the update from the next cold start (Profile → About "Update ready" restarts sooner).
  - JS-only change (screens, text, logic, assets): merge, then from Git Bash at the repo root `npm run app:update -- --profile production --message "<what changed>"` (also `--profile demo`; `--dry-run` shows channel, environment and EXPO_PUBLIC values). The script refuses a dirty tree, and passes eas.json's env because `eas update` does not read it.
  - Native change (new native module or config plugin, permission, `app.config.ts` native fields, Expo SDK, `expo-updates` config): bump `version` (1.0.0 → 1.0.1), then `npx eas-cli build --profile production --platform android` and share the new APK. Old APKs keep getting only updates made for their version.
  - Roll back: `npx eas-cli update:republish --channel production --group <older group id> --message "Roll back to <id>"` (group ids: `npx eas-cli update:list --branch production`), or `npx eas-cli update:roll-back-to-embedded --channel production --runtime-version 1.0.0 --message "Back to the APK's own code" --platform android`; or interactively `npx eas-cli update:rollback`. Phones pick it up at the next launch + cold start.
- **Production first run (owner, after merging `feat/pilot-2`, Git Bash):** in order: `npx expo install expo-updates` in apps/mobile → `npm run check` → `npx wrangler d1 migrations apply DB --env production --remote` (apps/api) → `npm run ticket-keys:gen -- --env production --app` → `npx wrangler secret put TICKET_SIGNING_KEY --env production < ../../secrets/ticket-signing-key.production.json` → commit the app's `ticket-public-keys.json` → `npx wrangler deploy --env production` → `curl …/v1/health` (env production, paymentsEnabled false) → `ADMIN_EMAILS` + admin sign-in vars → EAS `production` environment variables → `npx eas-cli build --profile production --platform android`.
- Pilot vars (2026-12-07, `wrangler.jsonc` per env): `PAYMENTS_ENABLED` ("true" on dev/demo/loadtest; production "false"), `ADMIN_FIREBASE_API_KEY`, `ADMIN_FIREBASE_AUTH_DOMAIN`, `ADMIN_FIREBASE_APP_ID` (2026-12-08; empty → `/admin` says sign-in is not configured), `WAITLIST_ORIGINS` (empty → no browser origin may post); secret `ADMIN_EMAILS` (`wrangler secret put ADMIN_EMAILS --env <env>`).
- Secrets live only in gitignored `secrets/` (razorpay-test.env, ticket-signing-key.json, loadtest/demo keys). Upload with `wrangler secret put … < file`; never print values.

## Plan
1. ~~UI redesign~~ done 2026-12-06.
2. ~~Step 6 extras~~ (claim code, verified ratings, business note) done + polished 2026-12-07.
2b. ~~Pilot release~~ live 2026-12-08, polish merged.
2c. **Bluetooth stage 2**, then the text concierge (Status).
3. **Step 7: Business verification and payouts** (decided by the owner, 2026-11-14; build after Step 6): Razorpay Route linked account per business, business share transferred per paid ticket, Razorpay KYC = identity check, "Verify location" at the pin, "Report this business", admin document review for free-only businesses. Owner must enable Route on the Razorpay test account first. HLD §6.8, architecture §23, checklist VER-01…07, PAYOUT-01…05.
4. **Finish:** ~~NFR-11 rate limits~~ (pilot-1, 2026-12-07); leave-home-by; optional R8 shrinking; full demo rehearsal on `demo` with the phone; server `q=` text search for bigger cities.
- Later latency win: fold `checkJoin` into `allocate`.

## Decisions
- **Product vision (owner, 2026-12-11). The source for the coming `docs/PRODUCT.md` and the hero video.**
  - The whole journey is automatic and **voice-first**:
    1. The user *speaks* to the app ("find me X nearby").
    2. The app recommends places by ratings against the wait.
    3. It offers "walk in now" or "reserve" based on the wait.
    4. It sets a leave-by time from the distance, with an alarm and a notification.
    5. At the place, when the ticket goes live, the app asks for Bluetooth.
    6. The "special box" (ESP32) in the service room detects arrival.
    7. **Early call:** when the current service is 20% done (of the average service time), the box calls the next person, who waits about 80% near the room. This absorbs walking time and lateness.
    8. When the next person enters, the box marks the current person served, which sends the rating notification, and calls the following person.
  - Already built: live waits, ratings (an on-screen ask and a 3-day card), remote join + payments (off in the pilot).
  - Corrected 2026-12-11 by the PRODUCT.md audit:
    - There is **no rating push** (no `AlertKind` for it).
    - `leaveHomeBy()` exists in `packages/shared/src/eta.ts` but is **unused** (QUE-15 unticked); the app shows only "Free until" and a head-back alert.
    - **In the pilot a free join needs the GPS check (150 m), so "join from home" = the paid reservation, which is off.**
  - New: voice concierge (speech in Hindi/English plus an AI model with tool use over the QPeer API; paid, so ask with costs first), recommendation ranking, alarms, the BLE box, the early call.
  - My notes: "served" triggered by the next person entering is more robust than relying on signal loss alone (people waiting outside the door). The 20% could adapt per queue to learned lateness.
  - Owner answered 2026-12-11:
    - The name stays **QPeer** for now.
    - The hero video shows one full user flow: first what already works (real screens), then a clearly labelled "Coming next" part (the vision).
- Owner agreed 2026-10-16: offline degrades, never blocks (B13); queue state decides "open", hours inform (B16); auto-close 30 min after the last hours range with Keep open (B20); device hash per walk-in (C2); signed offline ticket (C3); per-queue ticket validity with carry-over (C4). Architecture §23.
- Owner decided 2026-10-18: missed-turn rules A + R1–R4, Priority Pass + upgrade + C1–C6, ratings RT1/RT2, Skip uses the rejoin delay, R2 check code. 2026-10-30: when no regular waits, the priority head is called at once.
- Owner decided 2026-11-14: businesses created before Step 7 (dev/demo) stay unverified, no migration; the database starts clean at the real release (VER-07).
- Owner decided 2026-12-06 (Step 6): claim code = the existing 4-letter check code on a staff-added slip, entered **alone** (no number) after scanning the queue QR, to take over that ticket, once; codes unique among active tickets of a queue. Business page drops the "LAST 4 WEEKS" averages card (only the live wait answers "how long"; averages stay in Insights). Per-rating replies replaced by **one public note from the business** (owner writes/updates it in Insights; shown under the ratings with its date). Ratings: RT1/RT2 as before, **stars only (no tags)**; ask Rapido/ride-app style — when a ticket is served the Done screen shows "How was your visit to <place>?" with 5 big stars (experience), a second star row for service quality appears after the first tap, Submit + small Skip; a skipped rating comes back as a "Rate your visit" card on Home and on the past ticket for 3 days. Map and cards show one number (regular-customer experience); the business page shows the full split by lane (regular vs Priority Pass) in the stats card.
- Owner decided 2026-12-01 (redesign): look = Mukta, black/white/grey, green only for you/done/go; ticket "people before you" = the line in depth (style B), art only at called/done; search-first Home (map shows results); calm console (Call = served, rare actions in ⋮); 3-step new queue; AM/PM small beside times; UI changes by state not clock; categories Bank + Government office; "Urgent case" naming + staff Add a person; ConsoleState `nextCall`; map payload extras; phone-side search over the 25 km list. 2026-12-06: in-app Appearance Light | Dark | System (default System).
- My calls in Step 5 (owner may revisit): earnings owner-only (staff see analytics only); demo key accepted on dev too.
- My calls in pilot part 2 (owner may revisit): runtime version = app version (not fingerprint, architecture §23 "Pilot part 2"); the app never waits for an update at launch (`fallbackToCacheTimeout: 0`); Profile gets an About section (version, "Update ready" restart, "Demo server"/"Dev server" on non-production builds); production's ticket public key joins the one bundled key set.
- Owner decided 2026-12-07 (pilot release, `feat/pilot-1`): a scoped pilot with known clinics, APK sideloaded via a QR → download page, **no Play Store**; **payments off at the start** (Worker var `PAYMENTS_ENABLED`, app hides all money); **Google-only sign-in** (`EXPO_PUBLIC_PHONE_SIGNIN`, default off); **businesses approved on an admin page** (`/admin` on the Worker) **protected by Cloudflare Access** — new businesses pending and hidden from discovery, QR joins work at once (replaces VER-07's "stay unverified" for the map rule: migration 0011 approves every existing business); **waitlist by email** (+ optional WhatsApp, business fields) stored on our server (`POST /v1/waitlist`) for the coming product page on Cloudflare Pages; NFR-11 rate limits built (D1 fixed windows); "any doctor" multi-queue balancing = future. Architecture §23 "Decided 2026-12-07", checklist PILOT-01…06. *Admin protection changed 2026-12-08 (next item).*
- Owner decided 2026-12-08 (`feat/admin-google`): **no Cloudflare Access** (Zero Trust may ask for a card). `/admin` signs in with **Google through the app's existing Firebase project** (Web SDK 13.4.0 from gstatic, popup, redirect if blocked); the page is a data-free shell and `/admin/api/*` needs the Firebase ID token with provider `google.com`, verified email and an email in `ADMIN_EMAILS`; demo/load-test tokens never pass (Firebase verifier only). Failed sign-ins: 30 per IP per 10 min. Access code and vars removed. Architecture §12, §23 "Decided 2026-12-08", checklist VER-05 + PILOT-11.
- Owner approved 2026-12-10 (`feat/crowd-wait`, brief `.orch/briefs/crowd-wait.md`): **crowd → wait → level, one chain.** Crowd wait = ceil(count ÷ group size) × the queue's per-person minutes ÷ service points (computed when the counter posts); shown wait = max(queue wait, crowd wait); level from the shown wait: Quiet < 10 min, Busy 10–30, Packed > 30. Counters have group size and service points instead of Quiet/Busy limits (migration 0014). No level without a fresh crowd. Architecture §12, §22.
- Owner decided 2026-12-08 (`fix/pilot-polish-1`): **changed since approval** — an approved business that changes its name, category, address or pin stays approved and listed; each change is recorded (`business_changes`, migration 0012) and shown on the admin page until "Looks fine" or "Back to pending"; hours, phone and queues are not tracked. Admin page redesigned to look like QPeer's own tool (tiles, filters, drawer, inline asks, no browser dialogs). Architecture §23 "Decided 2026-12-08: changed since approval", checklist PILOT-12/13.

## Open questions
- ₹100 Priority Pass refund (dev, paid 2026-10-30 19:23) stuck `refund_due`: Razorpay test mode answers 400 `BAD_REQUEST_ERROR` "invalid request sent" to every refund on that payment. Owner can issue it from the Razorpay dashboard; since INC-067 our server adopts dashboard refunds.
- Real fees and revenue split.
- Paused illustration (shutter half up) never redone; paused uses the line with an amber door, so it may not be needed.
- B11 (watch, INC-016): process killed once during fast taps; not reproduced.

## Working rules
- Real work → Opus subagents with a brief in `.orch/briefs/`, one branch per task, `isolation: worktree` (subagents link/copy node_modules, `expo-env.d.ts`, `.expo/types` from main). I review, run `npm run check`, merge `--no-ff`, push. After: stop any leftover node processes holding the worktree (by PID) and delete it with `Remove-Item -LiteralPath '\\?\G:\dev\qpeer\.claude\worktrees\<name>' -Recurse -Force` (long paths), then `git worktree prune`.
- Worktree `node_modules`: the root one must be a **real folder with one junction per entry** of main's, and its `@qpeer` folder must link to the worktree's own packages. A single root junction makes tests run main's old `@qpeer/shared`. `apps/api`, `apps/mobile` and `packages/shared` can be plain junctions.
- Removing a worktree: unlink every junction first (`cmd /c rmdir` on each reparse point), then `Remove-Item` with the **literal** `\\?\` path (a variable in the path is blocked), then `git worktree unlock` and `prune`. Never delete recursively through junctions.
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
