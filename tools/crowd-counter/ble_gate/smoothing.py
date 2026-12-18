"""Signal smoothing and hysteresis for one beacon. Pure: time is passed in, no radio, no clock.

- The signal strength (RSSI, dBm) is smoothed with an exponential average whose time
  constant is about 3 s (`ema_tau_s`): each sample moves the average by
  1 - exp(-dt / tau), so the smoothing does not depend on how often the phone advertises.
- **arrived**: the smoothed RSSI stays above `enter_dbm` (default -65) for `enter_hold_s`
  (2 s).
- **seen** (rotating ids only): a beacon that is not near stays above `exit_dbm` for
  `enter_hold_s`. Sent once, and again only after a `left`. A phone's id changes every few
  minutes, and a person at the counter with a weak signal (between the thresholds) never
  "arrives" again with the new id. `seen` tells QPeer the new id is there; QPeer knows
  whose it is. For someone already present, the old id going quiet is then not a leave;
  for anyone else it does nothing.
- **left** (only after arrived or seen): the smoothed RSSI is below `exit_dbm` (default
  -80), or the beacon is unseen, for `leave_s` (30 s; 20 s in demo mode). Between the two
  thresholds nothing changes (hysteresis), so a person standing at the door does not flap.
- A beacon unseen for `unseen_gap_s` counts as gone; after `reset_gap_s` without a sample
  the average starts over from the next sample.
"""

import math
from dataclasses import dataclass


@dataclass(frozen=True)
class GateConfig:
    enter_dbm: float = -65.0
    exit_dbm: float = -80.0
    enter_hold_s: float = 2.0
    leave_s: float = 30.0
    ema_tau_s: float = 3.0
    unseen_gap_s: float = 3.0
    reset_gap_s: float = 10.0
    seen_retry_s: float = 5.0  # a `seen` that did not get through is sent again after this


class BeaconTracker:
    """One beacon's smoothed signal and near/far state. `feed` per sample, `tick` often."""

    def __init__(self, cfg: GateConfig, rotating: bool = False):
        self.cfg = cfg
        self.rotating = rotating  # only rotating ids send `seen`
        self.smoothed: float | None = None
        self.last_seen: float | None = None
        self.near = False  # arrived and not left yet
        self.seen = False  # `seen` sent and not left yet
        self._above_since: float | None = None  # above enter_dbm since
        self._heard_since: float | None = None  # above exit_dbm since
        self._below_since: float | None = None  # below exit_dbm since
        self._seen_retry_at: float | None = None

    @property
    def owes_left(self) -> bool:
        """QPeer was told about this beacon, so it must also be told when it goes."""
        return self.near or self.seen

    def feed(self, rssi: float, t: float) -> str | None:
        """A sample at time t (seconds). Returns the event it completes, like `tick`."""
        c = self.cfg
        if self.smoothed is None or self.last_seen is None or t - self.last_seen >= c.reset_gap_s:
            self.smoothed = float(rssi)
            self._above_since = None
            self._heard_since = None
            self._below_since = None
        else:
            dt = max(0.0, t - self.last_seen)
            alpha = 1.0 - math.exp(-dt / c.ema_tau_s) if c.ema_tau_s > 0 else 1.0
            self.smoothed += alpha * (float(rssi) - self.smoothed)
        self.last_seen = t
        s = self.smoothed
        if s > c.enter_dbm:
            if self._above_since is None:
                self._above_since = t
        else:
            self._above_since = None
        if s > c.exit_dbm:
            if self._heard_since is None:
                self._heard_since = t
        else:
            self._heard_since = None
        if s < c.exit_dbm:
            if self._below_since is None:
                self._below_since = t
        else:
            self._below_since = None
        return self.tick(t)

    def tick(self, t: float) -> str | None:
        """Checks the timers at time t. Returns "arrived", "seen", "left" or None."""
        c = self.cfg
        if self.last_seen is None:
            return None
        unseen = t - self.last_seen >= c.unseen_gap_s
        if not self.near:
            if unseen:
                self._above_since = None
                self._heard_since = None
            elif self._above_since is not None and t - self._above_since >= c.enter_hold_s:
                self.near = True
                self._above_since = None
                self._below_since = None
                self._seen_retry_at = None  # `arrived` says more than `seen`
                return "arrived"
            elif self._seen_due(t):
                self.seen = True
                self._seen_retry_at = None
                return "seen"
        if not self.owes_left:
            return None
        start = self._below_since
        if unseen:
            start = self.last_seen if start is None else min(start, self.last_seen)
        if start is not None and t - start >= c.leave_s:
            self.near = False
            self.seen = False
            self._above_since = None
            self._heard_since = None
            self._below_since = None
            self._seen_retry_at = None
            return "left"
        return None

    def _seen_due(self, t: float) -> bool:
        if not self.rotating or self._heard_since is None:
            return False
        if self.seen and (self._seen_retry_at is None or t < self._seen_retry_at):
            return False
        return t - self._heard_since >= self.cfg.enter_hold_s

    def seen_failed(self, t: float):
        """The `seen` got no usable answer: send it again soon if the beacon is still heard.

        `seen` stays True: QPeer may have acted on it and only the answer was lost, so a
        `left` must still follow when the beacon goes.
        """
        if self.seen and not self.near:
            self._seen_retry_at = t + self.cfg.seen_retry_s

    def display(self, t: float) -> str:
        """near (arrived), far (heard, not arrived) or gone (unseen)."""
        if self.last_seen is None or t - self.last_seen >= self.cfg.unseen_gap_s:
            return "gone"
        return "near" if self.near else "far"


def run_sequence(cfg: GateConfig, samples, end_t=None, tick_s=0.5, rotating=False):
    """Feeds (t, rssi | None) samples in time order, ticking every tick_s.

    `None` as RSSI means nothing heard at that time (only the clock moves). Returns the
    events as (t, "arrived" | "seen" | "left"). Used by the tests and by --simulate.
    """
    tr = BeaconTracker(cfg, rotating)
    events = []
    t_next = samples[0][0] if samples else 0.0
    last = end_t if end_t is not None else (samples[-1][0] if samples else 0.0)
    i = 0
    t = t_next
    while t <= last + 1e-9:
        while i < len(samples) and samples[i][0] <= t + 1e-9:
            st, rssi = samples[i]
            if rssi is not None:
                ev = tr.feed(rssi, st)
                if ev:
                    events.append((round(st, 3), ev))
            i += 1
        ev = tr.tick(t)
        if ev:
            events.append((round(t, 3), ev))
        t += tick_s
    return events
