"""Optional end-to-end tests. Run after building frontend/dist."""

import os
from threading import Thread

import pytest
from playwright.sync_api import expect, sync_playwright
from werkzeug.serving import make_server

from backend.app.config import PROJECT_ROOT
from backend.app.extensions import db
from backend.app.models import WorkOrder


@pytest.fixture(scope="session")
def browser():
    assert (PROJECT_ROOT / "frontend/dist/index.html").is_file(), (
        "Build the frontend first."
    )
    with sync_playwright() as playwright:
        instance = playwright.chromium.launch(
            channel=os.getenv("FACET_BROWSER_CHANNEL")
        )
        yield instance
        instance.close()


@pytest.fixture()
def page(app, browser):
    errors = []
    with make_server("127.0.0.1", 0, app, threaded=True) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        context = browser.new_context(
            base_url=f"http://127.0.0.1:{server.server_port}",
            viewport={"width": 1440, "height": 900},
            locale="zh-CN",
        )
        current = context.new_page()
        current.set_default_timeout(20_000)
        current.on("pageerror", lambda error: errors.append(str(error)))
        current.on(
            "response",
            lambda response: (
                errors.append(f"{response.status} {response.url.split('?')[0]}")
                if response.status >= 400
                else None
            ),
        )
        try:
            yield current
        finally:
            context.close()
            server.shutdown()
            worker.join(timeout=5)
    assert not errors


def login(page, generated, role, *, english=False):
    page.goto("/login")
    if english:
        page.locator(".language-switch").click()
        expect(page.locator("html")).to_have_attribute("lang", "en-SG")
    username = "demo_" + role
    page.locator('input[autocomplete="username"]').fill(username)
    filename = "admin-password.txt" if role == "admin" else "demo-password.txt"
    page.locator('input[autocomplete="current-password"]').fill(
        (generated / filename).read_text()
    )
    page.locator('button[type="submit"]').click()
    page.locator("#main-content").wait_for()


def find_order(app, reference):
    with app.app_context():
        return db.session.scalar(
            db.select(WorkOrder.id).filter_by(source_reference=reference)
        )


def test_requester_edits_a_draft_without_submitting_it(page, generated, app):
    login(page, generated, "requester")
    page.locator(".inbox-summary").wait_for()
    oid = find_order(app, "DEMO-001")
    page.goto(f"/work-orders/{oid}?edit=1")
    title = page.get_by_label("工单标题")
    title.fill("演示工单 · 红宝石")
    page.locator(".inquiry-order-footer button").click()
    with page.expect_response(
        lambda response: response.request.method == "PATCH"
        and response.url.endswith("/work-inquiries/" + oid)
    ) as save:
        page.get_by_role("button", name="确认储存", exact=True).click()
    assert save.value.status == 200
    page.get_by_text("正式提交工单", exact=True).wait_for()
    with app.app_context():
        saved = db.session.get(WorkOrder, oid)
        assert saved.title == "演示工单 · 红宝石"
        assert saved.status == "DRAFT"
        number = saved.number
    page.goto(f"/work-orders/{oid}/form")
    document = page.locator("#document-main")
    expect(document).to_contain_text(number, timeout=20_000)
    expect(document).to_contain_text("DEMO-001")
    expect(document).to_contain_text("红宝石")


def test_phone_pool_can_switch_layouts_and_open_orders(page, generated):
    page.set_viewport_size({"width": 375, "height": 812})
    login(page, generated, "requester")
    page.locator(".inbox-summary").wait_for()
    page.goto("/work-orders")
    card = page.locator(".order-card").filter(has_text="DEMO-003")
    card.wait_for()
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    page.get_by_text("查看完整表格", exact=True).click()
    page.locator(".pool-order-table").wait_for()
    page.get_by_text("切换为卡片", exact=True).click()
    card.get_by_text("打开工单", exact=True).click()
    page.locator(".task-first-workspace").wait_for()
    page.locator(".work-context-floating").click()
    page.locator("#work-order-context").wait_for()
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")


def test_reviewer_can_inspect_offers(page, generated):
    login(page, generated, "final")
    page.locator(".boss-list-card button").first.click()
    summary = page.locator(".boss-summary")
    summary.wait_for()
    expect(summary).to_contain_text("Demo Lunar Quartz", timeout=15_000)


def test_admin_lands_on_monitor_and_can_view_suppliers(page, generated):
    login(page, generated, "admin", english=True)
    page.wait_for_url("**/work-monitor")
    page.locator(".inbox-summary").wait_for()
    expect(page.locator("h1")).to_have_text("Work monitor")
    assert not page.locator(".inbox-summary a").count()
    page.goto("/supplier-directory")
    page.get_by_text("Demo Cedar Gems", exact=True).first.wait_for()
