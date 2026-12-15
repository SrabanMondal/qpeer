"""Bluetooth gate without the dashboard.

  uv run python -m ble_gate calibrate [--seconds 60]   live RSSI of QPeer beacons (pick thresholds)
  uv run python -m ble_gate scan [--seconds 10]        does bleak work here? (adapter check)
  uv run python -m ble_gate run [--simulate]           the gate in the terminal: events and answers

The dashboard runs the same gate on its /counter page (python -m crowd_dashboard --ble).
Only QPeer beacon ids are printed; device addresses never are.
"""

import argparse
import asyncio
import sys
import threading
import time

from . import config
from .beacon import display_id
from .gate import Gate
from .scan import adv_beacon, start_scanner, usable_rssi


def _calibrate(seconds: float, mode: str):
    from bleak import BleakScanner

    last: dict[str, tuple[float, float]] = {}  # beacon -> (rssi, t)
    other = [0]

    def cb(_device, adv):
        bid = adv_beacon(adv)
        if bid is None:
            other[0] += 1
            return
        if usable_rssi(adv.rssi):
            last[bid] = (float(adv.rssi), time.monotonic())

    async def main():
        scanner = BleakScanner(detection_callback=cb, scanning_mode=mode)
        await scanner.start()
        print(f"Scanning ({mode}) for {seconds:.0f} s. Walk the phone to the door and away.")
        end = time.monotonic() + seconds
        try:
            while time.monotonic() < end:
                await asyncio.sleep(1.0)
                now = time.monotonic()
                row = [f"{display_id(bid)} {r:5.0f} dBm" + (" (old)" if now - t > 3 else "") for bid, (r, t) in sorted(last.items())]
                print(f"[{seconds - (end - now):5.0f} s] " + ("  ".join(row) or "no QPeer beacon heard yet"))
        finally:
            await scanner.stop()
        print(f"Other Bluetooth advertisements ignored: {other[0]}")

    asyncio.run(main())


def _scan_check(seconds: float, mode: str):
    """Adapter check: starts bleak, counts advertisements (no addresses), reports errors."""
    from bleak import BleakScanner

    seen = {"all": 0, "qpeer": set()}

    def cb(_device, adv):
        seen["all"] += 1
        bid = adv_beacon(adv)
        if bid:
            seen["qpeer"].add(bid)

    async def main():
        scanner = BleakScanner(detection_callback=cb, scanning_mode=mode)
        await scanner.start()
        await asyncio.sleep(seconds)
        await scanner.stop()

    try:
        asyncio.run(main())
    except Exception as e:  # noqa: BLE001
        print(f"adapter found: no ({type(e).__name__}: {e})")
        return 1
    print(f"adapter found: yes ({mode} scan, {seconds:.0f} s)")
    print(f"advertisements heard: {seen['all']}; QPeer beacons: {', '.join(sorted(display_id(b) for b in seen['qpeer'])) or 'none'}")
    return 0


def _run(a):
    s = config.load(a.settings, a.env, demo=False if a.no_demo else None)
    gate = Gate(s)

    def show(e):
        what = e["outcome"] or ""
        extra = ""
        if e["served"]:
            extra += f" served {', '.join('#' + x for x in e['served'])}"
        if e["called"]:
            extra += f" called #{e['called']}"
        label = f" #{e['label']}" if e["label"] and not e["served"] else ""
        print(f"  {display_id(e['beaconId'])} {e['type']:<7} rssi {e['rssi']} -> {e['status']} {what}{label}{extra}", flush=True)

    gate.on_event = show
    gate.start()
    print(f"QPeer API: {s.api_url or 'not set'} · token {'set' if s.token else 'missing'} · leave after {s.gate.leave_s:.0f} s")
    try:
        if a.simulate:
            from . import simulate

            sim = threading.Thread(target=simulate.run, args=(gate,), kwargs={"log": lambda m: print(m, flush=True)}, daemon=True)
            sim.start()
            last_ec = None
            while sim.is_alive():
                time.sleep(1.0)
                room = gate.room or {}
                ec = room.get("earlyCall")
                key = None if not ec else (ec.get("forLabel"), ec.get("sentAt"))
                if key != last_ec and ec:
                    when = "sent to #" + str(ec.get("sentTo")) if ec.get("sentAt") else "due"
                    print(f"  early call for #{ec.get('forLabel')}: {when}", flush=True)
                last_ec = key
            time.sleep(STATE_GRACE_S)
        else:
            start_scanner(gate, s.scanning_mode)
            while True:
                time.sleep(1.0)
    except KeyboardInterrupt:
        pass
    finally:
        gate.stop.set()
    room = gate.room or {}
    cur = room.get("current") or {}
    nxt = room.get("next") or {}
    print(f"room: now #{cur.get('label')} {cur.get('state')} arrived={bool(cur.get('arrivedAt'))} · next #{nxt.get('label')}")
    return 0


STATE_GRACE_S = 4.0


def main():
    p = argparse.ArgumentParser(prog="ble_gate", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("calibrate")
    c.add_argument("--seconds", type=float, default=60)
    c.add_argument("--mode", choices=["passive", "active"], default="passive")
    k = sub.add_parser("scan")
    k.add_argument("--seconds", type=float, default=10)
    k.add_argument("--mode", choices=["passive", "active"], default="passive")
    r = sub.add_parser("run")
    r.add_argument("--simulate", action="store_true", help="scripted RSSI instead of the radio")
    r.add_argument("--no-demo", action="store_true", help="use leaveS (30 s) instead of demoLeaveS")
    r.add_argument("--settings", type=config.Path, default=config.DEFAULT_SETTINGS)
    r.add_argument("--env", type=config.Path, default=config.DEFAULT_ENV)
    a = p.parse_args()
    if a.cmd == "calibrate":
        _calibrate(a.seconds, a.mode)
        return 0
    if a.cmd == "scan":
        return _scan_check(a.seconds, a.mode)
    return _run(a)


if __name__ == "__main__":
    sys.exit(main())
