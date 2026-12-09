"""Configuration: tiles.json (committed, no tokens) and .env.demo (gitignored tokens)."""

import json
import os
from dataclasses import dataclass, field
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent  # tools/crowd-counter
DEFAULT_TILES = HERE / "tiles.json"
DEFAULT_ENV = HERE / ".env.demo"


@dataclass
class TileConfig:
    business: str
    token_env: str
    file: Path  # the looping demo clip ("file" source)
    mode: str  # "whole" or "tiled" (tiled 2x2 + whole frame)
    mask: list[list[tuple[float, float]]] = field(default_factory=list)  # polygons, 0..1 of width/height


@dataclass
class Config:
    model: Path
    tiles: list[TileConfig]
    api_url: str | None
    tokens: dict[str, str]  # env key -> token (never logged)


def read_env_file(path: Path) -> dict[str, str]:
    """KEY=VALUE lines; # comments and blank lines skipped. Missing file -> empty."""
    out: dict[str, str] = {}
    if not path.exists():
        return out
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        out[key.strip()] = value.strip()
    return out


def load(tiles_path: Path = DEFAULT_TILES, env_path: Path = DEFAULT_ENV) -> Config:
    raw = json.loads(tiles_path.read_text(encoding="utf-8"))
    media = Path(os.environ.get("CROWD_MEDIA") or raw["media"])
    tiles = []
    for t in raw["tiles"]:
        if t["mode"] not in ("whole", "tiled"):
            raise ValueError(f"tile {t['business']}: mode must be 'whole' or 'tiled'")
        mask = [[(float(x), float(y)) for x, y in poly] for poly in t.get("mask", [])]
        tiles.append(TileConfig(t["business"], t["tokenEnv"], media / t["file"], t["mode"], mask))
    env = read_env_file(env_path)
    api_url = (os.environ.get("QPEER_API_URL") or env.get("QPEER_API_URL") or "").rstrip("/") or None
    tokens = {t.token_env: env[t.token_env] for t in tiles if env.get(t.token_env)}
    return Config(media / raw["model"], tiles, api_url, tokens)
