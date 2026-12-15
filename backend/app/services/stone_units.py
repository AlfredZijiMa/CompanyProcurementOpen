"""Canonical stone units; aliases change notation, never quantity."""

STONE_UNITS = ("粒", "CT", "PCS", "KG", "G")
ALIASES = {
    "克": "G",
    "千克": "KG",
    "公斤": "KG",
    "克拉": "CT",
    "CTS": "CT",
    "CARAT": "CT",
    "CARATS": "CT",
    "PC": "PCS",
    "PIECE": "PCS",
    "PIECES": "PCS",
    "顆": "粒",
    "颗": "粒",
    "個": "PCS",
    "个": "PCS",
    "件": "PCS",
}


def normalize_unit(value):
    text = str(value or "").strip()
    upper = text.upper()
    return ALIASES.get(upper, upper if upper in STONE_UNITS else text)


def same_unit(left, right):
    return normalize_unit(left) == normalize_unit(right)


def unit_field(key):
    return key == "unit" or key.endswith("_unit")


def display_units(value):
    if isinstance(value, dict):
        return {
            key: normalize_unit(item)
            if unit_field(key) and isinstance(item, str)
            else display_units(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [display_units(item) for item in value]
    return value
