"""--simulate: scripted signal strengths instead of the radio, in real time.

Two scripts: DEMO_SCRIPT below (stage 1, fixed times) and StageScript (the stage demo
rehearsal, which reacts to the room QPeer reports).

The default script plays the demo with two phones (demo mode: leave after 10 s unseen):

  0 s   QPDEMO01 (#1, called) is in the hall, far from the door (-88 dBm)
  4 s   #1 walks up to the counter (-55)            -> arrived (~10 s): at the counter
        ...the server's early call fires 20% of the per-person time later (~36 s with
        3 min a person) and sends "come to the door now" to #2
  20 s  QPDEMO02 (#2) waits outside the door (-85: heard, not near)
  56 s  #1 leaves; the phone is no longer heard     -> left (~66 s): served, #2 called
  68 s  #2 walks in (-58)                            -> arrived (~74 s): #2 at the counter
  90 s  end

Each phone sends about 3 samples a second with +/-3 dB of seeded noise.
"""

import random
import time

SAMPLE_S = 0.33

# (beacon id, from s, to s, mean dBm)
DEMO_SCRIPT = [
    ("QPDEMO01", 0.0, 4.0, -88.0),
    ("QPDEMO01", 4.0, 56.0, -55.0),
    ("QPDEMO02", 20.0, 68.0, -85.0),
    ("QPDEMO02", 68.0, 90.0, -58.0),
]
DEMO_END_S = 90.0


class StageScript:
    """The stage demo with virtual phones (`stage.ts rehearse`, `crowd_dashboard --rehearse`).

    #3 (QPDEMO03, "the owner") and #4 (QPDEMO04, "the friend") wait in the hall. Each walks in
    WALK_S after QPeer's early call reaches them, as a person with the notification would;
    when #4 is at the counter, #3 walks out. It reacts to the room QPeer reports, so the
    real `stage.ts step` and the server's 36 s early call drive it, as on stage.
    """

    OWNER, FRIEND = "QPDEMO03", "QPDEMO04"
    HALL_DBM, IN_DBM = -88.0, -56.0
    WALK_S = 5.0
    LEAVE_AFTER_S = 3.0

    def __init__(self, log=print):
        self.phase = "waiting"
        self.since = 0.0
        self.log = log

    def _go(self, phase, t, msg):
        self.phase, self.since = phase, t
        self.log(f"[rehearsal {t:6.1f} s] {msg}")

    def levels(self, room, t):
        """Mean dBm per virtual phone now (None: not heard), given the room QPeer reported."""
        room = room or {}
        cur, nxt = room.get("current") or {}, room.get("next") or {}

        def asked(label):
            return nxt.get("label") == label and bool(nxt.get("comeNowAt"))

        def here(label):
            return cur.get("label") == label and bool(cur.get("arrivedAt"))

        if cur.get("label") == "1" and self.phase != "waiting":
            # `stage.ts rehearse` ran again while the dashboard kept running.
            self._go("waiting", t, "a new rehearsal room: #3 and #4 back in the hall")
        if self.phase == "waiting" and asked("3"):
            self._go("owner walking", t, "#3 got 'come to the door now': walking in")
        elif self.phase == "owner walking" and here("3"):
            self._go("owner in", t, "#3 is at the counter")
        elif self.phase == "owner in" and asked("4"):
            self._go("friend walking", t, "#4 got 'come to the door now': walking in")
        elif self.phase == "friend walking" and here("4"):
            self._go("swapped", t, "#4 is at the counter: #3 walks out")
        walked = t - self.since >= self.WALK_S
        owner = friend = self.HALL_DBM
        if self.phase == "owner walking":
            owner = self.IN_DBM if walked else self.HALL_DBM
        elif self.phase == "owner in":
            owner = self.IN_DBM
        elif self.phase == "friend walking":
            owner, friend = self.IN_DBM, self.IN_DBM if walked else self.HALL_DBM
        elif self.phase == "swapped":
            owner = None if t - self.since >= self.LEAVE_AFTER_S else self.IN_DBM
            friend = self.IN_DBM
        return {self.OWNER: owner, self.FRIEND: friend}


def run_stage(gate, seed=7, log=print):
    """Feeds StageScript into gate.feed in real time until the gate stops. Blocks."""
    rng = random.Random(seed)
    gate.scanner.update(state="rehearsal", mode="virtual phones", error=None)
    script = StageScript(log=log)
    start = time.monotonic()
    log("[rehearsal] #3 and #4 wait in the hall. Run `node scripts/demo/stage.ts --env demo step` when ready.")
    while not gate.stop.is_set():
        with gate.lock:
            room = gate.room
        for bid, mean in script.levels(room, time.monotonic() - start).items():
            if mean is not None:
                gate.feed(bid, mean + rng.uniform(-3.0, 3.0))
        gate.stop.wait(SAMPLE_S)


def run(gate, script=DEMO_SCRIPT, end_s=DEMO_END_S, seed=7, log=print):
    """Feeds the script into gate.feed in real time (the gate's timers are real time). Blocks."""
    rng = random.Random(seed)
    gate.scanner.update(state="simulating", mode="simulated", error=None)
    start = time.monotonic()
    shown = set()
    while not gate.stop.is_set():
        t = time.monotonic() - start
        if t > end_s:
            break
        for bid, a, b, mean in script:
            if a <= t < b:
                if (bid, a) not in shown:
                    shown.add((bid, a))
                    log(f"[sim {t:5.1f} s] {bid} now around {mean:.0f} dBm")
                gate.feed(bid, mean + rng.uniform(-3.0, 3.0))
        gate.stop.wait(SAMPLE_S)
    gate.scanner.update(state="simulation done")
