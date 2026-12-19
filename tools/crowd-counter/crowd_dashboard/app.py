"""FastAPI app: the page, one MJPEG stream per tile, live state over SSE, source switching."""

import asyncio
import json
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .config import Config
from .worker import SharedDetector, TileWorker

STATIC = Path(__file__).resolve().parent.parent / "static"
EVENTS_EVERY_S = 1.0


class CpuMeter:
    """This process's CPU use (all threads) as % of the whole machine, since the last read."""

    def __init__(self):
        self.cores = os.cpu_count() or 1
        self.last = (time.monotonic(), time.process_time())
        self.value = None

    def read(self):
        wall, cpu = time.monotonic(), time.process_time()
        dw, dc = wall - self.last[0], cpu - self.last[1]
        if dw >= 2.0:
            self.value = round(100 * dc / dw / self.cores, 1)
            self.last = (wall, cpu)
        return self.value


class SourceBody(BaseModel):
    kind: str  # "file" or "camera"
    url: str | None = None


def create_app(cfg: Config | None, detector_threads=2, gate=None, gate_start=None) -> FastAPI:
    """cfg None: no crowd tiles (gate only). gate: the Bluetooth gate for /counter, or None."""
    workers: list[TileWorker] = []
    cpu = CpuMeter()

    @asynccontextmanager
    async def lifespan(_app):
        if cfg is not None:
            detector = SharedDetector(cfg.model, threads=detector_threads)
            for i, t in enumerate(cfg.tiles, start=1):
                w = TileWorker(i, t, detector, cfg.api_url, cfg.tokens.get(t.token_env))
                workers.append(w)
                w.start()
        if gate is not None:
            gate.start()
            if gate_start:
                gate_start()
        yield
        for w in workers:
            w.stop.set()
        if gate is not None:
            gate.stop.set()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.mount("/static", StaticFiles(directory=STATIC), name="static")

    def tile(n: int) -> TileWorker:
        if not 1 <= n <= len(workers):
            raise HTTPException(404, "no such tile")
        return workers[n - 1]

    @app.get("/")
    def index():
        if cfg is None and gate is not None:
            return RedirectResponse("/counter")
        return FileResponse(STATIC / "index.html", headers={"Cache-Control": "no-store"})

    # Bluetooth gate (stage 1 demo): its own page, so the 2x2 crowd grid stays as it is
    # and the counter view can go on a second screen at the room's door.
    @app.get("/counter")
    def counter():
        if gate is None:
            raise HTTPException(404, "The Bluetooth gate is off: start with --ble (or create .env.ble)")
        return FileResponse(STATIC / "counter.html", headers={"Cache-Control": "no-store"})

    @app.get("/counter/events")
    async def counter_events(request: Request):
        if gate is None:
            raise HTTPException(404, "The Bluetooth gate is off")

        async def gen():
            while not await request.is_disconnected():
                yield f"data: {json.dumps({**gate.state(), 'display': gate.display_state()})}\n\n"
                await asyncio.sleep(0.5)

        return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})

    # The counter display state (BLE_DEMO.md "Display state"): the page and its OLED
    # preview draw from it, and an ESP32 with an SSD1306 will poll it.
    @app.get("/api/display")
    def display():
        if gate is None:
            raise HTTPException(404, "The Bluetooth gate is off")
        return JSONResponse(gate.display_state(), headers={"Cache-Control": "no-store"})

    @app.get("/stream/{n}")
    async def stream(n: int, request: Request):
        w = tile(n)

        async def frames():
            w.viewers += 1
            last = -1
            try:
                while not await request.is_disconnected():
                    if w.jpeg is not None and w.jpeg_seq != last:
                        last, jpeg = w.jpeg_seq, w.jpeg
                        yield (
                            b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                            + str(len(jpeg)).encode()
                            + b"\r\n\r\n"
                            + jpeg
                            + b"\r\n"
                        )
                    await asyncio.sleep(1 / 30)
            finally:
                w.viewers -= 1

        return StreamingResponse(
            frames(),
            media_type="multipart/x-mixed-replace; boundary=frame",
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/events")
    async def events(request: Request):
        async def gen():
            while not await request.is_disconnected():
                payload = {
                    "tiles": [w.state() for w in workers],
                    "api": urlparse(cfg.api_url).netloc if cfg and cfg.api_url else None,
                    "counter": gate is not None,
                    "cpu": cpu.read(),
                    "serverTime": int(time.time() * 1000),
                }
                yield f"data: {json.dumps(payload)}\n\n"
                await asyncio.sleep(EVENTS_EVERY_S)

        return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})

    @app.post("/api/tiles/{n}/source")
    def set_source(n: int, body: SourceBody):
        w = tile(n)
        if body.kind == "file":
            w.set_source("file", str(w.cfg.file))
        elif body.kind == "camera":
            url = (body.url or "").strip()
            parsed = urlparse(url)
            if parsed.scheme not in ("http", "https", "rtsp") or not parsed.netloc or len(url) > 300:
                raise HTTPException(400, "Expected a camera URL like http://192.168.1.5:8080/video")
            w.set_source("camera", url)
        else:
            raise HTTPException(400, "kind must be 'file' or 'camera'")
        return {"ok": True, "source": w.state()["source"]}

    return app
