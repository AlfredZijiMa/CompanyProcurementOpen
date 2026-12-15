"""Translate presentation text without changing persisted domain values."""

import json
from pathlib import Path
from flask import has_request_context, request
from opencc import OpenCC

_converter = OpenCC("t2s")
_english = json.loads(
    (Path(__file__).parent / "locales" / "en.json").read_text(encoding="utf-8")
)
_chinese = json.loads(
    (Path(__file__).parent / "locales" / "zh-CN.json").read_text(encoding="utf-8")
)


def language():
    if not has_request_context():
        return "zh-CN"
    # Explicit header is used by API clients; cookie also covers normal download links.
    value = request.headers.get("Accept-Language", "")
    cookie = request.cookies.get("facet_language")
    if value in {"zh-CN", "en-SG"}:
        return value
    return "en-SG" if cookie == "en-SG" else "zh-CN"


def translate(text, locale=None):
    if not isinstance(text, str):
        return text
    chinese = _converter.convert(text)
    if (locale or language()) == "en-SG":
        if chinese in _english:
            return _english[chinese]
        trimmed = chinese.strip()
        return (
            chinese.replace(trimmed, _english[trimmed], 1)
            if trimmed in _english
            else chinese
        )
    trimmed = chinese.strip()
    return (
        chinese.replace(trimmed, _chinese[trimmed], 1)
        if trimmed in _chinese
        else chinese
    )


def register_i18n(app):
    app.jinja_env.globals["t"] = translate
    app.jinja_env.globals["language"] = language

    @app.after_request
    def translate_error(response):
        if response.is_json:
            payload = response.get_json(silent=True)
            if isinstance(payload, dict) and isinstance(payload.get("error"), dict):
                problem = payload["error"]
                if isinstance(problem.get("message"), str):
                    problem["message"] = translate(problem["message"])
                    response.set_data(app.json.dumps(payload))
                    response.headers["Content-Language"] = language()
                    response.vary.add("Accept-Language")
                    response.vary.add("Cookie")
        return response
