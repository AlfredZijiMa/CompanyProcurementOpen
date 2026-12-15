"""Run FACET with python app.py. First-time setup is available with --setup."""

# Change these two settings here. Use "127.0.0.1" for this computer only.
HOST = "0.0.0.0"
PORT = 5000


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--setup",
        action="store_true",
        help="create .venv, install Python and npm packages, build the web interface, then start FACET",
    )
    if parser.parse_args().setup:
        from scripts.bootstrap import setup

        setup()

    from backend.run import main

    main(HOST, PORT)
else:
    # Keep app:app available to WSGI servers after running python demo.py.
    from backend.app import create_app

    app = create_app()
