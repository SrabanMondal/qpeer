# Bluetooth gate demo (stage 1)

The laptop is the receiver at the door of a service room. A phone running **nRF Connect**
plays a customer's ticket by sending a fixed beacon id. When the called person walks up to the
door, QPeer marks the ticket **arrived** (the ticket check). When they walk away, or the next
person comes in, QPeer marks them **served** and calls the next person by itself. When the person
at the counter is 20% into their service, the next person gets "You're next. Come to the door
now."

No app change is needed. The demo room is **Demo · Eye Clinic Room 1** at MIET, Kot Bhalwal
(moved from Residency Road on 2026-12-19; joins within 1000 m; 3 min a person, so the early
call comes 36 s after someone arrives).

For the presentation with two real phones and the QPeer app, see
[Stage demo (MIET)](#stage-demo-miet) below.

## What the phone sends

| Field | Value |
|---|---|
| Service UUID (128-bit) | `fd32458a-cc90-47d9-917e-7b8c98725d47` |
| Service data | the beacon id as 8 ASCII bytes (hex below) |
| Beacon ids | `QPDEMO01` (bound to ticket #1), `QPDEMO02` (bound to #2) |

Hex of the ids (nRF Connect asks for service data in hex):

- `QPDEMO01` → bytes `51 50 44 45 4D 4F 30 31` → type `515044454D4F3031`
- `QPDEMO02` → bytes `51 50 44 45 4D 4F 30 32` → type `515044454D4F3032`

The same UUID is `QPEER_BLE_SERVICE_UUID` in `packages/shared/src/ble.ts` and
`QPEER_SERVICE_UUID` in `ble_gate/beacon.py` (a test keeps them equal).

**Size:** an advertisement holds 31 bytes. Flags (3) + service data with a 128-bit UUID and 8
bytes (26) = 29 bytes. So do **not** also add a separate "Service UUID" record or the device
name to the advertising data: the packet would be too large and the phone refuses to start.

## 1. Set up nRF Connect (Android)

Checked against Nordic's forum posts, not against the app on this phone: names of buttons can
differ a little between app versions. If a step looks different, use the fallback below.

1. Install **nRF Connect for Mobile** (Nordic Semiconductor) from the Play Store. Turn Bluetooth on.
   Allow "Nearby devices" when asked.
2. Open the **Advertiser** tab and tap **+** (new advertising packet). Name it `QPDEMO01`.
3. Under **Advertising data**, tap **Add record** → **Service Data**.
   - UUID: `fd32458a-cc90-47d9-917e-7b8c98725d47`. Type it **with the dashes**: without them the
     app says "Invalid UUID".
   - Data: `515044454D4F3031` (hex of `QPDEMO01`).
4. Leave **Scan response data** empty. Do not add the device name.
5. Options:
   - **Connectable: off** (non-connectable). The gate only listens; nothing connects.
   - **Advertising interval / mode: low latency** (about 100 ms between packets) so the laptop
     hears the phone often.
   - **TX power: high** (or medium, if the phone is "near" from too far away; see calibrate below).
   - Timeout: none (advertise until stopped).
6. Save, then switch the packet **on**. Make a second packet `QPDEMO02` with data
   `515044454D4F3032` if you have a second phone.

### Fallback if the app can't set service data

The gate also accepts (only with the `QP` prefix, so nothing else nearby matches):

- **Manufacturer data**: company id `0xFFFF` (the test id), data `515044454D4F3031`; or
- **Complete local name** `QPDEMO01` (Add record → Complete Local Name; set the phone's
  Bluetooth name or the advertiser's name field to `QPDEMO01`).

## 2. Seed the demo room

Git Bash, repo root. On the demo Worker (the orchestrator runs migrations and deploys first):

```
npm run demo:ble-seed -- --env demo
```

or against a local `wrangler dev --env demo` (`cd apps/api && npx wrangler dev --env demo`):

```
node scripts/demo/ble-seed.ts --local
```

It resets the room: the queue closes and opens again, tickets #1 Asha Verma, #2 Ravi Kumar,
#3 Meera Gupta and #4 Imran Sheikh are added, **#1 is called**, `QPDEMO01` → #1 and
`QPDEMO02` → #2, auto-next is on, and a new receiver token goes to the gitignored
`tools/crowd-counter/.env.ble` (never printed; the old token stops working). A reset also
makes the room forget the per-person time it learned from earlier runs, so the early call
always comes 36 s after an arrival. Re-run it before each demo.

**One phone:** play #1 first. When #1 is served and #2 is called, move the id to #2 without
starting over:

```
npm run demo:ble-seed -- --env demo --bind QPDEMO01=2
```

(`--bind` only changes bindings; add `--reset` to start the room over with your own bindings.)

## 3. Start the dashboard

```
cd tools/crowd-counter
uv sync
uv run python -m crowd_dashboard            # crowd tiles + the gate (because .env.ble exists)
uv run python -m crowd_dashboard --no-tiles # the gate only
```

Open http://localhost:8000/counter. It is a display for a projector, with no buttons: NOW
SERVING and NEXT in large type, a line under each, a short strip of what happened, and a
preview of the 128 × 64 OLED screen (see [Display state](#display-state)). The beacons heard,
with live signal bars (the two marks are the near and gone thresholds), their state (near /
far / gone) and the gate's events with QPeer's answers are in **Signals**, collapsed at the
bottom. The crowd tiles stay at http://localhost:8000.

The dashboard reads `.env.ble` again when a seed or `stage.ts` rewrites it (within 3 s), so
it can keep running across resets.

`--no-ble` turns the gate off; `--ble` turns it on without `.env.ble` (it then only shows
signals and sends nothing).

## 4. The demo

| You do | The counter page shows | The phone app / console shows |
|---|---|---|
| Phone `QPDEMO01` in your pocket, 5 m or more from the laptop | QPDEMO01 far | #1 called |
| Walk up and stand by the laptop | after ~6 s: QPDEMO01 near; event "arrived #1"; At the counter #1, ticket checked; early call counting down | console: #1 arrived |
| Wait about 36 s | Early call: "Sent to #2"; Next #2 "come to the door now" sent | #2 gets the push (a real app ticket; the demo tickets have no phone, so only the page shows it) |
| Walk away (or turn the advertiser off) | after 10 s: event "left · served #1 · called #2" | #1 served, #2 called |
| (one phone: `--bind QPDEMO01=2`) walk back up as #2 | "arrived #2"; At the counter #2 | #2 arrived |

With two phones, #2 can walk in while #1 is still at the counter (after the early call): QPeer
marks #1 served and #2 arrived in one step.

Without a phone at all, play the same script with simulated signals:

```
uv run python -m crowd_dashboard --no-tiles --ble-simulate   # watch /counter
uv run python -m ble_gate run --simulate                     # the same in the terminal
```

## 5. Pick the thresholds in the room

```
uv run python -m ble_gate calibrate --seconds 60
```

It prints the live signal of each QPeer beacon every second. Stand where "at the counter"
should start and note the value; walk to where "gone" should be. Put them in `ble.json`:
`enterDbm` a little below the at-the-counter value, `exitDbm` 10–15 dB lower. Defaults: near
above -65 dBm for 2 s; gone below -80 dBm or unheard for 30 s (`leaveS`), 20 s in demo mode
(`demoLeaveS`, `demoMode: true`). The signal is averaged over about 3 s.

**The QPeer app's ids change every 5 minutes** (the `QPDEMO…` ids do not). When such an id is
heard above `exitDbm` for 2 s but is not near, the gate sends **seen**. It checks nobody in: it
only tells QPeer that a person who is already here (with the phone in a bag, say) now has this
id, so the old id going quiet does not mark them served. When that id goes, the gate sends
**left** for it, as for a near one.

## Stage demo (MIET)

Two real phones with the QPeer app: the owner's Oppo and a friend's Redmi. Nobody opens Business
mode or taps a staff button. The owner runs one command, once, at a known moment. Everything
else is the laptop hearing the phones and QPeer's own early call.

All commands below are for PowerShell at the repo root (PowerShell drops npm's `--`, so they
call `node` directly). `stage.ts` talks only to the demo Worker.

### Timings

- 3 min a person, so the early call ("You're next · come to the door now") comes **36 s** after
  someone checks in (20%). Every `prepare` makes the room forget the time it learned before,
  so this stays 36 s.
- The laptop checks a phone in about 4–6 s after it comes near (above −65 dBm for 2 s, on a
  3 s average). A phone that goes quiet counts as gone after 20 s (demo mode).
- Joins work within 1000 m of the MIET pin (OpenStreetMap node 9792271703, a point, not a
  campus outline).

### Phones (the day before)

1. QPeer **1.0.2** on both (Profile → About). A 1.0.1 or 1.0.0 app has no hands-free check-in.
2. A **different Google account** on each phone.
3. **Notifications** allowed (the early call is a notification; no permission, no wake).
4. **Nearby devices** allowed (Android 12+; the ticket row asks for it).
5. Bluetooth and location on.
6. Background: on the **Oppo**, QPeer set to **Allow background activity** (Battery → app
   settings). Measured 2026-12-18: with it, 24 min screen-off passed; with the default
   "Smart mode", ColorOS froze the app. On the **Redmi / Xiaomi** this is **not measured**.
   Set QPeer's battery saver to "No restrictions" and Autostart on, then try the whole run
   once at home (below) with the screen off.

`prepare` reads what it can over USB (model, app version, notifications, nearby devices,
battery exemption) for any phone on `adb devices`. It only reads.

### Before the audience comes in

```
node scripts/demo/stage.ts --env demo prepare
cd tools/crowd-counter
uv run python -m crowd_dashboard
```

`prepare` checks the demo API, D1's rows written today (it warns above 70k: the free plan
allows 100k a day for the whole account, and that was hit on 2026-12-18), the laptop's
Bluetooth adapter and the phones, then resets the room: **#1 at the counter** (called and
checked in), **#2 waiting**, auto-next on. Both are pretend people, marked "(sim)". It writes a
new receiver token to `.env.ble` and prints the room. It runs no history seed (it writes about
40 D1 rows; a history seed writes about 10k).

Window 1: http://localhost:8000 (the 4 camera tiles). Window 2, on the projector:
http://localhost:8000/counter. If the dashboard was already running, leave it: it picks up
the new token by itself.

### The run

| # | You do | Say (suggestion) | Counter shows | Phones show |
|---|---|---|---|---|
| 1 | Show both windows | "Cameras estimate the crowd; this is the room's door display." | NOW #1 (sim) checked in · NEXT #2 (sim) | – |
| 2 | Owner, then friend: join **Demo · Eye Clinic Room 1** in the app | "We join like anyone, from the map." | NEXT #2 stays; #3, #4 wait | #3 / #4; "Hands-free check-in is on. Just walk to the counter." |
| 3 | `node scripts/demo/stage.ts --env demo step` | "The doctor finishes with #1." | "#1 served", "#2 checked in"; NOW #2 | – |
| 4 | Wait about 36 s | "At 20% into #2's visit, QPeer calls the next person." | "#3 asked to come"; NEXT #3 · on the way · come-now sent | Owner: "You're next · come to the door now" |
| 5 | Owner walks into the room | "No tap: the laptop hears my phone." | "#2 served", "#3 checked in"; NOW #3 · NEXT #4 | Owner: at the counter |
| 6 | Wait about 36 s | – | "#4 asked to come" | Friend: "come to the door now" |
| 7 | Friend walks in, owner walks out | "The next person coming in ends my visit." | "#3 served", "#4 checked in"; NOW #4 | Owner: served; friend: at the counter |

**Keep both phones outside the room (well away from the laptop) until each gets its
notification.** A phone heard near the door before its call is only noted as "at the door"
and the laptop will not announce it again while it stays near.

The OLED preview under the strip is what an ESP32 with a 128 × 64 screen will show at the door
later (see [Display state](#display-state)).

### If a step fails

- **What is the room doing?** `node scripts/demo/stage.ts --env demo status` (who is at the
  counter, who waits, the early call).
- **`step` refuses:** it only runs from #1 at the counter, #2 next and someone waiting after
  #2. Join from the phones first. Already ran: carry on. Start over: `prepare` (both phones
  join again).
- **The laptop does not hear a phone** (no "checked in" a few seconds after walking in): open
  **Signals** at the bottom of the counter page. No id at all: Bluetooth off on the phone,
  "Nearby devices" refused, or the app was frozen (background setting). Last resort, same
  effect as being heard at the door: `node scripts/demo/stage.ts --env demo arrive 3` (or 4).
- **A phone was noted "at the door" too early:** walk out for 20 s and come back in.
- **No notification:** the counter still shows "asked to come"; walk in anyway. Without the
  app, the ticket's counter code (ticket screen → Show ticket code) is the manual check.
- **"QPeer not reached" on the page:** network. The display keeps the last state and says so.

### Rehearsal without phones

```
node scripts/demo/stage.ts --env demo rehearse
cd tools/crowd-counter
uv run python -m crowd_dashboard --no-tiles --rehearse
node scripts/demo/stage.ts --env demo step
```

`rehearse` makes #3 and #4 pretend people too and binds them to the virtual phones `QPDEMO03`
/ `QPDEMO04`. The dashboard with `--rehearse` plays them through the same gate code: each walks
in 5 s after its early call, and #3 walks out when #4 is in. The page shows a yellow
**REHEARSAL** bar. It cannot reach the live demo: the token file says `STAGE_MODE=rehearsal`,
the live dashboard refuses it (and a rehearsal dashboard refuses a live one), and the next
`prepare` revokes the rehearsal token and leaves QPDEMO03/04 unbound. `prepare` also warns
if a rehearsal dashboard is still running on port 8000.

**At home with the phones:** pin the room near you, so the joins pass the 1000 m check:
`node scripts/demo/stage.ts --env demo prepare --lat <deg> --lng <deg>`. The location is
sent to the demo server only and never printed. Run `prepare` without them before the show
to move the room back to MIET.

## Display state

`GET http://localhost:8000/api/display` (the dashboard; start it with `--host 0.0.0.0` for a
device on the same network). The counter page and its OLED preview draw from this one object;
the ESP32 will poll it the same way. Version 1:

| Field | Meaning |
|---|---|
| `v` | `1` |
| `mode` | `"live"` or `"rehearsal"` |
| `room` | The room's name, or null before QPeer answered |
| `online` | QPeer answered within the last 15 s |
| `now` | The ticket at the counter, or null: `{ label, sim, status, time }`; `status` `"checked_in"` (time = check-in) or `"called"` (time = called) |
| `next` | Who the next call takes, or null: `{ label, sim, status, time }`; `status` `"come_now"` (time = when the early call went), `"at_door"` (heard near, still waiting), `"waiting"` (time null) |
| `events` | At most 5, newest first: `{ time, text, sim }`, e.g. "#3 checked in", "#4 asked to come", "#3 served", "#2 called", "#4 at the door" |
| `oled` | Three lines for the 128 × 64 screen (below) |
| `at` | The dashboard's clock, epoch ms |

`label` is the ticket number as shown ("3"). `sim` is true for a person staff added by name (in
the demo, the pretend people). `time` is "HH:MM" on the laptop's clock.

**OLED:** draw `oled[0]` at text size 2 from (0, 0), `oled[1]` at size 2 from (0, 24),
`oled[2]` at size 1 from (0, 56), white on black. Size 1 is a 5 × 7 glyph in a 6 × 8 cell (21
characters a line); size 2 doubles each pixel (10 characters). Use the font table `OLED_FONT`
in `static/oled.js` (upper case, digits, `# : - . , / ?` and space), so the device matches the
preview pixel for pixel. The dashboard keeps each line within its length and in that set.

## Troubleshooting

- **"scanner error" on the page, or `uv run python -m ble_gate scan` says adapter found: no.**
  Windows Bluetooth is off or in airplane mode: Settings → Bluetooth & devices → Bluetooth on.
  Then restart the dashboard.
- **No beacon on the page.** Check that the advertiser is on (nRF Connect shows it as
  advertising), the UUID has its dashes and the data is exactly 16 hex digits. Run
  `uv run python -m ble_gate scan --seconds 10`: it lists the QPeer ids it heard. Some phones
  stop advertising with the screen off; keep it on. Try `"scanningMode": "active"` in `ble.json`.
- **Beacon shows but no events.** It must stay above `enterDbm` for 2 s: walk closer or raise
  the TX power, or lower `enterDbm` (calibrate).
- **Events "401".** The receiver token is old (a new seed revoked it) or `.env.ble` points at
  another environment: re-run the seed and restart the dashboard.
- **"unknown beacon".** The id is not bound to a ticket of this room (seed again, or `--bind`).
- **"ignored".** The ticket ended or was never called; "seen" and "left" for someone who never
  arrived are ignored too (normal for phones that pass by or wait further away).
- **"seen" with "present".** Normal: a person who is already here got a new id. The beacon list
  can show that id as "far" while the person is still at the counter.
- **"seen" with 400.** The QPeer server is older than this gate: deploy the API first.
- **Arrives from too far away / flaps at the door.** Lower the TX power, or raise `enterDbm`;
  keep `exitDbm` 10–15 dB below it.

Privacy: the gate keeps and shows only QPeer beacon ids. It never stores or prints Bluetooth
device addresses, and ignores every other device.
