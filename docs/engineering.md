# Engineering notes

FACET is an AI-assisted refactor of a stone procurement application. The public edition keeps the work-order schema and the current business workflow. It replaces operational data, staff provisioning, company documents, logos and deployment settings with a local demonstration.

## Follow one order

```mermaid
flowchart LR
    Draft --> Rooms[Check stock]
    Rooms -->|Available| Stock[Accept stock]
    Stock --> Archive
    Rooms -->|Shortfall| Quotes[Compare quotations]
    Quotes --> Review[First review]
    Review -->|Approve| Director[Final approval]
    Review -->|Return| Quotes
    Director -->|Return| Quotes
    Director -->|Approve| Goods[Purchase and receive]
    Goods -->|Return or reconcile| Goods
    Goods --> Invoice[Verify invoice]
    Invoice --> Archive
```

The five-minute tour in the [README](../README.md) uses independent examples. The diagram shows a typical path. A purchase can involve multiple lines, rooms, purchase orders, suppliers and deliveries.

- **Draft and dispatch** — a draft stays unsubmitted until its owner sends it to the selected rooms. Eligible colleagues can browse it read-only in All work orders. Submission creates assignments for those rooms. A claim assigns the response to a specific handler.
- **Review** — the buyer's recommendation, first review and final supplier choice remain distinguishable in the saved order. The approval document captures the reviewed version.
- **Fulfilment** — the application records dispatch, actual receipts, quantities returned and the balance retained. Settlement follows the buyer's invoice review.
- **History** — archived orders, audit events and print views use the persisted order. Reopening an order for reading does not submit it.

<img align="right" width="238" src="images/orders-phone.png" alt="Work orders on a narrow phone screen">

## Where the code lives

| Concern | Starting point |
| --- | --- |
| Port, network and startup | [app.py](../app.py), [setup](../scripts/bootstrap.py), [backend/run.py](../backend/run.py) |
| Local demo creation | [demo.py](../demo.py), [backend/showcase.py](../backend/showcase.py) |
| Flask application and storage | [app factory](../backend/app/__init__.py), [configuration](../backend/app/config.py) |
| Domain schema | [SQLAlchemy models](../backend/app/models), [migrations](../backend/migrations) |
| Work orders and commands | [inquiry API](../backend/app/api/inquiries.py), [workflow services](../backend/app/services) |
| Navigation and permissions | [React routes](../frontend/src/App.tsx), [work metadata](../frontend/src/features/workOrders/WorkMetadata.tsx) |
| Forms and screens | [work-order features](../frontend/src/features/workOrders) |
| Typography and brand | [theme](../frontend/src/theme), [SVG artwork](../frontend/public/assets/brand) |
| Simplified Chinese and English | [shared catalogs](../backend/app/locales), [translation audit](../scripts/audit_i18n.mjs) |

<br clear="right">

## Choices worth reviewing

### One service and one origin

Waitress serves the Flask API and the Vite production build on one port. The browser uses relative API URLs. Development mode proxies requests through Vite. Set `HOST` and `PORT` in `app.py`. The `/api/v1/health` endpoint returns a small JSON response when the application is running.

### Isolated data generation

On first launch, `demo.py` applies the migrations to a new SQLite file in a temporary directory. It creates fictional accounts and role bindings, then uses Flask test clients to send the work-order commands. Each actor has a separate cookie jar. Building the data exercises validation, routing, approvals and settlement.

Before publishing the directory, the generator removes the seed sessions, checks foreign keys and database integrity, and writes a SQLite application identifier. Startup checks this identifier and rejects linked storage or an unrecognised database. This marker helps prevent accidental reuse of unrelated files. Normal user authentication still applies.

The local service uses `instance/facet/procurement.db`. Generic database connection environment variables do not select a database. The app generates separate business and administrator passwords plus a session key. An optional `FACET_SECRET_KEY` can replace the session key. Login sessions, audit records, logs and edits created during a run stay on the host. Treat the whole `instance/` directory as private.

### Business actions and permissions

The Flask API enforces permissions and validates work assignments. The UI shows controls relevant to the current actor. Versioned commands send an expected revision and an idempotency key, so a repeated request can return the original response and a stale edit can be rejected. A shared React provider fetches workflow metadata for the active user and route. It cancels a pending request when navigation changes.

### Templates and compatibility

The project generates blank demand templates and legacy-format forms in memory. The active Excel importer supports preview and validation before saving. New templates use the FACET brand. External supplier documents use an English-only wordmark. Chinese and English interface labels share one catalog while entered business values retain their original language.

The public edition retains the current restrictions on historical requests, general attachment uploads, and retired stage and quotation workbook endpoints. The active path is the work-order UI and its demand import. Private template binaries, historical records and site-specific deployment and staff-management scripts are outside this distribution. Exact reproduction of historical print layouts is outside the compatibility target.

## What the migration review established

The review compared the source code of the two editions without connecting to an operational database. All 84 API route declarations matched. The 13 model files and 14 database migration revisions retained their original definitions. A fresh installation creates 51 SQLite tables, including the migration version table.

The review also sampled 381 of 515 historical scenarios on disposable data. Of those, 342 passed directly. Six more passed after adjusting expectations for the public branding, role labels and session cookie. The other 33 also failed when the reference API and workflow modules were substituted in the same test environment. Some older assertions expect different review rules or restrict browsing more tightly than the current All work orders view. Those cases remain compatibility questions. The other 134 scenarios were not run.

This comparison used shared public fixtures and generated templates. It cannot establish complete behavioural parity with a private deployment. The private test harness is excluded from the repository. The tests below can be run with the public source alone.

One issue surfaced through a new test for returned quotations. When an approver returned a packet, the editor accepted the assigned buyer but their task disappeared from the inbox. The [task list](../backend/app/services/work_tasks.py) now checks the same eligibility rule as the [quotation editor](../backend/app/services/quotation_table.py). The [workflow tests](../backend/tests/test_workflow.py) cover returns from both approval stages.

## Reproduce the checks

From the project root, activate the Python environment and build the frontend as shown in the README.

| Check | Command | Scope |
| --- | --- | --- |
| API and database | `python -m pytest -q` | Migrations, generated records, roles, replay, stale edits, approvals, settlement and Excel round trips |
| UI logic | `npm --prefix frontend test` | Components, forms, workflow state and localization |
| Code formatting | `npm --prefix frontend run check:format` | React, TypeScript and CSS formatting |
| Localization | `npm --prefix frontend run check:i18n` | Static untranslated strings and backend messages |
| Production build | `npm --prefix frontend run build` | TypeScript and optimized browser assets |
| Source hygiene | `python scripts/source_release.py` | Git-tracked and untracked, non-ignored files in the working tree |

For browser checks, run

```sh
python -m pip install -r backend/requirements-browser.txt
python -m playwright install chromium
python -m pytest -q backend/tests/browser.py
```

To use an installed Google Chrome instead, set `FACET_BROWSER_CHANNEL=chrome` in the test environment and skip Chromium installation. Each browser test uses a temporary database and an ephemeral loopback port. The tests edit a draft, revisit the print view, navigate the phone layout, preview a supplier comparison and inspect the admin monitor.

## Prepare a source archive

From a Git checkout, run `python scripts/source_release.py --zip`. The archive at `outputs/facet-source.zip` contains working-tree versions of the reviewed files, including new, non-ignored files. It excludes Git history. The script checks for local data files, credentials, machine-specific paths and unexpected binaries. Its pattern checks cannot establish that every string or screenshot is safe to publish. Review the file list, changes, screenshots and any history separately before sharing.

[Return to the project](../README.md)
