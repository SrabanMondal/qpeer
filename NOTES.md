# QPeer Build Progress Notes

## Status
<!-- updated 2026-12-09 -->
Current task: pilot live; pilot polish **done** 2026-12-08/09.
- Merged and pushed. Migration 0012 applied to dev, demo and production. Workers deployed.
- First OTA update published: production branch, runtime 1.0.0, update group `9a0e8f40-3df1-4389-85f4-52bfc84a7fca`. The phone picked it up after two cold starts; the business screen shows the single status block.
- Not yet checked on the phone: the "You left the queue" toast. The admin page on production was not walked through by the owner ("that's enough").
- **Engineering page live:** https://qpeer.pages.dev/engineering (`apps/site/engineering.html` + `assets/eng.css`; brief `.orch/briefs/site-engineering-page.md`).
  - Shows the architecture and write-path diagrams, hard problems, load test, free-plan limits and privacy.
  - noindex, and disallowed in robots.txt. Linked only from the footer ("How it's built").
  - The owner presents with two pages: `/` = product story, `/engineering` = system design.
  - **Owner rule:** no incident numbers (INC-…) on public pages. "Those incidents are my story to tell through mouth, not through text."
  - Numbers on it come from the 2026-10-16 08:03 green full run: 300 customers, 10 queues, 300 s, 1,576 requests.
- **Crowd counter demo (2026-12-09)** is merged and live on **demo**. It answers the college's "camera" ask, with the camera as a crowd counter only.
  - Briefs: `.orch/briefs/crowd-model-check.md` and `crowd-demo-build.md`. Model results: `.orch/crowd/bench/RESULTS.md`. Media and models: `.orch/crowd/media/` (SOURCES.md).
  - Server: migration 0013 (`crowd_counters` with hashed tokens, `crowd_readings`), `POST /v1/crowd` (counter token), admin counter block, and `crowd` on `/v1/map` and the business detail (null after 5 min).
  - App: crowd tag on the map, rows and business page. `EXPO_PUBLIC_MAP_POLL_MS=5000` in the demo profile only.
  - Dashboard: `tools/crowd-counter` (uv, FastAPI, `uv run python -m crowd_dashboard` → localhost:8000).
    - 4 Pexels clips feed 4 demo businesses near Residency Road. Tokens are in the gitignored `tools/crowd-counter/.env.demo`.
    - YOLOX-tiny runs every 2 s per tile, on the whole frame or 2×2 tiles + whole (the street queue).
    - It must send its own User-Agent: Cloudflare answers 403 to `Python-urllib`.
  - Live check 2026-12-09: all 4 tiles posted to demo, and the readings changed in D1.
  - **The crowd demo runs on the DEMO env** (owner, 2026-12-09). It is "the older APK env with lots of demo businesses and Razorpay test payments": demo has 19 businesses and about 1,067 payments, dev has 6.
    - A brief misunderstanding seeded dev too. Dev now also has 0013, a dev Worker deploy and 4 crowd businesses, plus 5 s map refresh in the preview profile. All of that is harmless and was left in place.
    - `.env.demo` points at demo.
    - The demo APK is EAS build `e75d2f4d-4408-433c-8c4d-d2db3da60453`. Builds `f5421f60…` and `4e180521…` were cancelled. The owner installs the demo APK in place of production.
  - Queues close by cron around 23:30. Re-run `npm run demo:crowd-seed -- --env demo` before a demo: it reopens them and issues new tokens.
  - **Production lacks 0013.** Main's map query joins `crowd_readings`, so apply 0013 before ANY production Worker deploy (owner's OK). The production Worker is still on the pre-crowd code.
  - Known: `detector.py` has a duplicate `touches_inner_border` (left as benched). The bus-stand mask also hides people standing in front of the cardboard figure.
- **2026-12-12: app tour and map (pushed).**
  - `docs/APP_TOUR.md` + `docs/screens/` (17 shots, light/dark chosen per screen; raws in `.orch/screens/raw/`). README teaser. `docs/PRODUCT.md` + `docs/archive/INVENTORY.md`; the archive move of 7 superseded docs is waiting on the owner.
  - Map is now Mapbox **Standard** (`StyleImport` lightPreset day/night, POI labels hidden, `*EmissiveStrength: 1` on our layers).
  - Map polish:
    - pills collide by `pillSortKey`, and hidden places keep a dot;
    - taps go through rendered-feature queries (`pickMapTap` in shared);
    - the selected Join remounts;
    - the logo is inset.
  - Phone-verified on **demo** via OTA. **Not yet on production.**
  - Known: the Insights "people per day" chart shows "…" instead of dates. Demo data: the phone account is staff on "Residency Road Eye Care", plus the deactivated "Sunrise Family Clinic".
- **2026-12-14: Bluetooth gate stage 1 is live on demo and owner-verified with a real phone.** nRF Connect advertises `QPDEMO01`; the laptop (`bleak`) is the receiver; `/counter` page.
  - Arrived → walked away → #1 served, #2 auto-called.
  - Migration 0015 is applied on demo only.
  - Seed: `node scripts/demo/ble-seed.ts --env demo` (PowerShell: call node directly; npm drops `--`). Guide: `tools/crowd-counter/BLE_DEMO.md`.
  - nRF settings that worked:
    - service data on UUID `fd32458a-…5d47`, data `515044454D4F3031`;
    - not connectable;
    - interval 160 (100 ms);
    - Tx power 1 (my advice; the owner's phone showed -7 by default).
- **Stage 2, in progress (owner chose option A: our own Kotlin Expo module; a new APK is fine and shared as a download link).**
  - 4 slices, run in order:
    1. server: rotating IDs + FCM `ble_start`/`ble_stop` (brief `.orch/briefs/ble-stage2-slice1-server.md`);
    2. native sender module (foreground service);
    3. app integration (triggers, permissions, FCM background wake, QR fallback);
    4. version 1.0.1 demo APK + full phone test.
Next step: finish stage 2 slice by slice; other open items below; Step 7 (verification/payouts) per Plan.

What the polish branch contained:
1. Business screen: one status block (`apps/mobile/src/screens/verification-status.tsx` `BusinessStatus`) instead of "Waiting for approval" + amber "Not listed yet" (said twice). JS-only.
2. Ended ticket: no toast repeating "You left the queue"; cancel shows a toast only when there is a refund. JS-only.
3. Admin page: no `prompt()/confirm()` (in-app browser blocks them: Reject threw "prompt() is not supported", Back to pending looked dead though the server changed state); inline reason/confirm; list refetches after each action; `cache: "no-store"`.
4. "Changed since approval": table `business_changes` (migration 0012); owner edits of name/category/address/pin on an APPROVED business keep it visible but record old→new; admin "Looks fine" (`POST /admin/api/businesses/:id/changes/reviewed {until}`) or "Back to pending". Hours/phone/queues not tracked; pending/rejected not tracked (subagent's call); any approval decision marks changes reviewed (subagent's call).
5. Admin redesign 2 (`apps/api/src/modules/admin/page.ts`; brief `.orch/briefs/admin-redesign-2.md`; shots `.orch/admin/v2/`). Redesign 1 (stat cards, pill tabs, status pills, drawer) was rejected by the owner as "generic AI slop". Redesign 2 is built from owner-picked references in `.orch/admin/refs/` (Linear list and Triage, HEY Screener, Wikipedia diff; owner's Pinterest board "Premium product UI"). It is one quiet page in Inter, light and dark by system setting, with these sections:
   - New businesses: Approve/Reject on the row, keys j/k/1/2, inline required reason.
   - Changed since approval: the row expands to an old|new diff with two OSM pin maps and "Moved X m".
   - Waitlist, with CSV download.
   - All businesses: folded, searchable; uses new `status=decided` on `GET /admin/api/businesses`.
   The focused-row arrow is a drawn Lucide-style CSS mask (owner asked for a better arrow). OSM maps are [unverified] under the real CSP. Known nit: OSM attribution covers the bottom of the small maps.

**Live now (production):**
- API `https://qpeer-api-production.qpeer-api.workers.dev` (D1 `qpeer-prod`, migrations 0000–0011, `PAYMENTS_ENABLED=false`, ticket key `ticket-6244db7c`, secret `ADMIN_EMAILS` = srabanmondal1@gmail.com, `ADMIN_FIREBASE_*` vars for the Firebase web app "QPeer admin", `WAITLIST_ORIGINS` = qpeer.pages.dev + previews).
- Admin `/admin` behind Google sign-in (owner signed in OK). Site https://qpeer.pages.dev (v2 two-sided story, Fraunces headlines; `/pilot` links production APK EAS build 5a94820a 1.0.0; `/privacy`).
- Production APK `.orch/apk/qpeer-production-1.0.0.apk` installed on the owner's phone and checked 2026-12-08 21:08–21:22: Google-only sign-in (account picker shows "continue to QPeer"), no money UI anywhere, new business → "Waiting for approval" → approved on /admin → appeared on Home ("QPeer Test Clinic · 13 m · No wait") → joined #1 → left. All OK.
- Test data on production: business "QPeer Test Clinic" (owner Google account 5pom0pom5@gmail.com "po mon", queue OPD open), set back to **pending** (hidden from map). Reject/deactivate it or keep for the next test.
- The phone's app is signed in as 5pom0pom5@gmail.com (owner picked it), Customer mode.

**College critique (2026-12-09), plan proposed, NOT decided.** The college's objections:
- the app is "too simple";
- it "needs a human operator" (staff taps make the data unreliable);
- "use cameras, make it automatic".

Proposed answer: "automatic by default, manual only by exception". In this order:
1. **Measurement fix, no hardware.** Service time = check-in → next "Next"; arrival delay = call → check-in. Today's call-to-call interval mixes the two.
2. **Reverse-BLE gate.**
   - While a ticket is active, the app advertises a ticket ID that rotates every few minutes, from a foreground service.
   - An ESP32 receiver (₹400–800) at the counter reports signal strength over Wi-Fi.
   - The called ticket comes near → checked in; its signal is lost → served. Two receivers give the direction.
   - Only the server maps IDs to tickets.
   - Chosen over phone-side scanning, because Android limits background scans.
   - Rejected as primary: GPS geofence, UWB, NFC, Wi-Fi, ultrasound.
   - **Owner confirmed this flow on 2026-12-10 and added it to the plan:**
     1. The called ticket's signal is heard at the counter → arrived, which is the ticket check.
     2. The signal is gone for about 30–60 s → served → auto-next.
   - Rules:
     - A ticket heard before it is called is only noted as "here, waiting".
     - No-shows use the existing grace / MISSED / rejoin flow.
     - Auto-next is a per-queue toggle, and the staff tap is always available.
     - The receiver goes at the counter or cabin door, not in the waiting room.
     - The edge device smooths the signal strength and sends only arrived/left events, never raw readings.
   - **Stage 1, demo:**
     - The laptop is the receiver (Python `bleak` on Windows), with a device token like the crowd counter.
     - The phone advertises a test ID with the nRF Connect app, mapped to a demo ticket. No app change.
   - **Stage 2, product:**
     - The QPeer app advertises from a native BLE module plus an Android foreground service, with a visible notification. This needs a new APK; the owner is fine with that.
     - It asks for the "Nearby devices" permission (`BLUETOOTH_ADVERTISE`, no location) and shows the system "turn on Bluetooth" dialog. Apps can't turn Bluetooth on silently since Android 13.
     - It asks when the ticket is 2–3 places from the front, and advertises only until the ticket ends.
     - If the user declines: counter QR scan, then the staff tap.
3. **Camera only as an on-device room counter.** It stores a count only, never frames, and checks the app's queue against reality. A camera for "served" or at the exit gate was rejected: it can't tell which ticket left, companions and staff corrupt the count, and it's a privacy problem.
4. **Campus pilot** (fee counter or exam cell) for evidence from real use.
5. Fallbacks: counter-QR scan, then a staff tap.

Waiting on the owner: the college timeline and grading, and whether to build any of this.

**Small open items:** Google sign-in branding in Google Cloud console (app name QPeer, logo, support email) so the web popup says "QPeer" (owner step, optional); new-account data deletion has no admin action — manual DB job on request (owner not yet answered whether to build one); demo-era phone sign-ins persist after installing the production APK over a demo one; section 7 of the site needs real partner names; name discussion parked (QPeer kept; WaitMap favoured).
- Lesson: never put Markdown with backticks inside a double-quoted shell string (2026-12-07 it ran the quoted commands, incl. a stray Pages preview deploy). Edit NOTES with the Edit tool or write blocks from a file.

**Earlier history (pushed):** redesign + 5 phone review rounds (briefs `.orch/briefs/redesign-phone-fixes-*.md`), Step 6 claim code + verified ratings + business note + polish, pilot parts 1–3. Design guide `docs/QPeer_v1_UI_Design_Guide.md` is the law for UI work. Demo env still has 11 seed ratings (`seed-r*`) on Residency Road Eye Care.

**Done earlier (pushed, GitHub private `https://github.com/SrabanMondal/qpeer`, push after every merge, chain with `&&` — INC-074):** Steps 0–5, load test, payments, README. Every bug and fix: `docs/runbook/` (INC-001…075). Decisions per step: architecture §23.

## Environments
- **`dev` deleted 2026-12-10 (owner: "we will maintain a demo and a prod environment").** The `qpeer-api-dev` Worker and D1 `qpeer-dev` (`a9adedc6-…`) are gone. A backup export is at `.orch/backup/qpeer-dev-2026-12-10.sql`.
  - Code cleanup done (`chore/remove-dev-env`): no `env.dev`, `deploy:dev` or `--env dev` left; the app default and the eas `development`/`preview` profiles use demo; allow-lists are local/demo; docs list local, demo, loadtest, production.
  - Plain `wrangler dev` (local) is unaffected.
  - The Razorpay **test** webhook pointed at dev, so it is now dead. Owner step: point it at demo `/v1/webhooks/razorpay` and set `RAZORPAY_WEBHOOK_SECRET` on demo. Until then, demo payments are confirmed by the app's verify call and the 15-min `recover_orders` cron.
- `demo` Worker `https://qpeer-api-demo.qpeer-api.workers.dev`, D1 `qpeer-demo`; migrations 0000–0013; seeded (above). Now the only non-production env besides loadtest.
- `loadtest` Worker `https://qpeer-api-loadtest.qpeer-api.workers.dev`, D1 `qpeer-loadtest`; `LOADTEST_JWKS`.
- `production` Worker `https://qpeer-api-production.qpeer-api.workers.dev` (name `qpeer-api-production`: wrangler adds `-<env>`), D1 `qpeer-prod` (`b5e8c4b2-…`, created by the owner 2026-12-07); `PAYMENTS_ENABLED="false"`. No dev/demo/loadtest routes or test keys (allow-list gates, `apps/api/test/production.test.ts`).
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
2b. **Pilot release** (2026-12-07/08): parts 1–3 live; polish batch `fix/pilot-polish-1` to merge (Status).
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
