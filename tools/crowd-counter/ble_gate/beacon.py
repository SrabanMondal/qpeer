"""The QPeer beacon format: which advertisements are ours and what id they carry.

Primary format: service data under the QPeer 128-bit service UUID, 8 bytes.
- Stage 1 demo (nRF Connect): the id as 8 ASCII bytes, e.g. b"QPDEMO01".
- Stage 2 (the QPeer app): a rotating id, the tag b"QP" (0x51 0x50) + 6 bytes of
  HMAC-SHA256(ticket secret, window). The 6 bytes are random-looking and usually
  not ASCII. Format: `beaconIdFor` in packages/shared/src/ble.ts.

The id goes to QPeer as text (the `beaconId` of POST /v1/ble/events):
- 8 ASCII characters when every byte is A-Z or 0-9 (`QPDEMO01`);
- otherwise 16 lowercase hex characters (`5150bb9a1704acca`), for tagged ids only.
A tagged id is never upper-cased (that would change its bytes).

Fallbacks, for an advertiser that can't set service data (BLE_DEMO.md):
- manufacturer data under the test company id 0xFFFF holding "QP" + 6 characters;
- a complete local name of "QP" + 6 characters.
The fallbacks need the "QP" prefix so that nothing else nearby can look like a beacon.

Everything else is ignored. Device addresses are never read here. Rotating ids are
shown and printed shortened (`display_id`): the counter page only needs to tell
beacons apart.
"""

import re

# Keep equal to QPEER_BLE_SERVICE_UUID in packages/shared/src/ble.ts (a test checks it).
QPEER_SERVICE_UUID = "fd32458a-cc90-47d9-917e-7b8c98725d47"
TEST_COMPANY_ID = 0xFFFF
BEACON_LEN = 8
TAG = b"QP"  # 0x51 0x50

_ID = re.compile(r"^[A-Z0-9]{8}$")
_QP_ID = re.compile(r"^QP[A-Z0-9]{6}$")
_HEX_ID = re.compile(r"^5150[0-9a-f]{12}$")


def _ascii_id(data: bytes, pattern=_ID) -> str | None:
    if len(data) < BEACON_LEN:
        return None
    try:
        text = bytes(data[:BEACON_LEN]).decode("ascii").upper()
    except UnicodeDecodeError:
        return None
    return text if pattern.match(text) else None


def _service_id(data: bytes) -> str | None:
    """The id in QPeer service data: ASCII (stage 1), or hex for a tagged non-ASCII id."""
    if len(data) < BEACON_LEN:
        return None
    raw = bytes(data[:BEACON_LEN])
    if raw.startswith(TAG):
        # Exact bytes only: A-Z/0-9 as text, anything else as hex.
        return raw.decode("ascii") if _ID.match(raw.decode("latin-1")) else raw.hex()
    return _ascii_id(raw)


def is_rotating(bid: str) -> bool:
    """True for a stage 2 rotating id (hex), False for a static ASCII id."""
    return _HEX_ID.match(bid) is not None


def display_id(bid: str) -> str:
    """How an id is shown and printed: ASCII ids in full, rotating ids shortened."""
    if is_rotating(bid):
        return f"{bid[:4]}…{bid[-4:]}"
    return bid


def beacon_id(
    service_data: dict[str, bytes] | None,
    manufacturer_data: dict[int, bytes] | None = None,
    local_name: str | None = None,
) -> str | None:
    """The QPeer beacon id an advertisement carries, or None when it is not ours."""
    for uuid, data in (service_data or {}).items():
        if uuid.lower() == QPEER_SERVICE_UUID:
            return _service_id(data)
    data = (manufacturer_data or {}).get(TEST_COMPANY_ID)
    if data is not None:
        found = _ascii_id(data, _QP_ID)
        if found:
            return found
    if local_name:
        name = local_name.strip().upper()
        if _QP_ID.match(name):
            return name
    return None
