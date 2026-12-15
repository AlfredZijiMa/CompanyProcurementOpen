"""Local runtime diagnostics, separate from business audit records."""

import logging
from ipaddress import ip_address
from datetime import datetime
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import sys
from time import perf_counter
import traceback
from zoneinfo import ZoneInfo

from flask import Flask, g, has_request_context, request

PROJECT_ROOT = Path(__file__).resolve().parents[1]


def request_client_ip() -> str:
    """Use the connection peer, never untrusted forwarding headers or raw text."""
    if not has_request_context():
        return "-"
    address = request.remote_addr
    if (
        not isinstance(address, str)
        or len(address) > 45
        or any(char not in "0123456789abcdefABCDEF:." for char in address)
    ):
        return "unknown"
    try:
        return str(ip_address(address))
    except ValueError:
        return "unknown"


class RuntimeFormatter(logging.Formatter):
    def format(self, record) -> str:
        record.client_ip = request_client_ip()
        return super().format(record)

    def formatTime(self, record, datefmt=None) -> str:
        local_time = datetime.fromtimestamp(record.created, ZoneInfo("Asia/Hong_Kong"))
        if datefmt:
            return local_time.strftime(datefmt)
        return f"{local_time:%Y-%m-%d %H:%M:%S},{int(record.msecs):03d}"

    def formatException(self, exc_info) -> str:
        # Exception messages (e.g. SQL parameters) can contain submitted secrets.
        frames = traceback.extract_tb(exc_info[2])
        locations = [
            f'  File "{frame.filename}", line {frame.lineno}, in {frame.name}'
            for frame in frames
        ]
        return "\n".join(
            ["Traceback (locations only):", *locations, exc_info[0].__name__]
        )


def configure_logging() -> logging.Logger:
    """Configure one console handler and a bounded UTF-8 file history."""
    level_name = os.getenv("FACET_LOG_LEVEL", "INFO").upper()
    if level_name not in {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"}:
        raise ValueError(
            "FACET_LOG_LEVEL must be DEBUG, INFO, WARNING, ERROR or CRITICAL"
        )
    directory = PROJECT_ROOT / "instance" / "logs"
    if directory.resolve() != directory:
        raise RuntimeError("FACET logs must stay inside the project")
    directory.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("facet.runtime")
    logger.disabled = False
    logger.setLevel(level_name)
    logger.propagate = False
    # The launcher and factory both initialize logging. Reuse live handlers so
    # multiple app instances do not duplicate records or close each other's file.
    if (
        len(logger.handlers) == 2
        and type(logger.handlers[0]) is logging.StreamHandler
        and logger.handlers[0].stream is sys.stderr
        and isinstance(logger.handlers[1], RotatingFileHandler)
        and logger.handlers[1].baseFilename == str(directory / "backend.log")
        and not any(handler._closed for handler in logger.handlers)
    ):
        return logger
    formatter = RuntimeFormatter(
        "%(asctime)s HKT (UTC+08:00) | %(levelname)s | %(name)s | client_ip=%(client_ip)s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    console = logging.StreamHandler(sys.stderr)
    file_handler = RotatingFileHandler(
        directory / "backend.log",
        maxBytes=5 * 1024 * 1024,
        backupCount=5,
        encoding="utf-8",
    )
    for handler in (console, file_handler):
        handler.setFormatter(formatter)
    for existing in logger.handlers[:]:
        logger.removeHandler(existing)
        existing.close()
    logger.addHandler(console)
    logger.addHandler(file_handler)
    return logger


def attach_request_logging(app: Flask, logger: logging.Logger) -> None:
    """Log the peer IP, route templates and timing; no headers, queries or bodies."""
    app.logger.handlers = logger.handlers[:]
    app.logger.disabled = False
    app.logger.setLevel(logger.level)
    app.logger.propagate = False
    # Werkzeug's default access lines contain raw URLs, including query strings.
    # Our structured request summary replaces them; keep server warnings/errors.
    for name in ("werkzeug", "waitress"):
        server_logger = logging.getLogger(name)
        server_logger.disabled = False
        server_logger.handlers = logger.handlers[:]
        server_logger.setLevel(max(logging.WARNING, logger.level))
        server_logger.propagate = False

    if app.extensions.get("runtime_logging") is logger:
        return
    app.extensions["runtime_logging"] = logger

    @app.before_request
    def request_started() -> None:
        g.log_started_at = perf_counter()

    @app.after_request
    def request_finished(response):
        started = getattr(g, "log_started_at", perf_counter())
        level = (
            logging.ERROR
            if response.status_code >= 500
            else logging.WARNING
            if response.status_code >= 400
            else logging.INFO
        )
        route = request.url_rule.rule if request.url_rule else "unmatched"
        logger.log(
            level,
            "request method=%s route=%s status=%s duration_ms=%.2f",
            request.method,
            route,
            response.status_code,
            (perf_counter() - started) * 1000,
        )
        return response

    # Run before CSRF validation as well, so rejected writes have accurate timing.
    hooks = app.before_request_funcs[None]
    hooks.remove(request_started)
    hooks.insert(0, request_started)
