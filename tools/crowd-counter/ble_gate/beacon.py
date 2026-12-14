"""The QPeer beacon format: which advertisements are ours and what id they carry.

Primary format (what the nRF Connect guide sets up, and what stage 2's app will send):
service data under the QPeer 128-bit service UUID, holding the beacon id as 8 ASCII
bytes, e.g. b"QPDEMO01".

Fallbacks, for an advertiser that can't set service data (BLE_DEMO.md):
- manufacturer data under the test company id 0xFFFF holding "QP" + 6 characters;
- a complete local name of "QP" + 6 characters.
The fallbacks need the "QP" prefix so that nothing else nearby can look like a beacon.

Everything else is ignored. Device addresses are never read here.
"""

import re

# Keep equal to QPEER_BLE_SERVICE_UUID in packages/shared/src/ble.ts (a test checks it).
QPEER_SERVICE_UUID = "fd32458a-cc90-47d9-917e-7b8c98725d47"
TEST_COMPANY_ID = 0xFFFF
BEACON_LEN = 8

_ID = re.compile(r"^[A-Z0-9]{8}$")
_QP_ID = re.compile(r"^QP[A-Z0-9]{6}$")


def _ascii_id(data: bytes, pattern=_ID) -> str | None:
    if len(data) < BEACON_LEN:
        return None
    try:
        text = bytes(data[:BEACON_LEN]).decode("ascii").upper()
    except UnicodeDecodeError:
        return None
    return text if pattern.match(text) else None


def beacon_id(
    service_data: dict[str, bytes] | None,
    manufacturer_data: dict[int, bytes] | None = None,
    local_name: str | None = None,
) -> str | None:
    """The QPeer beacon id an advertisement carries, or None when it is not ours."""
    for uuid, data in (service_data or {}).items():
        if uuid.lower() == QPEER_SERVICE_UUID:
            return _ascii_id(data)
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
