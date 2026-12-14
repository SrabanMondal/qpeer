"""uv run python -m crowd_dashboard [--tiles tiles.json] [--env .env.demo] [--port 8000]
                                  [--ble | --no-ble] [--ble-simulate] [--no-tiles]

The Bluetooth gate (/counter) runs when tools/crowd-counter/.env.ble exists or --ble is
given; --no-ble turns it off. --ble-simulate feeds scripted signal strengths instead of
the radio. --no-tiles skips the crowd tiles (the gate alone).
"""

import argparse
import sys
import threading
from pathlib import Path

import uvicorn

from . import config
from .app import create_app


def main():
    p = argparse.ArgumentParser(prog="crowd_dashboard", description=__doc__)
    p.add_argument("--tiles", type=Path, default=config.DEFAULT_TILES)
    p.add_argument("--env", type=Path, default=config.DEFAULT_ENV, help="API URL and counter tokens")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--threads", type=int, default=2, help="ONNX Runtime threads for the shared detector")
    p.add_argument("--ble", action="store_true", help="run the Bluetooth gate (/counter)")
    p.add_argument("--no-ble", action="store_true", help="never run the Bluetooth gate")
    p.add_argument("--ble-simulate", action="store_true", help="the gate plays a scripted demo, no radio")
    p.add_argument("--ble-env", type=Path, default=None, help="receiver token file (default .env.ble)")
    p.add_argument("--no-tiles", action="store_true", help="no crowd tiles (the gate only)")
    a = p.parse_args()

    cfg = None
    if not a.no_tiles:
        cfg = config.load(a.tiles, a.env)
        if not cfg.model.exists():
            sys.exit(f"Model not found: {cfg.model} (set CROWD_MEDIA or 'media' in {a.tiles})")
        missing = [t.file.name for t in cfg.tiles if not t.file.exists()]
        if missing:
            sys.exit(f"Clips not found in {cfg.tiles[0].file.parent}: {', '.join(missing)}")
        # Names only, never the tokens.
        print(f"QPeer API: {cfg.api_url or 'not set (counting only, nothing is posted)'}")
        for i, t in enumerate(cfg.tiles, start=1):
            token = "token set" if t.token_env in cfg.tokens else f"no {t.token_env} in {a.env.name}"
            print(f"  tile {i}: {t.business} · {t.file.name} · {t.mode} · {token}")

    gate, gate_start = None, None
    from ble_gate import config as ble_config

    ble_env = a.ble_env or ble_config.DEFAULT_ENV
    if not a.no_ble and (a.ble or a.ble_simulate or ble_env.exists()):
        from ble_gate.gate import Gate

        s = ble_config.load(env_path=ble_env)
        gate = Gate(s)
        if a.ble_simulate:
            from ble_gate import simulate

            def gate_start():
                threading.Thread(target=simulate.run, args=(gate,), daemon=True).start()
        else:
            from ble_gate.scan import start_scanner

            def gate_start():
                start_scanner(gate, s.scanning_mode)

        how = "simulated" if a.ble_simulate else f"{s.scanning_mode} scan"
        print(
            f"Bluetooth gate: {how} · QPeer API {s.api_url or 'not set'} · "
            f"receiver token {'set' if s.token else 'missing'} · leave after {s.gate.leave_s:.0f} s"
        )
        print(f"Counter: http://localhost:{a.port}/counter")
    if cfg is None and gate is None:
        sys.exit("Nothing to run: --no-tiles needs the Bluetooth gate (--ble or .env.ble)")
    if cfg is not None:
        print(f"Dashboard: http://localhost:{a.port}")
    # The page holds MJPEG and SSE connections open forever, so a graceful
    # shutdown would wait on them indefinitely: give it 2 s, then stop.
    uvicorn.run(
        create_app(cfg, a.threads, gate=gate, gate_start=gate_start),
        host=a.host,
        port=a.port,
        log_level="warning",
        timeout_graceful_shutdown=2,
    )


if __name__ == "__main__":
    main()
