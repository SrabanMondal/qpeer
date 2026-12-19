"""Gate configuration: ble.json (committed thresholds) and .env.ble (gitignored token)."""

import json
import os
from dataclasses import dataclass
from pathlib import Path

from .smoothing import GateConfig

HERE = Path(__file__).resolve().parent.parent  # tools/crowd-counter
DEFAULT_SETTINGS = HERE / "ble.json"
DEFAULT_ENV = HERE / ".env.ble"


@dataclass
class BleSettings:
    gate: GateConfig
    scanning_mode: str  # "passive" or "active"
    demo_mode: bool
    api_url: str | None
    token: str | None  # never logged or sent to the page
    # STAGE_MODE in .env.ble: "rehearsal" when `stage.ts rehearse` wrote it, else "live".
    stage_mode: str = "live"
    # The token file, so a running gate picks up the token a new prepare writes.
    env_path: Path | None = None


def read_env_file(path: Path) -> dict[str, str]:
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


def load(settings_path: Path = DEFAULT_SETTINGS, env_path: Path = DEFAULT_ENV, demo: bool | None = None) -> BleSettings:
    raw = json.loads(settings_path.read_text(encoding="utf-8")) if settings_path.exists() else {}
    demo_mode = bool(raw.get("demoMode", True)) if demo is None else demo
    leave = raw.get("demoLeaveS", 20) if demo_mode else raw.get("leaveS", 30)
    gate = GateConfig(
        enter_dbm=float(raw.get("enterDbm", -65)),
        exit_dbm=float(raw.get("exitDbm", -80)),
        enter_hold_s=float(raw.get("enterHoldS", 2)),
        leave_s=float(leave),
        ema_tau_s=float(raw.get("emaTauS", 3)),
        unseen_gap_s=float(raw.get("unseenGapS", 3)),
        reset_gap_s=float(raw.get("resetGapS", 10)),
    )
    if gate.exit_dbm >= gate.enter_dbm:
        raise ValueError("ble.json: exitDbm must be below enterDbm (hysteresis)")
    env = read_env_file(env_path)
    api_url = (os.environ.get("QPEER_API_URL") or env.get("QPEER_API_URL") or "").rstrip("/") or None
    mode = str(raw.get("scanningMode", "passive")).lower()
    return BleSettings(
        gate=gate,
        scanning_mode=mode if mode in ("passive", "active") else "passive",
        demo_mode=demo_mode,
        api_url=api_url,
        token=env.get("BLE_TOKEN") or None,
        stage_mode="rehearsal" if env.get("STAGE_MODE") == "rehearsal" else "live",
        env_path=env_path,
    )
