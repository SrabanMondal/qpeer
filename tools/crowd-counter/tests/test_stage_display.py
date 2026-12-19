"""Stage demo: the counter display state (display.py), its OLED lines, and the rehearsal's
virtual phones (simulate.StageScript). No network."""

import re
from pathlib import Path

from ble_gate import config
from ble_gate.display import Display, oled_lines
from ble_gate.gate import Gate
from ble_gate.simulate import StageScript

STATIC = Path(__file__).resolve().parent.parent / "static"
T0 = 1_797_000_000_000  # epoch ms
S = 1000


def ticket(label, name=None, called=None, arrived=None, here=None, come=None):
    return {
        "tokenId": f"t{label}",
        "label": label,
        "name": name,
        "state": "CALLED" if called else "WAITING",
        "calledAt": called,
        "arrivedAt": arrived,
        "hereAt": here,
        "comeNowAt": come,
    }


def room(cur, nxt, at, status="open"):
    return {
        "queueId": "q1",
        "roomName": "Eye OPD · Demo · Eye Clinic Room 1",
        "status": status,
        "autoNext": True,
        "perPersonMs": 180_000,
        "current": cur,
        "next": nxt,
        "earlyCall": None,
        "updatedAt": at,
    }


def texts(d):
    return [e["text"] for e in d.events]


def test_the_stage_chain_reads_as_plain_events():
    d = Display()
    asha = ticket("1", "Asha Verma", called=T0, arrived=T0 + 2 * S)
    ravi = ticket("2", "Ravi Kumar", come=T0 + 38 * S)
    # prepare: only sets the scene
    d.update(room(asha, ravi, T0 + 40 * S), T0 + 40 * S)
    assert texts(d) == []
    # step: staff Next, then QPDEMO02 arrives
    ravi_called = ticket("2", "Ravi Kumar", called=T0 + 60 * S)
    me = ticket("3")
    d.update(room(ravi_called, me, T0 + 60 * S), T0 + 60 * S)
    assert texts(d) == ["#2 called", "#1 served"]
    ravi_in = ticket("2", "Ravi Kumar", called=T0 + 60 * S, arrived=T0 + 61 * S)
    d.update(room(ravi_in, me, T0 + 61 * S), T0 + 61 * S)
    assert texts(d)[0] == "#2 checked in"
    # the early call reaches the owner
    me_asked = ticket("3", come=T0 + 97 * S)
    d.update(room(ravi_in, me_asked, T0 + 97 * S), T0 + 97 * S)
    assert texts(d)[0] == "#3 asked to come"
    st = d.state(T0 + 97 * S, T0 + 98 * S)
    assert st["now"] == {"label": "2", "sim": True, "status": "checked_in", "time": st["now"]["time"]}
    assert st["next"]["status"] == "come_now" and st["next"]["sim"] is False
    assert st["oled"] == ["NOW #2", "NEXT #3", "#3 COME TO DOOR NOW"]
    # the owner walks in: #2 served, #3 called and at the counter at once
    me_in = ticket("3", called=T0 + 110 * S, arrived=T0 + 110 * S)
    friend = ticket("4")
    d.update(room(me_in, friend, T0 + 110 * S), T0 + 110 * S)
    assert texts(d)[:2] == ["#3 checked in", "#2 served"]
    assert "#3 called" not in texts(d)
    # newest first, at most 5; pretend people are marked
    assert len(d.events) == 5
    sims = {e["text"]: e["sim"] for e in d.events}
    assert sims["#2 served"] is True and sims["#3 checked in"] is False
    st = d.state(T0 + 110 * S, T0 + 111 * S)
    assert st["oled"][:2] == ["NOW #3", "NEXT #4"]
    assert st["oled"][2].startswith("#3 IN SINCE ")


def test_called_not_here_and_offline():
    d = Display()
    d.update(room(ticket("4", called=T0), None, T0), T0)
    st = d.state(T0, T0 + S)
    assert st["now"]["status"] == "called"
    assert st["next"] is None
    assert st["oled"] == ["NOW #4", "NEXT -", "#4 PLEASE COME IN"]
    # QPeer not heard from for a while: the screen says so.
    late = d.state(T0, T0 + 60 * S)
    assert late["online"] is False and late["oled"][2] == "NO CONNECTION"
    assert Display().state(None, T0)["oled"] == ["NOW -", "NEXT -", "NO CONNECTION"]


def test_oled_lines_fit_and_use_only_font_characters():
    js = (STATIC / "oled.js").read_text(encoding="utf-8")
    body = js.split("const OLED_FONT = {", 1)[1].split("};", 1)[0]
    font = set(re.findall(r'^\s*"?(.)"?:', body, re.M))
    assert {"#", ":", " ", "0", "9", "A", "Z"} <= font
    now = {"label": "123", "sim": False, "status": "checked_in", "time": "10:42"}
    for nxt_status in ("come_now", "at_door", "waiting"):
        nxt = {"label": "124", "sim": False, "status": nxt_status, "time": "10:43"}
        for lines in (oled_lines(now, nxt, False, True), oled_lines({**now, "status": "called"}, nxt, False, True)):
            assert [len(x) <= n for x, n in zip(lines, (10, 10, 21))] == [True, True, True]
            assert set("".join(lines)) <= font, lines
    assert oled_lines(None, None, True, True)[0] == "CLOSED"


def test_gate_keeps_the_newer_room_and_feeds_the_display(tmp_path):
    s = config.load(tmp_path / "none.json", tmp_path / "none.env", demo=True)
    gate = Gate(s, mode="rehearsal")
    gate._set_room(room(ticket("2", called=T0, arrived=T0), ticket("3"), T0 + 10 * S))
    # An older answer arriving late (the poll crossed an event) is dropped.
    gate._set_room(room(ticket("1", called=T0), ticket("2"), T0 + 5 * S))
    st = gate.display_state()
    assert st["now"]["label"] == "2"
    assert st["mode"] == "rehearsal"
    assert st["v"] == 1 and st["online"] is True
    assert st["events"] == []


def test_stage_mode_comes_from_the_token_file(tmp_path):
    env = tmp_path / ".env.ble"
    env.write_text("QPEER_API_URL=http://x\nBLE_TOKEN=qpb_x\nSTAGE_MODE=rehearsal\n", encoding="utf-8")
    assert config.load(tmp_path / "none.json", env).stage_mode == "rehearsal"
    env.write_text("QPEER_API_URL=http://x\nBLE_TOKEN=qpb_x\nSTAGE_MODE=live\n", encoding="utf-8")
    assert config.load(tmp_path / "none.json", env).stage_mode == "live"
    assert config.load(tmp_path / "none.json", tmp_path / "missing.env").stage_mode == "live"


def test_a_new_prepare_reaches_a_running_gate_but_never_crosses_modes(tmp_path):
    env = tmp_path / ".env.ble"
    env.write_text("QPEER_API_URL=http://a\nBLE_TOKEN=qpb_old\nSTAGE_MODE=live\n", encoding="utf-8")
    gate = Gate(config.load(tmp_path / "none.json", env))
    gate._set_room(room(ticket("3", called=T0, arrived=T0), None, T0))
    env.write_text("QPEER_API_URL=http://a\nBLE_TOKEN=qpb_new\nSTAGE_MODE=live\n", encoding="utf-8")
    gate.reload_token()
    assert gate.s.token == "qpb_new" and gate.room is None
    assert gate.display_state()["now"] is None
    # A rehearsal file never feeds a live gate (and the other way round).
    env.write_text("QPEER_API_URL=http://a\nBLE_TOKEN=qpb_r\nSTAGE_MODE=rehearsal\n", encoding="utf-8")
    gate.reload_token()
    assert gate.s.token is None and "restart" in gate.scanner["error"]


def test_rehearsal_phones_follow_the_room():
    sc = StageScript(log=lambda _m: None)
    hall = StageScript.HALL_DBM
    inside = StageScript.IN_DBM
    me, friend = StageScript.OWNER, StageScript.FRIEND
    r_wait = room(ticket("2", called=T0, arrived=T0), ticket("3"), T0)
    assert sc.levels(r_wait, 0) == {me: hall, friend: hall}
    # Nothing moves before the step and the early call: no come-now yet.
    assert sc.levels(r_wait, 30) == {me: hall, friend: hall}
    r_asked = room(ticket("2", called=T0, arrived=T0), ticket("3", come=T0), T0)
    assert sc.levels(r_asked, 40)[me] == hall  # walking
    assert sc.levels(r_asked, 46)[me] == inside  # at the door
    r_me_in = room(ticket("3", called=T0, arrived=T0), ticket("4"), T0)
    assert sc.levels(r_me_in, 47) == {me: inside, friend: hall}
    r_friend_asked = room(ticket("3", called=T0, arrived=T0), ticket("4", come=T0), T0)
    assert sc.levels(r_friend_asked, 83) == {me: inside, friend: hall}
    assert sc.levels(r_friend_asked, 89) == {me: inside, friend: inside}
    r_swapped = room(ticket("4", called=T0, arrived=T0), None, T0)
    assert sc.levels(r_swapped, 90) == {me: inside, friend: inside}
    assert sc.levels(r_swapped, 94) == {me: None, friend: inside}
    assert sc.phase == "swapped"
    # rehearse again with the dashboard still running: back to the start
    r_new = room(ticket("1", "Asha Verma", called=T0, arrived=T0), ticket("2", "Ravi Kumar"), T0)
    assert sc.levels(r_new, 200) == {me: hall, friend: hall}
    assert sc.phase == "waiting"
