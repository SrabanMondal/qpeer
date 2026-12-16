# Bluetooth gate demo (stage 1)

The laptop is the receiver at the door of a service room. A phone running **nRF Connect**
plays a customer's ticket by sending a fixed beacon id. When the called person walks up to the
door, QPeer marks the ticket **arrived** (the ticket check). When they walk away, or the next
person comes in, QPeer marks them **served** and calls the next person by itself. When the person
at the counter is 20% into their service, the next person gets "You're next. Come to the door
now."

No app change is needed. The demo room is **Demo · Eye Clinic Room 1** near Residency Road
(about 3 min a person, so the early call comes about 36 s after someone arrives).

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
`tools/crowd-counter/.env.ble` (never printed; the old token stops working). Re-run it before
each demo.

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

Open http://localhost:8000/counter. It shows the room, each QPeer beacon heard with a live
signal bar (the two marks are the near and gone thresholds) and its state (near / far / gone),
the ticket at the counter, the next ticket, the early call with its countdown, and the last events
with QPeer's answer to each. The crowd tiles stay at http://localhost:8000.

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
above -65 dBm for 2 s; gone below -80 dBm or unheard for 30 s (`leaveS`), 10 s in demo mode
(`demoLeaveS`, `demoMode: true`). The signal is averaged over about 3 s.

**The QPeer app's ids change every 5 minutes** (the `QPDEMO…` ids do not). When such an id is
heard above `exitDbm` for 2 s but is not near, the gate sends **seen**. It checks nobody in: it
only tells QPeer that a person who is already here (with the phone in a bag, say) now has this
id, so the old id going quiet does not mark them served. When that id goes, the gate sends
**left** for it, as for a near one.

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
