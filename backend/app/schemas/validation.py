from datetime import date
from decimal import Decimal, InvalidOperation
import re
from typing import Any


class APIError(Exception):
    def __init__(self, message: str, status: int = 400, code: str = "VALIDATION_ERROR"):
        self.message, self.status, self.code = message, status, code


def object_body(value: Any) -> dict:
    if not isinstance(value, dict):
        raise APIError("請提供有效資料")
    return value


def text(
    data: dict, key: str, limit: int, required: bool = False, english: bool = False
) -> str:
    value = data.get(key, "")
    if value is None and not required:
        return ""
    if not isinstance(value, str):
        raise APIError("文字欄位格式不正確")
    value = value.strip()
    if len(value) > limit or (required and not value):
        raise APIError("必填欄位未填寫或文字過長")
    from ..services.stone_units import normalize_unit, unit_field, STONE_UNITS

    if value and unit_field(key):
        value = normalize_unit(value)
        if value not in STONE_UNITS:
            raise APIError("石料單位僅支援：粒、CT、PCS、KG、G")
    if english and value and not unit_field(key) and not value.isascii():
        raise APIError("供應商文件欄位請使用英文")
    return value


def positive_quantity(value: Any) -> Decimal:
    try:
        if isinstance(value, bool):
            raise ValueError
        result = Decimal(str(value))
        if (
            not result.is_finite()
            or result <= 0
            or result >= Decimal("10000000000")
            or result != result.quantize(Decimal("0.0001"))
        ):
            raise ValueError
        return result
    except (InvalidOperation, ValueError):
        raise APIError("數量必須大於零，並最多有四位小數") from None


def optional_date(value: Any) -> date | None:
    if value is None or value == "":
        return None
    try:
        if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise ValueError
        return date.fromisoformat(value)
    except ValueError:
        raise APIError("日期格式不正確") from None


def supplier_values(data: dict) -> dict:
    result = {
        "name": text(data, "name", 200, True),
        "english_name": text(data, "english_name", 200, True, True),
        "contact_person": text(data, "contact_person", 120),
        "english_contact_person": text(
            data, "english_contact_person", 120, english=True
        ),
        "email": text(data, "email", 200),
        "phone": text(data, "phone", 60),
        "remarks": text(data, "remarks", 4000),
    }
    if result["email"] and not re.fullmatch(
        r"[^\s@]+@[^\s@]+\.[^\s@]+", result["email"]
    ):
        raise APIError("電郵格式不正確")
    active = data.get("is_active", True)
    if not isinstance(active, bool):
        raise APIError("啟用狀態格式不正確")
    result["is_active"] = active
    return result
