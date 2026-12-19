"""The gate: one tracker per QPeer beacon, events posted to QPeer, the room's state polled.

Samples come from the bleak scanner (`scan.py`) or from the simulator (`simulate.py`),
always through `Gate.feed(beacon_id, rssi)`. Only QPeer beacon ids are kept; device
addresses never reach this module, the page or the log.

Posting runs on its own thread (a slow network never stalls scanning). Every event goes
to `POST /v1/ble/events` with the receiver token; the answer (what QPeer did, plus the
room's state) is kept for the page. One thread and one first-in-first-out outbox, so QPeer
gets `seen`, `arrived` and `left` in the order they happened. `GET /v1/ble/state`
refreshes the room every 3 s.
"""

import collections
import json
import queue
import threading
import time
import urllib.error
import urllib.request

from .beacon import display_id, is_rotating
from .config import BleSettings, read_env_file
from .display import Display
from .smoothing import BeaconTracker

POST_TIMEOUT_S = 5.0
STATE_EVERY_S = 3.0
TICK_S = 0.5
EVENT_LOG = 30
BEACON_FORGET_S = 120.0
# Cloudflare's browser check answers 403 to the default "Python-urllib" user agent.
USER_AGENT = "qpeer-ble-gate/1.0"


def _request(api_url, token, method, path, body=None):
    """Returns (HTTP status or None on a network error, parsed body or None)."""
    req = urllib.request.Request(
        f"{api_url}{path}",
        data=None if body is None else json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
        },
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=POST_TIMEOUT_S) as res:
            return res.status, json.loads(res.read() or b"null")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"null")
        except (ValueError, OSError):
            return e.code, None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        return None, None


class Gate:
    def __init__(self, settings: BleSettings, clock=time.monotonic, mode="live"):
        """mode "rehearsal": virtual phones play the stage demo (`simulate.run_stage`); the
        display state says so, and the page shows REHEARSAL."""
        self.s = settings
        self.clock = clock
        self.mode = mode
        self.lock = threading.Lock()
        self.trackers: dict[str, BeaconTracker] = {}
        self.events = collections.deque(maxlen=EVENT_LOG)  # newest last
        self.room = None  # the last BleGateState from QPeer
        self.room_at = None  # epoch ms
        self.display = Display(mode)
        self.scanner = {"state": "off", "mode": None, "error": None}
        self.stop = threading.Event()
        self._outbox: queue.Queue = queue.Queue()
        self.on_event = None  # optional callback(event dict) for the simulator's log

    # ---------- input ----------
    def feed(self, beacon_id: str, rssi: float):
        t = self.clock()
        with self.lock:
            tr = self.trackers.get(beacon_id)
            if tr is None:
                tr = self.trackers[beacon_id] = BeaconTracker(self.s.gate, is_rotating(beacon_id))
            ev = tr.feed(rssi, t)
        if ev:
            self._emit(beacon_id, ev, tr.smoothed)

    def tick(self):
        t = self.clock()
        fired = []
        with self.lock:
            for bid, tr in list(self.trackers.items()):
                ev = tr.tick(t)
                if ev:
                    fired.append((bid, ev, tr.smoothed))
                elif not tr.owes_left and tr.last_seen is not None and t - tr.last_seen > BEACON_FORGET_S:
                    del self.trackers[bid]
        for bid, ev, s in fired:
            self._emit(bid, ev, s)

    def _emit(self, beacon_id, kind, smoothed):
        e = {
            "at": int(time.time() * 1000),
            "beaconId": beacon_id,
            "type": kind,
            "rssi": None if smoothed is None else round(smoothed),
            "status": "sending",
            "outcome": None,
            "label": None,
            "served": [],
            "called": None,
        }
        with self.lock:
            self.events.append(e)
        self._outbox.put(e)

    # ---------- network ----------
    def _send_loop(self):
        while not self.stop.is_set():
            try:
                e = self._outbox.get(timeout=0.5)
            except queue.Empty:
                continue
            self._send(e)

    def _send(self, e):
        """Posts one event and notes QPeer's answer on it."""
        if not self.s.api_url or not self.s.token:
            e["status"] = "no token"
        else:
            body = {"beaconId": e["beaconId"], "type": e["type"], "at": e["at"]}
            if e["rssi"] is not None:
                body["rssi"] = max(-127, min(20, int(e["rssi"])))
            status, res = _request(self.s.api_url, self.s.token, "POST", "/v1/ble/events", body)
            e["status"] = status if status is not None else "offline"
            if status == 200 and isinstance(res, dict):
                e["outcome"] = res.get("outcome")
                e["label"] = res.get("label")
                e["served"] = res.get("served") or []
                e["called"] = res.get("called")
                self._set_room(res.get("state"))
            elif isinstance(res, dict):
                e["outcome"] = res.get("error")
            # Lost, over the limit or a server error. Not other 4xx: a QPeer that does
            # not know `seen` yet answers 400, and asking again would not help.
            if e["type"] == "seen" and (status is None or status == 429 or status >= 500):
                with self.lock:
                    tr = self.trackers.get(e["beaconId"])
                    if tr:
                        tr.seen_failed(self.clock())
        if self.on_event:
            self.on_event(e)

    def _env_mtime(self):
        p = self.s.env_path
        try:
            return p.stat().st_mtime_ns if p else None
        except OSError:
            return None

    def reload_token(self):
        """A new prepare / rehearse rewrote .env.ble: take its URL and token (a new session of
        the room, so the display starts over). A file for the other mode (live vs rehearsal)
        is refused: that needs its own run."""
        fresh = read_env_file(self.s.env_path)
        mode = "rehearsal" if fresh.get("STAGE_MODE") == "rehearsal" else "live"
        with self.lock:
            self.room = self.room_at = None
            self.display = Display(self.mode)
            if mode != self.mode:
                self.s.token = None
                self.scanner["error"] = f".env.ble is now for a {mode} run: restart the dashboard"
                return
            self.s.api_url = (fresh.get("QPEER_API_URL") or "").rstrip("/") or None
            self.s.token = fresh.get("BLE_TOKEN") or None

    def _poll_loop(self):
        seen = self._env_mtime()
        while not self.stop.is_set():
            m = self._env_mtime()
            if m is not None and m != seen:
                seen = m
                self.reload_token()
            if self.s.api_url and self.s.token:
                status, res = _request(self.s.api_url, self.s.token, "GET", "/v1/ble/state")
                if status == 200:
                    self._set_room(res)
            self.stop.wait(STATE_EVERY_S)

    def _tick_loop(self):
        while not self.stop.is_set():
            self.tick()
            self.stop.wait(TICK_S)

    def _set_room(self, state):
        if not isinstance(state, dict):
            return
        now_ms = int(time.time() * 1000)
        with self.lock:
            # The poll and an event answer can cross: never go back to an older room.
            old = (self.room or {}).get("updatedAt")
            new = state.get("updatedAt")
            if isinstance(old, int) and isinstance(new, int) and new < old and state.get("queueId") == self.room.get("queueId"):
                return
            self.room = state
            self.room_at = now_ms
            self.display.update(state, now_ms)

    def display_state(self):
        """The counter display (GET /api/display): see display.py."""
        with self.lock:
            return self.display.state(self.room_at, int(time.time() * 1000))

    def start(self):
        for target, name in (
            (self._send_loop, "ble-send"),
            (self._poll_loop, "ble-state"),
            (self._tick_loop, "ble-tick"),
        ):
            threading.Thread(target=target, name=name, daemon=True).start()

    # ---------- page state ----------
    def state(self):
        t = self.clock()
        g = self.s.gate
        with self.lock:
            # Rotating ids are shortened for the page (display_id); the full id
            # is only ever posted to QPeer.
            beacons = [
                {
                    "beaconId": display_id(bid),
                    "rssi": None if tr.smoothed is None else round(tr.smoothed, 1),
                    "state": tr.display(t),
                    "seenAgoS": None if tr.last_seen is None else round(t - tr.last_seen, 1),
                }
                for bid, tr in sorted(self.trackers.items())
            ]
            return {
                "beacons": beacons,
                "events": [{**e, "beaconId": display_id(e["beaconId"])} for e in reversed(self.events)],
                "room": self.room,
                "roomAt": self.room_at,
                "scanner": dict(self.scanner),
                "thresholds": {
                    "enterDbm": g.enter_dbm,
                    "exitDbm": g.exit_dbm,
                    "enterHoldS": g.enter_hold_s,
                    "leaveS": g.leave_s,
                    "demoMode": self.s.demo_mode,
                },
                "hasToken": bool(self.s.token and self.s.api_url),
                "serverTime": int(time.time() * 1000),
            }
