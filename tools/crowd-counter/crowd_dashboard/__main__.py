"""uv run python -m crowd_dashboard [--tiles tiles.json] [--env .env.demo] [--port 8000]"""

import argparse
import sys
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
    a = p.parse_args()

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
    print(f"Dashboard: http://localhost:{a.port}")
    # The page holds MJPEG and SSE connections open forever, so a graceful
    # shutdown would wait on them indefinitely: give it 2 s, then stop.
    uvicorn.run(
        create_app(cfg, a.threads),
        host=a.host,
        port=a.port,
        log_level="warning",
        timeout_graceful_shutdown=2,
    )


if __name__ == "__main__":
    main()
