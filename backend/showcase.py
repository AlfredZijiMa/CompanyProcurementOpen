"""Build fictional cases using exactly the commands available in the web app."""

from datetime import date, timedelta
from uuid import uuid4

SUPPLIERS = ("Demo Lunar Quartz", "Demo Cedar Gems", "Demo Blue Meadow")
ROOM_USERS = {"LF": "requester", "PY": "py", "HK": "hkroom", "GEM_FACTORY": "gf"}


class DemoSessions:
    """One cookie jar per actor. A failed business rule cancels the entire seed."""

    def __init__(self, app, password, admin_password):
        self.app = app
        self.passwords = {"admin": admin_password}
        self.password = password
        self.sessions = {}

    @staticmethod
    def data(response):
        if not 200 <= response.status_code < 300:
            raise RuntimeError(
                f"{response.request.path}: {response.status_code} {response.json}"
            )
        return response.json["data"]

    def session(self, actor):
        if actor not in self.sessions:
            client = self.app.test_client()
            token = self.data(client.get("/api/v1/auth/csrf"))["csrf_token"]
            result = self.data(
                client.post(
                    "/api/v1/auth/login",
                    json={
                        "username": f"demo_{actor}",
                        "password": self.passwords.get(actor, self.password),
                    },
                    headers={"X-CSRF-Token": token},
                )
            )
            self.sessions[actor] = client, result["csrf_token"]
        return self.sessions[actor]

    def post(self, actor, path, **values):
        client, token = self.session(actor)
        return self.data(
            client.post(
                f"/api/v1/{path}",
                json=values,
                headers={"X-CSRF-Token": token, "Idempotency-Key": uuid4().hex},
            )
        )

    def read(self, actor, order_id):
        client, _ = self.session(actor)
        return self.data(client.get(f"/api/v1/work-orders/{order_id}"))


class Inquiry:
    def __init__(self, api, number, title, lines, rooms, owner="requester"):
        self.api = api
        self.owner = owner
        self.number = f"DEMO-{number:03}"
        self.today = date.today().isoformat()
        order = api.post(
            owner,
            "work-inquiries",
            expected_version=0,
            title=title,
            source_reference=self.number,
            customer="Facet Studio",
            style=f"FS-{number:03}",
            document_date=self.today,
            demand_room="PY" if owner == "py" else "LF",
            query_rooms=rooms,
            lines=lines,
        )
        self.order_id = order["id"]
        self.version = order["version"]

    def view(self, actor):
        return self.api.read(actor, self.order_id)

    def act(self, action, actor=None, **values):
        data = self.api.post(
            actor or self.owner,
            f"work-inquiries/{self.order_id}/{action}",
            expected_version=self.version,
            **values,
        )
        self.version = data["version"]
        return data

    def reply(self, room, available=False):
        actor = ROOM_USERS[room]
        held = self.act("claim-start", actor, room=room)
        token = held["inquiry"]["claims"][room]["token"]
        items = []
        for line in held["lines"]:
            item = {"line_id": line["id"], "result": "NONE"}
            if available:
                item.update(
                    result="AVAILABLE",
                    offers=[
                        {
                            "kind": "AVAILABLE",
                            "source_reference": f"STOCK-{self.number}",
                            "stone_type": line["stone_type"],
                            "description": line["description"],
                            "quantity": line["quantity"],
                            "unit": line["unit"],
                            "supply_room": room,
                            "weight": line["quantity"],
                            "weight_unit": "CT",
                        }
                    ],
                )
            items.append(item)
        self.act("reply", actor, room=room, claim_token=token, items=items)

    def stage_purchase(self, stop):
        self.act("submit")
        for room in ("LF", "PY", "HK"):
            self.reply(room)
        self.act("external-start", origin="HK")
        price = self.view("diamond")
        if stop == "pricing":
            return
        packet = price["inquiry"]["quotation"]["packets"][0]["id"]
        line = price["lines"][0]["id"]
        self.act(
            "quotation-table",
            "diamond",
            packet_id=packet,
            submit=True,
            rows=[
                {
                    "line_id": line,
                    "supplier_name": supplier,
                    "price": cost,
                    "currency": "USD",
                    "unit": "CT",
                    "selected": i == 0,
                }
                for i, (supplier, cost) in enumerate(
                    zip(SUPPLIERS, ["185", "210", "199"])
                )
            ],
            selling_prices={line: {"price": "320", "currency": "USD", "unit": "CT"}},
        )
        self.act("approval-submit", "diamond", packet_id=packet, stage="A")
        for stage, actor in [("A", "final"), ("B", "boss")]:
            if stop == stage:
                return
            documents = self.view(actor)["inquiry"]["approval"]["packets"][0][
                "documents"
            ]
            doc = next(
                d for d in documents if d["is_current"] and d["data"]["stage"] == stage
            )
            selected = doc["data"]["snapshot"]["lines"][0]["choice"]["quote_id"]
            self.act(
                "approval-quick-decision",
                actor,
                stage=stage,
                packet_id=packet,
                document_id=doc["id"],
                decision="APPROVED",
                supplier_selections={line: selected},
            )
        self.deliver(line, price["lines"][0]["quantity"], stop)

    def resource(self, actor, section, kind):
        records = self.view(actor)["inquiry"][section]["records"]
        return next(row for row in records if row["kind"] == kind)

    def process(self, actor, section, kind, action, **values):
        prefix = "fulfil" if section == "fulfilment" else "billing"
        row = self.resource(actor, section, kind)
        if not row["can_edit"]:
            self.act(f"{prefix}-claim", actor, resource_id=row["id"])
            row = self.resource(actor, section, kind)
        self.act(
            f"{prefix}-{action}",
            actor,
            resource_id=row["id"],
            claim_token=row["data"]["claim"]["token"],
            remarks="Demo verification",
            **values,
        )

    def deliver(self, line, quantity, stop):
        purchase = self.resource("diamond", "fulfilment", "INQUIRY_PURCHASE")["id"]
        self.act(
            "fulfil-dispatch",
            "diamond",
            resource_id=purchase,
            batch_register=True,
            confirm_dispatch=True,
            purchase_confirmed=True,
            purchase_date=self.today,
            delivery_number=f"DN-{self.number}",
            route="CUSTOMS",
            room="PY",
            items=[{"line_id": line, "quantity": quantity}],
        )
        if stop == "delivery":
            return
        self.process(
            "py",
            "fulfilment",
            "INQUIRY_BATCH",
            "receive",
            combined=True,
            received_date=self.today,
            warehouse_date=self.today,
            warehouse_number=f"WH-{self.number}",
            stone_number="D9801",
            items=[{"line_id": line, "received": quantity, "weight": quantity}],
            receipt_returns={line: {"quantity": "0", "pricing_quantity": quantity}},
        )
        self.process(
            "diamond",
            "fulfilment",
            "INQUIRY_BATCH",
            "confirm-batch",
            date=self.today,
            verified=True,
        )
        self.act(
            "fulfil-close-deliveries", "diamond", resource_id=purchase, confirmed=True
        )
        if stop == "billing":
            return
        source = self.view("diamond")["inquiry"]["billing"]["balances"][0]
        self.process(
            "diamond",
            "billing",
            "BUYER_SETTLEMENT",
            "submit-invoice",
            verified=True,
            paper_numbers_only=True,
            supplier=source["supplier_key"],
            currency=source["currency"],
            number=f"INV-{self.number}",
            receipt_number=f"RC-{self.number}",
        )
        root = self.resource("diamond", "billing", "INQUIRY_BILLING")
        self.act(
            "billing-finish-check",
            "diamond",
            resource_id=root["id"],
            verified=True,
            remarks="Demo invoice and goods received",
        )


def material(category, stone, shape, size, quantity, unit="CT"):
    return {
        "category": category,
        "stone_type": stone,
        "shape": shape,
        "size": size,
        "quantity": str(quantity),
        "unit": unit,
        "description": f"{shape} · {size}",
        "due_date": (date.today() + timedelta(days=14)).isoformat(),
        **({"diamond_origin": "NATURAL"} if category == "DIAMOND" else {}),
    }


def create_examples(api):
    for supplier in SUPPLIERS:
        api.post("admin", "supplier-directory", name=supplier)
    ruby = material("GEMSTONE", "红宝石", "椭圆形", "5 × 3 mm", 8)
    sapphire = material("GEMSTONE", "蓝宝石", "水滴形", "6 × 4 mm", 12)
    pearl = material("PEARL", "淡水珍珠", "正圆", "7 mm", 36, "PCS")
    crystal = material("CRYSTAL", "白水晶", "圆珠", "4 mm", 60, "PCS")
    Inquiry(api, 1, "春庭 · 红宝石戒指", [ruby], ["HK"])
    Inquiry(api, 2, "映月 · 珍珠耳坠", [pearl], ["LF", "HK"], "py").act("submit")
    Inquiry(
        api, 3, "缠枝 · 蓝宝石胸针", [sapphire, ruby], ["LF", "PY", "GEM_FACTORY"]
    ).act("submit")
    Inquiry(api, 4, "流光 · 水晶手链", [crystal], ["LF"], "py").act("submit")
    stock = Inquiry(api, 5, "如意 · 红宝石吊坠", [ruby], ["PY"])
    stock.act("submit")
    stock.reply("PY", available=True)
    offer = stock.view("requester")["inquiry"]["offers"][0]
    stock.act(
        "adopt",
        allocations=[{"offer_id": offer["id"], "quantity": offer["quantity"]}],
        remarks="Stock matches the sample",
    )
    stock.act("close", remarks="Supplied from existing stock")
    for number, (title, shape, stop) in enumerate(
        [
            ("星河 · 钻石项链", "圆形", "pricing"),
            ("玉兰 · 钻石胸针", "梨形", "A"),
            ("双喜 · 婚戒配钻", "公主方", "B"),
            ("祥云 · 钻石手镯", "椭圆形", "delivery"),
            ("金桂 · 钻石耳钉", "圆形", "billing"),
            ("花窗 · 钻石吊坠", "祖母绿形", "closed"),
        ],
        6,
    ):
        diamond = material("DIAMOND", "钻石", shape, "3 mm", number - 3)
        Inquiry(api, number, title, [diamond], ["LF", "PY", "HK"]).stage_purchase(stop)
