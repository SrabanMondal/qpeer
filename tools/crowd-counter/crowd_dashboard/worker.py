"""One background worker per tile: read the source, count people every 2 s, post to QPeer.

Each worker owns two threads:
- the reader decodes the source at real speed (a file loops; a camera URL reconnects
  with backoff) and, while someone watches, draws the latest boxes on each shown frame
  and encodes it as JPEG for the MJPEG stream (~12 fps, 854x480);
- the counter runs the detector on the newest frame every 2 s, drops boxes inside the
  mask, smooths the count with the median of the last 3 readings, and posts it to
  POST /v1/crowd when it changes (at most once per 1.9 s, so up to every detection;
  the server allows 1 per 1 s) plus a heartbeat every 60 s. QPeer answers with the
  level and wait the app shows (crowd chain); the tile shows that answer as it is.

Frames live only in memory: nothing here writes an image to disk.
"""

import collections
import json
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass

import cv2
import numpy as np

from detector import Detector, detect_tiled

from .config import TileConfig

DETECT_EVERY_S = 2.0
SMOOTH_N = 3
MIN_POST_GAP_S = 1.9
HEARTBEAT_S = 60.0
HISTORY_S = 180.0
STREAM_W, STREAM_H = 854, 480
STREAM_FPS = 12
JPEG_QUALITY = 72
POST_TIMEOUT_S = 4.0
RECONNECT_MAX_S = 15.0
BOX_COLOUR = (236, 236, 236)  # BGR: quiet, near-white boxes


class SharedDetector:
    """One YOLOX-tiny session for every tile; one detection at a time (no CPU fan-out)."""

    def __init__(self, model_path, threads=2):
        self.det = Detector(model_path, 416, threads=threads)
        self.lock = threading.Lock()

    def run(self, img, mode):
        with self.lock:
            if mode == "tiled":
                return detect_tiled(self.det, img, whole=True)
            return self.det.detect(img)


@dataclass
class Source:
    kind: str  # "file" or "camera"
    value: str  # file path or URL
    generation: int


def _post_count(api_url, token, count):
    """POST /v1/crowd. Returns (HTTP status or None on a network error, parsed body or None)."""
    req = urllib.request.Request(
        f"{api_url}/v1/crowd",
        data=json.dumps({"count": int(count)}).encode(),
        # Cloudflare's browser check answers 403 to the default "Python-urllib" user agent.
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": "qpeer-crowd-counter/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=POST_TIMEOUT_S) as res:
            return res.status, json.loads(res.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, None
    except (urllib.error.URLError, TimeoutError, OSError):
        return None, None


def _number(v):
    """A JSON number (not a bool), else None."""
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


class TileWorker:
    def __init__(self, index, cfg: TileConfig, detector: SharedDetector, api_url, token):
        self.index = index  # 1-based, as in /stream/<n>
        self.cfg = cfg
        self.detector = detector
        self.api_url = api_url
        self._token = token  # never logged or sent to the page
        self.mode = cfg.mode
        self.source = Source("file", str(cfg.file), 0)
        self.stop = threading.Event()
        self.lock = threading.Lock()

        self.frame = None  # newest decoded frame (source resolution)
        self.frame_seq = 0
        self.boxes = np.zeros((0, 5), dtype=np.float32)  # latest counted boxes, source coords
        self.jpeg = None
        self.jpeg_seq = 0
        self.viewers = 0
        self.source_state = "starting"

        self.raw = collections.deque(maxlen=SMOOTH_N)
        self.count = None  # smoothed
        self.history = collections.deque()  # (epoch ms, smoothed count)
        self.detect_ms = None
        self.sent_count = None
        # QPeer's answer to the last accepted post: the level and wait the app shows.
        self.sent_level = None
        self.sent_wait_min = None  # shownWaitMin: max(queue wait, crowd wait)
        self.sent_source = None  # "queue" or "crowd"
        self.sent_crowd_wait_min = None
        self.last_post = None  # {"at": epoch ms, "status": int | "offline" | "no token"}
        self._last_post_mono = -1e9
        self._mask_cache = {}  # (w, h) -> boolean pixel mask

    # ---------- control ----------
    def start(self):
        threading.Thread(target=self._read_loop, name=f"tile{self.index}-read", daemon=True).start()
        threading.Thread(target=self._count_loop, name=f"tile{self.index}-count", daemon=True).start()

    def set_source(self, kind, value):
        with self.lock:
            self.source = Source(kind, value, self.source.generation + 1)
            self.raw.clear()
            self.frame = None
            self.boxes = np.zeros((0, 5), dtype=np.float32)
            self.source_state = "connecting"

    def source_label(self):
        s = self.source
        return s.value.replace("\\", "/").rsplit("/", 1)[-1] if s.kind == "file" else s.value

    # ---------- reading ----------
    def _read_loop(self):
        backoff = 1.0
        while not self.stop.is_set():
            src = self.source
            cap = cv2.VideoCapture(src.value, cv2.CAP_FFMPEG) if src.kind == "camera" else cv2.VideoCapture(src.value)
            if not cap.isOpened():
                self.source_state = "can't open" if src.kind == "file" else f"reconnecting in {backoff:.0f} s"
                cap.release()
                self._wait(src, backoff)
                backoff = min(backoff * 2, RECONNECT_MAX_S)
                continue
            backoff = 1.0
            self.source_state = "live"
            if src.kind == "file":
                self._play_file(cap, src)
            else:
                self._play_stream(cap, src)
            cap.release()
            if src.kind == "camera" and self.source.generation == src.generation and not self.stop.is_set():
                self.source_state = f"stream dropped, reconnecting in {backoff:.0f} s"
                self._wait(src, backoff)
                backoff = min(backoff * 2, RECONNECT_MAX_S)

    def _wait(self, src, seconds):
        end = time.monotonic() + seconds
        while time.monotonic() < end and not self.stop.is_set() and self.source.generation == src.generation:
            time.sleep(0.1)

    def _play_file(self, cap, src):
        """Real speed, looping. Shown frames at STREAM_FPS; frames in between are only grabbed."""
        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        start, pos = time.monotonic(), 0  # pos = index of the next frame in the file
        tick = 1.0 / STREAM_FPS
        while not self.stop.is_set() and self.source.generation == src.generation:
            t0 = time.monotonic()
            target = int((t0 - start) * fps)
            ok = True
            while ok and pos < target:
                ok = cap.grab()
                pos += 1
            ok, frame = cap.read() if ok else (False, None)
            pos += 1
            if not ok:  # end of the clip: loop
                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                start, pos = time.monotonic(), 0
                continue
            self._on_frame(frame)
            time.sleep(max(0.0, tick - (time.monotonic() - t0)))

    def _play_stream(self, cap, src):
        """A camera URL: read as fast as it comes (keeps latency low), show at most STREAM_FPS."""
        last_shown = 0.0
        while not self.stop.is_set() and self.source.generation == src.generation:
            ok, frame = cap.read()
            if not ok:
                return
            now = time.monotonic()
            if now - last_shown >= 1.0 / STREAM_FPS:
                last_shown = now
                self._on_frame(frame)

    def _on_frame(self, frame):
        self.frame = frame
        self.frame_seq += 1
        if self.viewers <= 0:
            return
        h, w = frame.shape[:2]
        scale = min(STREAM_W / w, STREAM_H / h, 1.0)
        dw, dh = int(w * scale), int(h * scale)
        disp = cv2.resize(frame, (dw, dh), interpolation=cv2.INTER_AREA) if scale < 1.0 else frame.copy()
        mask = self._display_mask(dw, dh)
        if mask is not None:
            disp[mask] = (disp[mask] * 0.35).astype(np.uint8)
        for x1, y1, x2, y2, _ in self.boxes:
            cv2.rectangle(
                disp,
                (int(x1 * scale), int(y1 * scale)),
                (int(x2 * scale), int(y2 * scale)),
                BOX_COLOUR,
                2,
                cv2.LINE_AA,
            )
        ok, buf = cv2.imencode(".jpg", disp, [cv2.IMWRITE_JPEG_QUALITY, JPEG_QUALITY])
        if ok:
            self.jpeg = buf.tobytes()
            self.jpeg_seq += 1

    def _polygons(self, w, h):
        return [np.array([(x * w, y * h) for x, y in poly], dtype=np.int32) for poly in self.cfg.mask]

    def _display_mask(self, w, h):
        if not self.cfg.mask or self.source.kind != "file":
            return None
        key = (w, h)
        if key not in self._mask_cache:
            m = np.zeros((h, w), dtype=np.uint8)
            cv2.fillPoly(m, self._polygons(w, h), 1)
            self._mask_cache[key] = m.astype(bool)
        return self._mask_cache[key]

    # ---------- counting ----------
    def _outside_mask(self, dets, w, h):
        """Keep boxes whose centre is outside every mask polygon (masks apply to the clip only)."""
        if not self.cfg.mask or self.source.kind != "file" or len(dets) == 0:
            return dets
        polys = self._polygons(w, h)
        keep = []
        for d in dets:
            c = (float((d[0] + d[2]) / 2), float((d[1] + d[3]) / 2))
            keep.append(all(cv2.pointPolygonTest(p, c, False) < 0 for p in polys))
        return dets[np.array(keep, dtype=bool)]

    def _count_loop(self):
        while not self.stop.is_set():
            t0 = time.monotonic()
            frame, gen = self.frame, self.source.generation
            if frame is not None:
                d0 = time.perf_counter()
                dets = self.detector.run(frame, self.mode)
                self.detect_ms = (time.perf_counter() - d0) * 1000
                if gen == self.source.generation:  # the source did not change meanwhile
                    h, w = frame.shape[:2]
                    dets = self._outside_mask(dets, w, h)
                    self.boxes = dets
                    self.raw.append(len(dets))
                    self.count = sorted(self.raw)[len(self.raw) // 2]  # median of the last SMOOTH_N
                    now_ms = int(time.time() * 1000)
                    self.history.append((now_ms, self.count))
                    while self.history and self.history[0][0] < now_ms - HISTORY_S * 1000:
                        self.history.popleft()
                    self._maybe_post(self.count)
            self.stop.wait(max(0.0, DETECT_EVERY_S - (time.monotonic() - t0)))

    def _maybe_post(self, count):
        now = time.monotonic()
        changed = count != self.sent_count
        beat = now - self._last_post_mono >= HEARTBEAT_S
        if not (changed or beat) or now - self._last_post_mono < MIN_POST_GAP_S:
            return
        at = int(time.time() * 1000)
        if not self.api_url or not self._token:
            self.last_post = {"at": at, "status": "no token"}
            self._last_post_mono = now
            return
        status, body = _post_count(self.api_url, self._token, count)
        self._last_post_mono = time.monotonic()
        self.last_post = {"at": at, "status": status if status is not None else "offline"}
        if status == 200 and isinstance(body, dict):
            # QPeer decides the level from its shown wait; the tile only repeats it.
            self.sent_count = count
            self.sent_level = body.get("level")
            self.sent_wait_min = _number(body.get("shownWaitMin"))
            self.sent_source = body.get("waitSource")
            self.sent_crowd_wait_min = _number(body.get("crowdWaitMin"))

    # ---------- page state ----------
    def state(self):
        return {
            "id": self.index,
            "business": self.cfg.business,
            "mode": self.mode,
            "count": self.count,
            "raw": self.raw[-1] if self.raw else None,
            "sentCount": self.sent_count,
            "level": self.sent_level,
            "waitMin": self.sent_wait_min,
            "waitSource": self.sent_source,
            "crowdWaitMin": self.sent_crowd_wait_min,
            "history": list(self.history),
            "lastPost": self.last_post,
            "detectMs": round(self.detect_ms) if self.detect_ms is not None else None,
            "source": {"kind": self.source.kind, "label": self.source_label(), "state": self.source_state},
            "hasToken": bool(self._token),
        }
