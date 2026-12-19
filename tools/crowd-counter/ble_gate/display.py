"""The counter display state: one small object behind the projector page, its OLED preview
and, later, an ESP32 with an SSD1306 screen (`GET /api/display`). The fields are the
contract in BLE_DEMO.md, "Display state".

Built from the room QPeer sends (`BleGateState`: the ticket at the counter, the next one,
the early call). The event strip ("#3 checked in", "#4 asked to come", "#3 served") comes
from comparing each new room with the one before, so it also shows what a staff Next or
the server's early call did, not only what this gate sent.

Times are the laptop's local time (IST at the demo), as "HH:MM". A ticket a person on
staff added by name (in the demo, the pretend people) is marked `sim`; app tickets have no
name. Nothing here holds a device address or a full rotating id.
"""

import collections
import time

EVENTS_KEPT = 5
# QPeer's room counts as live while the last answer is younger than this.
ONLINE_S = 15.0
VERSION = 1


def hhmm(ms):
    return None if ms is None else time.strftime("%H:%M", time.localtime(ms / 1000))


def _sim(t):
    return bool(t and t.get("name"))


def _now_view(cur):
    if not cur:
        return None
    here = cur.get("arrivedAt")
    return {
        "label": cur["label"],
        "sim": _sim(cur),
        "status": "checked_in" if here else "called",
        "time": hhmm(here if here else cur.get("calledAt")),
    }


def _next_view(nxt):
    if not nxt:
        return None
    if nxt.get("comeNowAt"):
        status, at = "come_now", nxt["comeNowAt"]
    elif nxt.get("hereAt"):
        status, at = "at_door", nxt["hereAt"]
    else:
        status, at = "waiting", None
    return {"label": nxt["label"], "sim": _sim(nxt), "status": status, "time": hhmm(at)}


def oled_lines(now, nxt, closed, online):
    """Three lines for a 128x64 screen: 2 at text size 2 (at most 10 characters), 1 at size 1
    (at most 21). Upper case, only characters the OLED font has."""
    l1 = "CLOSED" if closed else f"NOW #{now['label']}" if now else "NOW -"
    l2 = f"NEXT #{nxt['label']}" if nxt else "NEXT -"
    if not online:
        l3 = "NO CONNECTION"
    elif nxt and nxt["status"] == "come_now":
        l3 = f"#{nxt['label']} COME TO DOOR NOW"
    elif now and now["status"] == "called":
        l3 = f"#{now['label']} PLEASE COME IN"
    elif now and now["status"] == "checked_in":
        l3 = f"#{now['label']} IN SINCE {now['time']}"
    elif nxt and nxt["status"] == "at_door":
        l3 = f"#{nxt['label']} AT THE DOOR"
    else:
        l3 = ""
    return [l1[:10], l2[:10], l3[:21]]


class Display:
    """Keeps the last room and the plain-words event strip. Not thread safe: the gate calls
    it under its own lock."""

    def __init__(self, mode="live"):
        self.mode = mode
        self.room = None
        self.events = collections.deque(maxlen=EVENTS_KEPT)  # newest first

    def _add(self, at_ms, t, text):
        self.events.appendleft({"time": hhmm(at_ms), "text": f"#{t['label']} {text}", "sim": _sim(t)})

    def update(self, room, now_ms):
        """A new room from QPeer. The first one only sets the scene (no events)."""
        prev, self.room = self.room, room
        if prev is None or prev.get("queueId") != room.get("queueId"):
            return
        pc, c = prev.get("current"), room.get("current")
        pn, n = prev.get("next"), room.get("next")

        def same(a, b):
            return bool(a and b and a["tokenId"] == b["tokenId"])

        if pc and not same(pc, c):
            self._add(now_ms, pc, "served")
        if c and not same(pc, c) and not c.get("arrivedAt"):
            self._add(c.get("calledAt") or now_ms, c, "called")
        if c and c.get("arrivedAt") and not (same(pc, c) and pc.get("arrivedAt")):
            self._add(c["arrivedAt"], c, "checked in")
        if n and n.get("comeNowAt") and not (same(pn, n) and pn.get("comeNowAt")):
            self._add(n["comeNowAt"], n, "asked to come")
        if n and n.get("hereAt") and not (same(pn, n) and pn.get("hereAt")):
            self._add(n["hereAt"], n, "at the door")

    def state(self, room_at_ms, now_ms):
        room = self.room or {}
        online = room_at_ms is not None and now_ms - room_at_ms < ONLINE_S * 1000
        now = _now_view(room.get("current"))
        nxt = _next_view(room.get("next"))
        closed = room.get("status") == "closed"
        return {
            "v": VERSION,
            "mode": self.mode,
            "room": room.get("roomName"),
            "online": online,
            "now": now,
            "next": nxt,
            "events": list(self.events),
            "oled": oled_lines(now, nxt, closed, online),
            "at": now_ms,
        }
