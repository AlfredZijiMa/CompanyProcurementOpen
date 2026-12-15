"""Business rules for the fictional cases that visitors can explore."""

from uuid import uuid4

import pytest

from backend.app.extensions import db
from backend.app.models import WorkOrder


@pytest.fixture()
def orders(app):
    with app.app_context():
        return {
            item.source_reference: item.id
            for item in db.session.scalars(db.select(WorkOrder))
        }


def command(api, role, order_id, action, **values):
    client, token = api.session(role)
    order = api.read(role, order_id)
    return client.post(
        f"/api/v1/work-inquiries/{order_id}/{action}",
        json={"expected_version": order["version"], **values},
        headers={"X-CSRF-Token": token, "Idempotency-Key": uuid4().hex},
    )


def pending_document(api, role, oid, stage):
    packet = api.read(role, oid)["inquiry"]["approval"]["packets"][0]
    document = next(
        d
        for d in packet["documents"]
        if d["is_current"] and d["data"]["stage"] == stage
    )
    line = document["data"]["snapshot"]["lines"][0]
    return {
        "packet_id": packet["id"],
        "document_id": document["id"],
        "stage": stage,
        "decision": "APPROVED",
    }, line


def test_each_approver_selects_a_supplier_before_purchase(api, orders):
    oid = orders["DEMO-007"]
    action = "approval-quick-decision"
    for stage, actor in [("A", "final"), ("B", "boss")]:
        payload, line = pending_document(api, actor, oid, stage)
        lid = line["item"]["id"]
        assert len(line["quotes"]) == 3
        for selections in [
            {},
            {lid: "unknown"},
            {"wrong-line": line["quotes"][0]["id"]},
        ]:
            denied = command(
                api, actor, oid, action, **payload, supplier_selections=selections
            )
            assert denied.status_code in {409, 422}, denied.json
            assert not api.read(actor, oid)["inquiry"]["approval"][
                "purchase_authorized"
            ]
        selected = line["quotes"][1 if stage == "A" else 2]["id"]
        response = command(
            api, actor, oid, action, **payload, supplier_selections={lid: selected}
        )
        assert response.status_code == 200, response.json
        approval = response.json["data"]["inquiry"]["approval"]
        assert approval["purchase_authorized"] is (stage == "B")
        if stage == "A":
            _, forwarded = pending_document(api, "boss", oid, "B")
            assert forwarded["choice"]["quote_id"] == selected
        else:
            final = next(
                d
                for d in approval["packets"][0]["documents"]
                if d["id"] == payload["document_id"]
            )
            saved = final["data"]["snapshot"]["lines"][0]
            assert saved["choice"]["quote_id"] == selected
            assert (
                saved["review_lead_selection"]["quote_id"] == line["choice"]["quote_id"]
            )


def test_buyer_cannot_sign_first_review(api, orders):
    oid = orders["DEMO-007"]
    payload, line = pending_document(api, "final", oid, "A")
    result = command(
        api,
        "diamond",
        oid,
        "approval-quick-decision",
        **payload,
        supplier_selections={line["item"]["id"]: line["choice"]["quote_id"]},
    )
    assert result.status_code == 403
    assert pending_document(api, "final", oid, "A")[0] == payload


def test_only_requester_can_acknowledge_settlement(api, orders):
    oid = orders["DEMO-011"]
    action = "billing-acknowledge"
    assert command(api, "diamond", oid, action, confirmed=True).status_code == 403
    assert command(api, "requester", oid, action, confirmed=False).status_code == 422
    assert command(api, "requester", oid, action, confirmed=True).status_code == 200
    saved = api.read("requester", oid)
    assert saved["archived"] and saved["status"] == "CLOSED_PURCHASE"

    # Capability controls visibility. A saved timestamp keeps the checkbox checked.
    def acknowledgement(order):
        root = next(
            record
            for record in order["inquiry"]["billing"]["records"]
            if record["kind"] == "INQUIRY_BILLING"
        )
        return root["data"]["acknowledged_by"], root["data"]["acknowledged_at"]

    first = acknowledgement(saved)
    requester, _ = api.session("requester")
    assert first[0] == requester.get("/api/v1/auth/me").json["data"]["id"]
    assert first[1]
    assert command(api, "requester", oid, action, confirmed=True).status_code == 200
    assert acknowledgement(api.read("requester", oid)) == first


def test_concurrent_tasks_match_their_owners(api):
    expected = {
        "requester": {("DEMO-001", "inquiry_edit"), ("DEMO-002", "inquiry_reply")},
        "final": {("DEMO-007", "approval_a")},
        "boss": {("DEMO-008", "approval_b")},
        "py": {("DEMO-009", "fulfil_receive")},
        "diamond": {
            ("DEMO-006", "external_quote"),
            ("DEMO-010", "billing_submit_invoice"),
        },
    }
    for role, tasks in expected.items():
        client, _ = api.session(role)
        result = client.get("/api/v1/work-tasks")
        mine = {
            (item["source_reference"], item["action"])
            for item in result.json["data"]["items"]
        }
        assert tasks <= mine
    admin, _ = api.session("admin")
    assert not admin.get("/api/v1/work-tasks").json["data"]["items"]
    assert len(admin.get("/api/v1/work-tasks?scope=all").json["data"]["items"]) >= 9


@pytest.mark.parametrize(
    "reference,reviewer,stage",
    [("DEMO-007", "final", "A"), ("DEMO-008", "boss", "B")],
)
def test_return_sends_the_packet_back_to_the_assigned_buyer(
    api, orders, reference, reviewer, stage
):
    oid = orders[reference]
    payload, _ = pending_document(api, reviewer, oid, stage)
    payload.update(decision="RETURNED", remarks="Please verify the carat price.")
    action = "approval-quick-decision"
    stale = {**payload, "document_id": "superseded"}
    assert command(api, reviewer, oid, action, **stale).status_code == 409
    result = command(api, reviewer, oid, action, **payload)
    assert result.status_code == 200, result.json
    assert result.json["data"]["status"] == "APPROVAL_RETURNED"
    approval = api.read("diamond", oid)["inquiry"]["approval"]
    packet = approval["packets"][0]
    assert packet["revision_notice"]["reason"] == payload["remarks"]
    assert packet["can_revise"] and not approval["purchase_authorized"]

    revision = {"packet_id": packet["id"], "remarks": "Requesting updated prices."}
    denied = command(api, "requester", oid, "approval-revise", **revision)
    assert denied.status_code == 403
    revised = command(api, "diamond", oid, "approval-revise", **revision)
    assert revised.status_code == 200, revised.json
    assert revised.json["data"]["status"] == "QUOTING"
    current = revised.json["data"]["inquiry"]["approval"]["packets"][0]
    assert current["revision"] == packet["revision"] + 1
    assert not any(d["is_current"] for d in current["documents"])
    buyer, _ = api.session("diamond")
    tasks = buyer.get("/api/v1/work-tasks").json["data"]["items"]
    assert any(
        t["source_reference"] == reference and t["action"] == "external_quote"
        for t in tasks
    )


def test_reading_a_notification_does_not_complete_its_task(api):
    client, _ = api.session("requester")
    before = client.get("/api/v1/notifications").json["data"]
    notice = next(row for row in before["items"] if not row["read"])
    tasks = client.get("/api/v1/work-tasks").json["data"]
    path = f"notifications/{notice['id']}/read"
    other, token = api.session("diamond")
    denied = other.post(f"/api/v1/{path}", headers={"X-CSRF-Token": token})
    assert denied.status_code == 404
    assert client.get("/api/v1/notifications").json["data"] == before
    api.post("requester", path)
    after = client.get("/api/v1/notifications").json["data"]
    assert after["unread"] == before["unread"] - 1
    pending = client.get("/api/v1/work-tasks").json["data"]
    assert {row["id"] for row in pending["items"]} == {
        row["id"] for row in tasks["items"]
    }


def test_supplier_directory_rejects_duplicates_and_rolls_back_incomplete_batches(api):
    admin, token = api.session("admin")
    url = "/api/v1/supplier-directory"
    name = "Demo Garden Jade"
    added = api.post("admin", "supplier-directory", name=name)
    assert added["status"] == "APPROVED"
    headers = {"X-CSRF-Token": token}
    duplicate = admin.post(url, headers=headers, json={"name": name.lower()})
    assert duplicate.status_code == 409
    invalid = admin.post(
        url + "/batch",
        headers=headers,
        json={"ids": [added["id"], -1], "action": "delete"},
    )
    assert invalid.status_code == 409
    search = {"name": "Garden", "status": "APPROVED"}
    result = admin.get(url, query_string=search).json["data"]
    assert result["items"] == [added]
    api.post("admin", "supplier-directory/batch", ids=[added["id"]], action="delete")
    assert admin.get(url, query_string=search).json["data"]["total"] == 0
    restored = api.post("admin", "supplier-directory", name=name)
    assert restored["id"] == added["id"]


def test_browsing_all_orders_does_not_grant_permission_to_submit(api, orders):
    oid = orders["DEMO-001"]
    viewer, _ = api.session("gf")
    mine = viewer.get("/api/v1/work-orders").json["data"]["items"]
    assert not any(item["id"] == oid for item in mine)
    all_orders = viewer.get("/api/v1/work-orders?scope=all").json["data"]["items"]
    assert next(item for item in all_orders if item["id"] == oid)["read_only"]
    draft = api.read("gf", oid)
    assert draft["read_only"] and draft["status"] == "DRAFT"
    assert command(api, "gf", oid, "submit").status_code == 403
    after = api.read("requester", oid)
    assert after["version"] == draft["version"]
    assert after["status"] == "DRAFT"
    outsider, _ = api.session("outsider")
    assert outsider.get(f"/api/v1/work-orders/{oid}").status_code == 403
