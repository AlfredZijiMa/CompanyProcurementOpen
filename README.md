# FACET · 棱光珠宝

**A bilingual stone procurement workbench built with Flask, React and SQLite.** Follow a jewellery order from the first stock inquiry through supplier quotes, two approvals, goods receipt and invoice settlement.

[中文说明](README.zh-CN.md) · [Engineering notes](docs/engineering.md) · [Demo guide](frontend/public/assets/user-manual.html) · [MIT license](LICENSE)

![FACET sign-in page with an original gold pendant and a Chinese seal on a crimson background](docs/images/sign-in.jpg)

## What you can explore

- **Stone rooms** can claim requests, report available stock and suggest alternatives before a buyer orders more material.
- **Buyers and approvers** compare offers, review prices, select suppliers and send work back for revision. Each decision preserves the version that was reviewed.
- **Receiving teams** record deliveries, returns and discrepancies. Buyers reconcile invoices and close orders.
- **Administrators** manage accounts, supplier records and routing. The work monitor shows the team's open tasks.

The example business, people, suppliers and orders are fictional. The demo generates its own database locally using the same API operations as the user interface.

![Requester inbox with open order counts and grouped stone tasks](docs/images/inbox.png)

## Run locally

Install **Python 3.13** and **Node.js 24** with npm. From a fresh checkout, run

```sh
python app.py --setup
```

This creates a local `.venv`, installs the Python packages, runs `npm ci`, builds the frontend and starts the app. On macOS or Linux, use `python3` if needed. On subsequent launches, use `.\.venv\Scripts\python.exe app.py` on Windows or `.venv/bin/python app.py` on macOS and Linux.

<details>
<summary>Manual installation on Windows</summary>

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe app.py
```

</details>

<details>
<summary>Manual installation on macOS and Linux</summary>

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
python app.py
```

</details>

On the first run, wait for the server to print its URLs. It applies the migrations, creates 18 accounts, 3 suppliers and 11 work orders, and checks database integrity. Later launches reuse your changes. In PyCharm, select the project virtual environment and run [app.py](app.py).

Open [the sign-in page](http://127.0.0.1:5000/login). Select **Requester** or enter `demo_requester`. On the server computer, read the initial password in a second terminal.

```powershell
Get-Content .\instance\facet\demo-password.txt
```

The 17 non-admin demo accounts share this randomly generated initial password. `demo_admin` has a separate password in `instance/facet/admin-password.txt`. The role buttons fill in usernames only. Choose **English** or **简体中文** in the top bar.

### Local network

[app.py](app.py) defines `HOST = "0.0.0.0"` and `PORT = 5000`. Another device on the same trusted network can open the LAN URL printed by the server, such as `http://192.168.1.20:5000`. Access also depends on the host firewall. Change `PORT` and restart to use a different port. Set `HOST = "127.0.0.1"` for access from this computer only.

This is an HTTP demo with shared test credentials. Keep it on a trusted network and enter fictional data only.

## Five-minute tour

Sign out between roles or use separate browser profiles. Each sample is already at the indicated stage. Approve and Return take effect immediately.

| Account | Order | What to try |
| --- | --- | --- |
| `demo_requester` | DEMO-001 · DEMO-003 | Open a draft, then inspect two stone lines grouped into one task card. |
| `demo_requester` | DEMO-005 | Find the archived order fulfilled from stock. |
| `demo_diamond` | DEMO-006 | Explore the quotation and price review workspace. |
| `demo_final` | DEMO-007 | Preview the first approval and compare supplier offers. |
| `demo_boss` | DEMO-008 | Review the forwarded selection for final approval. |
| `demo_py` | DEMO-009 | Inspect a delivery awaiting receipt. |
| `demo_diamond` | DEMO-010 | Reconcile an invoice against received goods. |
| `demo_requester` | DEMO-011 | Open the archived purchase, inspect the settlement and print the document. |
| `demo_admin` | All orders | Inspect pending tasks, supplier records, account permissions and the audit log. |

![English work monitor showing pending tasks across the company](docs/images/monitor.png)

## Development

The single Waitress service serves both the compiled UI and `/api/v1`. For hot reload, keep the service running and use `npm --prefix frontend run dev` in another terminal. Open [Vite on port 5173](http://127.0.0.1:5173). Set `FACET_API_PORT` in that terminal if you changed the Python port. Rebuild the UI after editing frontend or shared translation files to refresh the compiled site on port 5000.

With the virtual environment activated, run

```sh
python -m pytest -q
npm --prefix frontend test
npm --prefix frontend run check:format
npm --prefix frontend run check:i18n
npm --prefix frontend run build
python scripts/source_release.py
```

The [engineering notes](docs/engineering.md) explain the data model, workflow constraints, test strategy and source packaging. To start over, stop the service and move `instance/facet` to a private backup outside the repository. The next launch creates a fresh demo with new passwords.

## License

The application is licensed under [MIT](LICENSE). The fonts retain their own licenses for [Noto Sans SC](frontend/public/assets/NotoSansSC-LICENSE.txt), [Noto Serif SC](frontend/public/assets/NotoSerifSC-LICENSE.txt) and [Source Sans 3](frontend/public/assets/SourceSans3-LICENSE.txt).
