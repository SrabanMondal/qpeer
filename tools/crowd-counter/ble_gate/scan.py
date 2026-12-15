"""The bleak scanner on its own thread and asyncio loop.

Passive scanning when the platform allows it (Windows does: no scan requests are sent),
otherwise active. Every advertisement goes through `beacon.beacon_id`; anything that is
not a QPeer beacon is dropped on the spot. The device address bleak passes in is never
read, stored or logged.
"""

import asyncio
import threading

from .beacon import beacon_id


def adv_beacon(adv) -> str | None:
    """The QPeer beacon id in a bleak AdvertisementData, or None."""
    return beacon_id(adv.service_data, adv.manufacturer_data, adv.local_name)


def usable_rssi(rssi) -> bool:
    """False for "no valid reading": Windows reports -127, the Bluetooth spec 127."""
    return rssi is not None and -127 < rssi <= 20


async def _scan(on_sample, stop: threading.Event, mode: str, status: dict):
    from bleak import BleakScanner

    def callback(_device, adv):  # _device (with its address) is ignored on purpose
        bid = adv_beacon(adv)
        if bid is not None and usable_rssi(adv.rssi):
            on_sample(bid, float(adv.rssi))

    modes = [mode] + (["active"] if mode == "passive" else [])
    last_error = None
    for m in modes:
        scanner = BleakScanner(detection_callback=callback, scanning_mode=m)
        try:
            await scanner.start()
        except Exception as e:  # noqa: BLE001 - report any platform error on the page
            last_error = f"{type(e).__name__}: {e}"
            continue
        status.update(state="scanning", mode=m, error=None)
        try:
            while not stop.is_set():
                await asyncio.sleep(0.25)
        finally:
            await scanner.stop()
            status.update(state="stopped")
        return
    status.update(state="error", mode=None, error=last_error)


def start_scanner(gate, mode: str) -> threading.Thread:
    """Runs the scanner until gate.stop is set; its status lands in gate.scanner."""

    def run():
        gate.scanner.update(state="starting", mode=mode, error=None)
        try:
            asyncio.run(_scan(gate.feed, gate.stop, mode, gate.scanner))
        except Exception as e:  # noqa: BLE001
            gate.scanner.update(state="error", error=f"{type(e).__name__}: {e}")

    th = threading.Thread(target=run, name="ble-scan", daemon=True)
    th.start()
    return th
