"""Bluetooth gate smoothing, hysteresis and beacon parsing (no radio).

The RSSI sequences below are recorded shapes of a phone near a laptop: one sample about
every 0.3 s (some gaps, as real advertising has), in dBm.
"""

import re
from pathlib import Path

import pytest

from ble_gate import config
from ble_gate import gate as gate_module
from ble_gate.beacon import QPEER_SERVICE_UUID, beacon_id, display_id
from ble_gate.gate import Gate
from ble_gate.scan import usable_rssi
from ble_gate.smoothing import BeaconTracker, GateConfig, run_sequence

CFG = GateConfig(leave_s=10.0)  # demo mode
REPO = Path(__file__).resolve().parents[3]


def seq(start, end, pattern, step=0.3):
    """Samples from start to end (s), cycling through the RSSI pattern."""
    out, t, i = [], start, 0
    while t < end - 1e-9:
        out.append((round(t, 3), pattern[i % len(pattern)]))
        t += step
        i += 1
    return out


FAR = [-88, -91, -86, -90, -93, -87]
NEAR = [-56, -61, -54, -58, -63, -55, -59]
DOOR = [-70, -74, -68, -77, -72, -71]  # in between: hysteresis band
SPIKE = [-90, -89, -52, -91, -90, -88]  # one reflection spike while far


def kinds(events):
    return [k for _, k in events]


def test_walk_up_stay_walk_away_gives_arrived_then_left():
    samples = seq(0, 5, FAR) + seq(5, 25, NEAR)  # then nothing heard: walked away
    events = run_sequence(CFG, samples, end_t=45)
    assert kinds(events) == ["arrived", "left"]
    arrived_t, left_t = events[0][0], events[1][0]
    # From -89 the 3 s average needs ~4.5 s to pass -65, then 2 s more.
    assert 10.0 <= arrived_t <= 12.5
    # Unseen from ~24.9 s for 10 s.
    assert 34.5 <= left_t <= 36.0


def test_a_single_spike_never_arrives():
    events = run_sequence(CFG, seq(0, 30, SPIKE), end_t=30)
    assert events == []


def test_standing_at_the_door_between_thresholds_does_not_flap():
    samples = seq(0, 10, NEAR) + seq(10, 60, DOOR)
    events = run_sequence(CFG, samples, end_t=60)
    assert kinds(events) == ["arrived"]  # -70 is above exit (-80): still near


def test_signal_below_exit_for_leave_s_leaves_even_while_heard():
    samples = seq(0, 10, NEAR) + seq(10, 40, FAR)
    events = run_sequence(CFG, samples, end_t=40)
    assert kinds(events) == ["arrived", "left"]
    # Smoothed falls below -80 a few seconds after 10 s; left 10 s after that.
    assert 20.0 <= events[1][0] <= 26.0


def test_short_dropouts_do_not_leave():
    # 4 s gaps (unseen) shorter than leave_s between bursts near the counter.
    samples = []
    for k in range(6):
        samples += seq(k * 7, k * 7 + 3, NEAR)
    events = run_sequence(CFG, samples, end_t=44)
    assert kinds(events) == ["arrived"]


def test_arrive_needs_two_seconds_above_enter():
    # 1.5 s above -65, then back to far: no arrival.
    samples = seq(0, 4, FAR) + seq(4, 5.5, [-50]) + seq(5.5, 15, FAR)
    assert run_sequence(GateConfig(leave_s=10, ema_tau_s=0.01), samples, end_t=15) == []
    samples = seq(0, 4, FAR) + seq(4, 7, [-50]) + seq(7, 30, FAR)
    events = run_sequence(GateConfig(leave_s=10, ema_tau_s=0.01), samples, end_t=30)
    assert kinds(events) == ["arrived", "left"]


def test_production_leave_is_30_s():
    samples = seq(0, 10, NEAR)
    events = run_sequence(GateConfig(), samples, end_t=50)
    assert kinds(events) == ["arrived", "left"]
    assert 39.5 <= events[1][0] <= 41.0


def test_come_back_after_leaving_arrives_again():
    samples = seq(0, 8, NEAR) + seq(30, 40, NEAR)
    events = run_sequence(CFG, samples, end_t=55)
    assert kinds(events) == ["arrived", "left", "arrived", "left"]


def test_ema_does_not_depend_on_the_sample_rate():
    a, b = BeaconTracker(CFG), BeaconTracker(CFG)
    a.feed(-90, 0.0)
    b.feed(-90, 0.0)
    for i in range(1, 31):  # 10 samples a second
        a.feed(-60, i * 0.1)
    for i in range(1, 4):  # 1 sample a second
        b.feed(-60, float(i))
    assert a.smoothed == pytest.approx(b.smoothed, abs=1.0)


def test_display_states():
    tr = BeaconTracker(CFG)
    assert tr.display(0) == "gone"
    tr.feed(-90, 0)
    assert tr.display(0.5) == "far"
    for i in range(1, 31):
        tr.feed(-55, i * 0.3)
    assert tr.display(9.0) == "near"
    assert tr.display(13.0) == "gone"


# ---------- beacon format ----------


def test_beacon_from_service_data():
    assert beacon_id({QPEER_SERVICE_UUID: b"QPDEMO01"}) == "QPDEMO01"
    assert beacon_id({QPEER_SERVICE_UUID.upper(): b"qpdemo02"}) == "QPDEMO02"
    assert beacon_id({QPEER_SERVICE_UUID: b"QPDEMO01\x00\x01"}) == "QPDEMO01"


def test_other_devices_are_ignored():
    assert beacon_id({}) is None
    assert beacon_id({"0000feaa-0000-1000-8000-00805f9b34fb": b"QPDEMO01"}) is None
    assert beacon_id({QPEER_SERVICE_UUID: b"QPDEM"}) is None
    assert beacon_id({QPEER_SERVICE_UUID: b"\xff\xfe\x00QPDEMO"}) is None
    # Not ASCII and no QP tag: not ours.
    assert beacon_id({QPEER_SERVICE_UUID: b"AB\x00\x01\x02\x03\x04\x05"}) is None
    assert beacon_id(None, {0x004C: b"QPDEMO01"}, "Galaxy Buds") is None
    # Fallbacks need the QP prefix.
    assert beacon_id(None, {0xFFFF: b"ABCDEFGH"}) is None
    assert beacon_id(None, None, "TV-LIVING") is None


def test_invalid_signal_readings_are_dropped():
    assert [r for r in (None, -127, 127, -126, -37, 4) if usable_rssi(r)] == [-126, -37, 4]


def test_rotating_id_with_qp_tag_is_sent_as_hex_and_shown_short():
    # Stage 2: "QP" + 6 HMAC bytes (the shared known vector, packages/shared/src/ble.test.ts).
    raw = bytes.fromhex("5150bb9a1704acca")
    bid = beacon_id({QPEER_SERVICE_UUID: raw})
    assert bid == "5150bb9a1704acca"
    assert display_id(bid) == "5150…acca"
    # Tagged bytes that happen to be printable but not A-Z/0-9 are hex too, never upper-cased.
    assert beacon_id({QPEER_SERVICE_UUID: b"QP demo1"}) == b"QP demo1".hex()
    assert beacon_id({QPEER_SERVICE_UUID: b"QPab12cd"}) == b"QPab12cd".hex()
    # A QPDEMO ASCII id stays ASCII and is shown in full.
    assert display_id("QPDEMO01") == "QPDEMO01"


def test_page_state_shows_rotating_ids_short(tmp_path):
    t = [0.0]
    s = config.load(tmp_path / "none.json", tmp_path / "none.env", demo=True)
    gate = Gate(s, clock=lambda: t[0])
    for i in range(30):
        t[0] = i * 0.3
        gate.feed("5150bb9a1704acca", -55)
    st = gate.state()
    assert st["beacons"][0]["beaconId"] == "5150…acca"
    assert st["events"][0]["beaconId"] == "5150…acca"
    assert "5150bb9a1704acca" not in repr(st)
    # The full id is what goes to QPeer.
    assert gate.events[0]["beaconId"] == "5150bb9a1704acca"


def test_fallback_formats():
    assert beacon_id(None, {0xFFFF: b"QPDEMO01"}) == "QPDEMO01"
    assert beacon_id(None, None, "QPDEMO02") == "QPDEMO02"


def test_service_uuid_matches_shared_constant():
    ts = (REPO / "packages" / "shared" / "src" / "ble.ts").read_text(encoding="utf-8")
    m = re.search(r'QPEER_BLE_SERVICE_UUID\s*=\s*"([0-9a-f-]{36})"', ts)
    assert m and m.group(1) == QPEER_SERVICE_UUID


# ---------- the gate (no network: no token) ----------


def test_gate_emits_events_and_keeps_only_beacon_ids(tmp_path):
    t = [0.0]
    s = config.load(tmp_path / "none.json", tmp_path / "none.env", demo=True)
    assert s.token is None and s.gate.leave_s == 20
    gate = Gate(s, clock=lambda: t[0])
    for i in range(30):
        t[0] = i * 0.3
        gate.feed("QPDEMO01", -55)
    t[0] = 30.0
    gate.tick()
    st = gate.state()
    assert [e["type"] for e in reversed(st["events"])] == ["arrived", "left"]
    assert st["beacons"][0]["beaconId"] == "QPDEMO01"
    assert st["hasToken"] is False
    # Nothing that looks like a Bluetooth address anywhere in the page state.
    assert not re.search(r"([0-9A-F]{2}:){5}[0-9A-F]{2}", repr(st), re.I)


# ---------- id switch: `seen` ----------

OLD, NEW = "5150aaaaaaaaaaaa", "5150bbbbbbbbbbbb"
WEAK = [-70, -72, -69, -71]


class FakeQPeer:
    """The server's rules for one called ticket: OLD is window 1 of it, NEW window 2."""

    WINDOW = {OLD: 1, NEW: 2}

    def __init__(self):
        self.posts = []
        self.newest = 0
        self.state = "called"  # -> "arrived" -> "served"
        self.fail = []  # answers for the next `seen`: (status, did the server act on it)

    def request(self, _url, _token, _method, _path, body=None):
        kind, w = body["type"], self.WINDOW[body["beaconId"]]
        self.posts.append((kind, body["beaconId"]))
        status, acts = self.fail.pop(0) if kind == "seen" and self.fail else (200, True)
        outcome = self.act(kind, w) if acts else None
        return status, ({"outcome": outcome} if status == 200 else None)

    def act(self, kind, w):
        if kind == "arrived":
            self.newest = max(self.newest, w)
            self.state = "arrived"
            return "arrived"
        if self.state != "arrived" or w < self.newest:
            return "ignored"
        if kind == "seen":
            self.newest = w
            return "present"
        self.state = "served"
        return "served"


@pytest.fixture
def play(tmp_path, monkeypatch):
    """play(phones, end): runs the gate over {id: samples}; its outbox goes to a FakeQPeer."""
    qp = FakeQPeer()
    monkeypatch.setattr(gate_module, "_request", qp.request)
    t = [0.0]
    s = config.load(tmp_path / "none.json", tmp_path / "none.env", demo=True)
    s.api_url, s.token = "http://test", "qpb_test"
    gate = Gate(s, clock=lambda: t[0])

    def run(phones, end, online=lambda _t: True):
        heard = sorted((at, bid, rssi) for bid, samples in phones.items() for at, rssi in samples)
        while t[0] < end:
            t[0] = round(t[0] + 0.1, 3)
            while heard and heard[0][0] <= t[0]:
                _, bid, rssi = heard.pop(0)
                gate.feed(bid, rssi)
            gate.tick()
            while online(t[0]) and not gate._outbox.empty():
                gate._send(gate._outbox.get())
        return qp

    run.qp, run.gate = qp, gate
    return run


def test_weak_phone_stays_through_an_id_switch_and_is_served_when_it_leaves(play):
    phones = {OLD: seq(0, 10, NEAR) + seq(10, 40, WEAK), NEW: seq(40, 80, WEAK)}
    qp = play(phones, 79)
    assert qp.posts == [("arrived", OLD), ("seen", NEW), ("left", OLD)]
    assert qp.state == "arrived"
    play({}, 105)  # nothing heard any more (20 s in demo mode)
    assert qp.posts[3:] == [("left", NEW)]
    assert qp.state == "served"


def test_passer_by_with_a_weak_signal_never_arrives(play):
    qp = play({NEW: seq(0, 20, WEAK)}, 60)
    assert qp.posts == [("seen", NEW), ("left", NEW)]
    assert qp.state == "called"


def test_walking_away_across_the_switch_is_still_served(play):
    # The new id is heard for 3 s at the edge, then fades below -80 and is gone.
    phones = {OLD: seq(0, 20, NEAR), NEW: seq(20, 23, WEAK) + seq(23, 30, [-95])}
    qp = play(phones, 60)
    assert qp.posts == [("arrived", OLD), ("seen", NEW), ("left", OLD), ("left", NEW)]
    assert qp.state == "served"


def test_new_id_too_weak_to_be_seen_is_served_by_the_old_one(play):
    qp = play({OLD: seq(0, 20, NEAR), NEW: seq(20, 30, [-92])}, 60)
    assert qp.posts == [("arrived", OLD), ("left", OLD)]
    assert qp.state == "served"


def test_gone_before_the_answer_to_seen_is_still_served(play):
    # The network hangs from the switch until long after the phone has gone.
    phones = {OLD: seq(0, 20, NEAR), NEW: seq(20, 24, WEAK)}
    qp = play(phones, 200, online=lambda t: t < 20 or t > 190)
    assert qp.posts == [("arrived", OLD), ("seen", NEW), ("left", OLD), ("left", NEW)]
    assert qp.state == "served"


@pytest.mark.parametrize("status", [None, 429, 503])
@pytest.mark.parametrize("acted", [True, False])
def test_failed_seen_is_sent_again_while_heard(play, status, acted):
    play.qp.fail = [(status, acted)]
    qp = play({OLD: seq(0, 20, NEAR), NEW: seq(20, 60, WEAK)}, 59)
    assert qp.posts == [("arrived", OLD), ("seen", NEW), ("seen", NEW), ("left", OLD)]
    assert qp.state == "arrived"


def test_lost_answer_to_seen_and_gone_is_still_served(play):
    # QPeer noted the new id but the answer was lost, and the phone left before a retry.
    play.qp.fail = [(None, True)]
    qp = play({OLD: seq(0, 20, NEAR), NEW: seq(20, 24, WEAK)}, 60)
    assert qp.posts[-2:] == [("left", OLD), ("left", NEW)]
    assert qp.state == "served"


def test_older_qpeer_that_refuses_seen_is_not_asked_again(play):
    play.qp.fail = [(400, False)]
    qp = play({NEW: seq(0, 30, WEAK)}, 29)
    assert qp.posts == [("seen", NEW)]


def test_seen_then_arrived_gives_one_left(play):
    qp = play({NEW: seq(0, 10, WEAK) + seq(10, 30, NEAR)}, 60)
    assert qp.posts == [("seen", NEW), ("arrived", NEW), ("left", NEW)]
    assert play.gate.trackers[NEW].owes_left is False


def test_seen_only_for_weak_rotating_ids():
    assert run_sequence(CFG, seq(0, 20, WEAK), end_t=40) == []  # static demo id
    strong = run_sequence(CFG, seq(0, 20, NEAR), end_t=40, rotating=True)
    assert kinds(strong) == ["arrived", "left"]
    far = run_sequence(CFG, seq(0, 20, FAR), end_t=40, rotating=True)
    assert far == []
    # Again only after it was gone.
    twice = seq(0, 20, WEAK) + seq(40, 50, WEAK)
    assert kinds(run_sequence(CFG, twice, end_t=49, rotating=True)) == ["seen", "left", "seen"]


def test_settings_file_and_hysteresis_check(tmp_path):
    p = tmp_path / "ble.json"
    p.write_text('{"enterDbm": -60, "exitDbm": -75, "leaveS": 25, "demoLeaveS": 8, "demoMode": false}')
    s = config.load(p, tmp_path / "none.env")
    assert (s.gate.enter_dbm, s.gate.exit_dbm, s.gate.leave_s) == (-60, -75, 25)
    assert config.load(p, tmp_path / "none.env", demo=True).gate.leave_s == 8
    p.write_text('{"enterDbm": -80, "exitDbm": -70}')
    with pytest.raises(ValueError):
        config.load(p, tmp_path / "none.env")
