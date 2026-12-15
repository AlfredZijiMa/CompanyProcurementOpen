"""Serve the compiled UI and API together, without a debugger or reloader."""

import ipaddress
from pathlib import Path
import socket
import sys

ROOT = Path(__file__).resolve().parents[1]
if __package__ in {None, ""}:
    sys.path.insert(0, str(ROOT))


LAN_NETWORKS = tuple(
    ipaddress.ip_network(cidr)
    for cidr in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
)


def browser_urls(host: str, port: int) -> list[str]:
    if host != "0.0.0.0":
        return [f"http://{host}:{port}"]
    addresses = {"127.0.0.1"}
    try:
        for *_, (address, _) in socket.getaddrinfo(
            socket.gethostname(), port, socket.AF_INET
        ):
            ip = ipaddress.ip_address(address)
            if any(ip in network for network in LAN_NETWORKS):
                addresses.add(address)
    except OSError:
        # A missing hostname record should never block the service.
        pass
    return [f"http://{address}:{port}" for address in sorted(addresses)]


def main(host: str, port: int) -> None:
    if type(port) is not int or not 1 <= port <= 65535:
        raise SystemExit("Set PORT in app.py to a number between 1 and 65535.")
    if not (ROOT / "frontend/dist/index.html").is_file():
        raise SystemExit(
            "Build the web interface first. Run npm --prefix frontend ci "
            "and npm --prefix frontend run build."
        )
    from waitress import create_server
    from backend.logging_setup import configure_logging
    from backend.app import create_app
    from demo import ensure_demo

    logger = configure_logging()
    try:
        ensure_demo()
        server = create_server(
            create_app(), host=host, port=port, expose_tracebacks=False
        )
        for url in browser_urls(host, port):
            logger.info("FACET  %s", url)
        logger.info("Local demo accounts: see instance/facet/demo-password.txt")
        server.run()
    except Exception:
        logger.exception(
            "Service failed. Check the configuration, port and demo directory."
        )
        raise


if __name__ == "__main__":
    import runpy

    runpy.run_path(str(ROOT / "app.py"), run_name="__main__")
