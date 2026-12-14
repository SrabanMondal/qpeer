"""--simulate: scripted signal strengths instead of the radio, in real time.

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
