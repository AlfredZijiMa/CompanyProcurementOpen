"""Human-readable, snapshot-aware presentation of the inquiry archive.

This module never changes the business records or renders raw event payloads.
"""

from .stone_units import normalize_unit

from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo

from ..extensions import db
from ..models import User
from ..models.prd_v1 import WorkEvent, WorkResource
from .prd_v1 import rows

ROOMS = {
    "LF": "嵐楓石房",
    "PY": "璞雲石房",
    "GEM_FACTORY": "寶石廠石房",
    "HK": "香港石房",
}
RESULTS = {
    "NONE": "不具備",
    "HAVE": "舊版有貨回覆（待補明細）",
    "AVAILABLE": "可直接用",
    "REWORK": "可改造",
    "MIXED": "可直接用＋可改造",
}
STATES = {
    "DRAFT": "草稿",
    "WITHDRAWN": "已撤回",
    "INQUIRY": "石房查詢中",
    "INQUIRY_REPLIED": "待發起人確認配石",
    "INQUIRY_READY_TO_CLOSE": "需求已覆蓋，待結案",
    "INQUIRY_TO_PURCHASE": "仍有缺口，待採購",
    "INTERNAL_REVIEW": "具名找料／內調核對中",
    "CLOSED_STOCK": "可用／可改造配石完成結案",
}
ACTIONS = {
    "INTERNAL_START": "按石種派發具名找料",
    "INTERNAL_CHECK": "指定負責人核對石料",
    "INTERNAL_SHIP": "登記內部發料與運輸",
    "INTERNAL_RECEIVE": "發起人核對實收並合併可用量",
    "INTERNAL_PURCHASE_REQUEST": "為剩餘缺口建立採購申請草稿",
    "INTERNAL_CANCEL": "取消未發料的具名派單",
    "INQUIRY_SAVE": "保存查詢工單",
    "INQUIRY_SUBMIT": "正式提交並派發查詢",
    "INQUIRY_REPLY": "石房回覆查詢結果",
    "INQUIRY_REPLY_SUPPLEMENT": "石房補充可用石料明細",
    "INQUIRY_REPLY_WITHDRAW": "石房撤回查詢回覆",
    "INQUIRY_ADOPT": "發起人確認配石採用方案",
    "INQUIRY_CLOSE": "確認非外購結案",
    "INQUIRY_WITHDRAW": "撤回查詢工單",
    "INQUIRY_REMIND": "發送催單通知",
    "INQUIRY_DELETE": "刪除工單（保留歷史）",
}
ACTIONS.update(
    {
        "INQUIRY_CLAIM_START": "認領石房查詢任務",
        "INQUIRY_CLAIM_SAVE": "暫存石房查詢草稿",
        "INQUIRY_CLAIM_RELEASE": "保存並釋放給本石房同事",
        "INQUIRY_CLAIM_TRANSFER": "保存並轉派同一石房處理人",
        "INQUIRY_CLAIM_EXPIRED": "原處理資格逾時或授權失效",
        "INQUIRY_CLAIM_COMPLETE": "完成石房處理並解除鎖定",
        "INQUIRY_CLAIM_CANCEL": "取消石房任務認領",
        "INQUIRY_CLAIM_ADMIN_RELEASE": "管理員解除任務認領",
    }
)
ACTIONS.update(
    {
        "INTERNAL_CHECK_START": "指定負責人開始核對",
        "INTERNAL_RECEIVE_START": "接收方開始實收核對",
        "INTERNAL_SHIP_RECALL": "撤回尚未開始實收的發料",
        "INTERNAL_CANCEL": "撤回尚未開始處理的具名派單",
    }
)
ACTIONS["INTERNAL_CHECK_DRAFT"] = "暫存具名核對草稿（尚未正式回覆）"
ACTIONS["INTERNAL_CHECK_RETURN"] = "返回修改具名核對結果（原結果撤回）"
ACTIONS.update(
    {
        "INTERNAL_TRACKING": "補登內調快遞單號",
        "INTERNAL_COMPLETE": "發料人確認驗收並辦結交收",
    }
)
ACTIONS["INQUIRY_ADOPT_START"] = "發起人開始配石確認"
ACTIONS["WORK_ORDER_ARCHIVE"] = "發起人歸檔工單（所有相關人同步分類）"
ACTIONS["WORK_ORDER_UNARCHIVE"] = "發起人取消歸檔（保留業務結案狀態）"
ACTIONS.update(
    {
        "EXTERNAL_START": "發起人派發外購申請簽回",
        "EXTERNAL_SIGN": "石房確認外購申購明細",
        "EXTERNAL_REMIND": "催回外購申請簽回",
        "EXTERNAL_SUBMIT": "發起人提交外購申請並按石種派買手",
        "EXTERNAL_RECALL": "撤回尚未簽回的外購申請",
        "INQUIRY_REVISE": "撤回需求並建立新一輪查詢",
        "INQUIRY_DISCARD": "發起人確認廢單作廢",
    }
)
STATES.update(
    {
        "EXTERNAL_SIGNING": "外購申請待石房簽回",
        "EXTERNAL_RETURNED": "外購申請簽回退回",
        "EXTERNAL_READY": "簽回完成，待發起人提交",
        "QUOTATION_READY": "申購已提交，待詢價",
        "REVISION_DRAFT": "需求修訂草稿",
    }
)
STATES.update(
    {
        "QUOTING": "銷售定價／詢價比較中",
        "QUOTATION_REVIEW": "詢價已回交，待原申請人核對",
        "PRE_APPROVAL_READY": "價格已核對，待打印送審批主管審批",
    }
)
ACTIONS.update(
    {
        "QUOTATION_START": "指定經辦開始詢價",
        "QUOTATION_SALES": "經辦再次確認銷售賣價",
        "QUOTATION_QUOTE": "記錄供應商報價",
        "QUOTATION_SELECT": "確認品質、比較選商及計算廠價",
        "QUOTATION_DRAFT": "暫存詢價草稿（未簽認）",
        "QUOTATION_RETURN": "經辦完成全部價格並回交原申請人",
        "QUOTATION_CONFIRM": "原申請人核對詢價資料，準備打印送審",
        "QUOTATION_RECALL_RETURN": "買手撤回本人詢價回交",
        "QUOTATION_REOPEN": "原申請人退回詢價資料修正",
        "QUOTATION_REMIND": "催回指定經辦詢價資料",
    }
)


STATES.update(
    {
        "APPROVAL_IN_PROGRESS": "審批主管審批／老闆最終確認中",
        "APPROVAL_RETURNED": "審批退回待修訂",
        "PURCHASE_AUTHORIZED": "兩級批准完成，可進入正式採購",
    }
)
STATES.update(
    {
        "PURCHASING": "正式購買／待送貨",
        "GOODS_PROCESSING": "收貨／選石／退貨處理中",
        "STEP6_COMPLETE": "交收已核對，待開票",
    }
)
STATES.update(
    {
        "INVOICE_PROCESSING": "發票收件／核對中",
        "INVOICE_HK_REVIEW": "香港現場核對／確認",
        "INVOICE_HK_REWORK": "香港退回修正",
        "CLOSED_PURCHASE": "外購工單已關閉",
    }
)
ACTIONS.update(
    {
        "BILLING_" + k.upper().replace("-", "_"): v
        for k, v in {
            "initialize": "開始開票與關單",
            "claim": "認領發票／關單節點",
            "draft": "保存發票草稿",
            "release": "保存並釋放處理權",
            "notify": "通知供應商按留用量開票",
            "receive": "收票员 職責登記收票",
            "transfer": "核票员 職責確認帶廠交接",
            "register": "登記發票明細與批次分攤",
            "verify": "工廠核對發票",
            "hk-review": "香港現場核對",
            "correct-hk": "工廠修正後重送香港",
            "close": "香港最終確認關單",
            "remind": "催辦發票／關單",
            "void": "作廢未確認發票，保留歷史",
        }.items()
    }
)
ACTIONS.update(
    {
        "FULFIL_CLAIM": "認領採購交收節點",
        "FULFIL_DRAFT": "暫存交收草稿",
        "FULFIL_RELEASE": "保存草稿並釋放處理權",
        "FULFIL_PURCHASE": "確認正式購買",
        "FULFIL_DISPATCH": "登記送貨並通知石房",
        "FULFIL_RECEIVE": "石房確認實收數量重量",
        "FULFIL_RECONCILE": "採購人確認收貨差異",
        "FULFIL_IDENTIFY": "登記送貨單上石號",
        "FULFIL_WAREHOUSE": "石房確認入倉單",
        "FULFIL_SELECT": "石房確認本批選石結果",
        "FULFIL_RETURN": "安排同批退石",
        "FULFIL_RETURN_CONFIRM": "確認供應商收到全部退石",
        "FULFIL_NO_RETURN": "通知供應商全數留用",
        "FULFIL_SETTLE": "石房核對實際留用量",
        "FULFIL_RECALL_STAGE": "撤回本人交收提交",
        "FULFIL_RECALL": "撤回未開始驗收的送貨登記",
        "FULFIL_REMIND": "催辦採購交收節點",
    }
)
ACTIONS.update(
    {
        "APPROVAL_SUBMIT": "經辦提交審批文件",
        "APPROVAL_START": "指定審批人開始核對",
        "APPROVAL_DECISION": "具名整單審批確認",
        "APPROVAL_REVISE": "經辦開啟修訂並重新核價送審",
        "APPROVAL_REMIND": "催回指定人審批",
        "APPROVAL_RECALL": "撤回尚未開始處理的送審文件",
    }
)


def instant(value):
    if not value:
        return None
    try:
        value = datetime.fromisoformat(value) if isinstance(value, str) else value
        return (
            value.replace(tzinfo=timezone.utc)
            if value.tzinfo is None
            else value.astimezone(timezone.utc)
        )
    except (ValueError, AttributeError, TypeError):
        return None


def hk(value):
    value = instant(value)
    return (
        value.astimezone(ZoneInfo("Asia/Hong_Kong")).strftime("%Y-%m-%d %H:%M:%S HKT")
        if value
        else "時間未記錄"
    )


def room(value):
    return ROOMS.get(value, "未記錄石房")


def quantity(value, unit=""):
    if value is None:
        return "未記錄數量"
    try:
        value = (
            format(Decimal(str(value)), "f").rstrip("0").rstrip(".")
            if "." in str(value)
            else str(value)
        )
    except InvalidOperation:
        value = "未記錄"
    return f"{value} {normalize_unit(unit)}".strip()


def item_text(snapshot):
    if not snapshot:
        return "歷史石料（當時明細快照未記錄）"
    data = snapshot.get("data") or {}
    parts = [snapshot.get("stone_type") or "未記錄石種", snapshot.get("description")]
    parts += [data.get(k) for k in ["shape", "size", "grade", "specification"]]
    if data.get("request_note"):
        parts.append("原表申請備註：" + data["request_note"])
    parts += [
        title + "：" + str(data[k])
        for k, title in [
            ("customer", "客名"),
            ("order_reference", "柯打NO"),
            ("style", "款號"),
            ("order_date", "開單期"),
            ("due_date", "交貨期"),
        ]
        if data.get(k)
    ]
    if snapshot.get("quantity") is not None:
        parts.append("需求 " + quantity(snapshot["quantity"], snapshot.get("unit", "")))
    return " · ".join(str(p) for p in parts if p)


def offer_text(offer):
    text = f"{RESULTS.get(offer.get('kind'), '用途待確認')}｜來源：{offer.get('source_reference') or '未記錄'}｜{offer.get('stone_type') or '未記錄石種'}"
    specs = "／".join(
        str(offer[k])
        for k in ["description", "shape", "size", "grade", "specification"]
        if offer.get(k)
    )
    if specs:
        text += " · " + specs
    text += "；確認可供 " + quantity(offer.get("quantity"), offer.get("unit", ""))
    if offer.get("kind") == "REWORK":
        text += f"；投入原料 {quantity(offer.get('input_quantity'), offer.get('input_unit', ''))}；改造方法：{offer.get('rework_plan') or '未記錄'}；產出規格：{offer.get('target_specification') or '未記錄'}"
    return text


def presentation(order):
    """Produce display-only rows; never use current fields as old snapshots."""
    from . import inquiries

    resources = rows(WorkResource, order_id=order.id, kind="INQUIRY_REPLY")
    events = sorted(
        rows(WorkEvent, order_id=order.id), key=lambda e: (instant(e.at), e.id)
    )
    names = {}

    def actor(uid):
        if uid not in names:
            user = db.session.get(User, uid)
            names[uid] = user.display_name if user else "歷史帳號（已移除）"
        return names[uid]

    history = []
    offer_map = {}
    for reply in resources:
        data = reply.data or {}
        snapshot = data.get("item_snapshot") or {}
        for offer in data.get("offers", []):
            offer_map[offer["id"]] = (offer, snapshot, data.get("room"))
        state = (
            "本輪沿用未變更需求的原確認（保留原操作人及時間）"
            if data.get("carried_from") and data.get("round") == order.data.get("round")
            else "已撤回（不計入可用量，待重新檢查）"
            if reply.status == "WITHDRAWN"
            else "已由補充回覆取代（僅供歷史追溯）"
            if reply.status == "SUPERSEDED"
            else (
                "本輪回覆"
                if data.get("round") == order.data.get("round")
                else "前輪歷史（不計入本輪）"
            )
        )
        history.append(
            {
                "round": data.get("round"),
                "room": room(data.get("room")),
                "actor": actor(reply.actor_id),
                "at": hk(data.get("replied_at")),
                "state": state,
                "item": item_text(snapshot),
                "result": RESULTS.get(data.get("result"), "查詢結果待確認"),
                "offers": [offer_text(o) for o in data.get("offers", [])],
                "comment": data.get("comment") or "無",
                "order_comment": data.get("order_comment") or "無",
            }
        )

    timeline, access = [], {}
    from .private_supplier_quotes import redact

    for event in events:
        # Project before formatting structured snapshots into irreversible text.
        data = redact(event.data or {})
        if event.action not in ACTIONS:
            title = {"READ": "查閱工單", "INQUIRY_EXPORT": "下載／列印流轉存單"}.get(
                event.action, "其他系統存取紀錄"
            )
            key = (event.actor_id, title)
            if key not in access:
                access[key] = {
                    "actor": actor(event.actor_id),
                    "title": title,
                    "count": 0,
                    "first": hk(event.at),
                    "last": hk(event.at),
                }
            access[key]["count"] += 1
            access[key]["last"] = hk(event.at)
            continue
        details = []
        if event.action == "FULFIL_PURCHASE" and data.get("purchase_date"):
            details.append("實際作業日期：" + data["purchase_date"])
        if event.action.startswith("QUOTATION_"):
            if data.get("item"):
                details.append(item_text(data["item"]))
            if data.get("sales_provider"):
                details.append("銷售提供人：" + data["sales_provider"])
            if data.get("price") is not None:
                details.append(
                    (
                        "銷售賣價："
                        if event.action == "QUOTATION_SALES"
                        else "供應商買價："
                    )
                    + str(data["price"])
                    + " "
                    + str(data.get("currency", ""))
                    + "／"
                    + str(data.get("unit", ""))
                )
            if data.get("supplier_name"):
                details.append("供應商：" + data["supplier_name"])
            if data.get("reference"):
                details.append("溝通記錄參考：" + data["reference"])
            if data.get("factory_price"):
                details.append(
                    "確認廠價："
                    + data["factory_price"]
                    + " "
                    + data["factory_currency"]
                    + "（買價÷"
                    + data["coefficient"]
                    + "；係數版本"
                    + str(data["coefficient_version"])
                    + "）"
                )
                if data.get("factory_price_adjusted"):
                    details.append("廠價調整說明：" + data["factory_price_reason"])
            for key, title in [
                ("quality_assessment", "品質核對"),
                ("selection_reason", "選商理由"),
                ("comparison_basis", "比較依據"),
                ("few_quote_reason", "少於三間供應商說明"),
            ]:
                if data.get(key):
                    details.append(title + "：" + data[key])
            if data.get("snapshot_hash"):
                details.append("本次回交快照指紋：" + data["snapshot_hash"])
            selected = data.get("quote_snapshot", {}).get("data", {})
            if selected:
                details.append(
                    "選定供應商："
                    + selected.get("supplier_name", "")
                    + "；買價 "
                    + str(selected.get("price", ""))
                    + " "
                    + selected.get("currency", "")
                    + "／"
                    + selected.get("unit", "")
                )
            if event.action == "QUOTATION_RETURN":
                for row in data.get("snapshot", {}).get("lines", []):
                    choice = row["choice"]
                    quote = choice["quote_snapshot"]["data"]
                    details.append(
                        item_text(row["item"])
                        + "；本次外購 "
                        + quantity(row["quantity"], row["item"].get("unit", ""))
                        + "；選定供應商 "
                        + quote["supplier_name"]
                        + "；買價 "
                        + quote["price"]
                        + " "
                        + quote["currency"]
                        + "；廠價 "
                        + choice["factory_price"]
                        + " "
                        + choice["factory_currency"]
                    )
            if event.action == "QUOTATION_CONFIRM":
                details.append(
                    "僅完成發起人資料核對；審批主管審批／老闆最終確認尚未完成，不得正式購買。"
                )
        if event.action in {"INQUIRY_SAVE", "INQUIRY_SUBMIT"}:
            selected = data.get("rooms", data.get("query_rooms", []))
            details.append(
                (
                    "正式派發至："
                    if event.action == "INQUIRY_SUBMIT"
                    else "預定查詢石房："
                )
                + "、".join(room(r) for r in selected)
            )
            snapshots = data.get("items", [])
            if snapshots:
                details.extend(item_text(s) for s in snapshots)
            else:
                details.append(
                    f"保存 {len(data.get('item_ids', []))} 條石料；舊紀錄未保存當時欄位快照，請參閱後續提交或回覆明細。"
                )
            if data.get("comment"):
                details.append("工單說明：" + data["comment"])
            details.extend(
                "Excel資料帶入：" + source["filename"] + "（以工單內容為準）"
                for source in data.get("excel_imports", [])
            )
        elif event.action in {"INQUIRY_REPLY", "INQUIRY_REPLY_SUPPLEMENT"}:
            details.append(room(data.get("room")) + "完成逐項查詢並返回發起人。")
            # Resources are immutable. Select the latest per item *at this event*,
            # not the latest current reply, so supplementation never rewrites history.
            matching = {}
            for reply in resources:
                rd = reply.data or {}
                at = instant(rd.get("replied_at") or reply.created_at)
                if (
                    rd.get("round") == data.get("round")
                    and rd.get("room") == data.get("room")
                    and reply.actor_id == event.actor_id
                    and at
                    and at <= instant(event.at)
                ):
                    previous = matching.get(reply.line_id)
                    if not previous or at > instant(
                        previous.data.get("replied_at") or previous.created_at
                    ):
                        matching[reply.line_id] = reply
            for reply in matching.values():
                rd = reply.data
                details.append(
                    item_text(rd.get("item_snapshot"))
                    + "；結果："
                    + RESULTS.get(rd.get("result"), "待確認")
                )
                details.extend(offer_text(o) for o in rd.get("offers", []))
                if rd.get("comment"):
                    details.append("石料備註：" + rd["comment"])
            comments = list(
                dict.fromkeys(
                    r.data.get("order_comment")
                    for r in matching.values()
                    if r.data.get("order_comment")
                )
            )
            details.extend("整單備註：" + c for c in comments)
            if not matching:
                details.append("此舊事件未能對應完整石料快照，請參閱歷次石房回覆。")
        elif event.action == "INTERNAL_START":
            for case in data.get("cases", []):
                cd = case["data"]
                details.append(
                    ("晶石" if cd["branch"] == "CRYSTAL" else "鑽石／寶石／半寶石")
                    + "；負責人："
                    + actor(cd["assignee_id"])
                )
                for item in cd.get("items", []):
                    details.append(
                        item_text(item)
                        + "；本次待補 "
                        + quantity(cd["gaps"].get(item["id"]), item.get("unit", ""))
                    )
        elif event.action == "INTERNAL_CHECK":
            for item in data.get("items", []):
                record = next(
                    (
                        r
                        for r in rows(
                            WorkResource, order_id=order.id, kind="INTERNAL_REPLY"
                        )
                        if r.line_id == item["line_id"]
                        and r.data.get("case_id") == data.get("case_id")
                    ),
                    None,
                )
                details.append(
                    item_text(record.data.get("item_snapshot") if record else None)
                    + "；結果："
                    + RESULTS.get(item["result"], "待確認")
                )
                for offer in item.get("offers", []):
                    details.append(
                        offer_text(offer)
                        + "；供料石房："
                        + room(offer.get("supply_room"))
                        + "；重量 "
                        + quantity(offer.get("weight"), offer.get("weight_unit", ""))
                    )
        elif event.action == "INTERNAL_SHIP":
            details.extend(
                [
                    "送貨單：" + data.get("delivery_number", "—"),
                    "運輸／交接：" + data.get("transport_reference", "—"),
                ]
            )
            details.append("快遞單號：" + data.get("tracking_number", "舊記錄未登記"))
            if data.get("process_number"):
                details.append("晶石加工單：" + data["process_number"])
            for item in data.get("items", []):
                details.append(item_text(item.get("item_snapshot")))
                details.extend(offer_text(offer) for offer in item.get("offers", []))
        elif event.action == "INTERNAL_RECEIVE":
            for receipt in data.get("receipts", []):
                details.append(
                    receipt.get("stone_type", "石料")
                    + "；來源："
                    + receipt["source_reference"]
                    + "；實收符合需求量 "
                    + quantity(receipt["quantity"], receipt.get("unit", ""))
                    + "；實收重量 "
                    + quantity(receipt["weight"], receipt["weight_unit"])
                    + ("；已完成改造" if receipt.get("rework_completed") else "")
                )
            details.append(
                "驗收結果已記錄，待發料人確認辦結後才合併可用量。"
                if data.get("awaiting_shipper_confirmation")
                else "實收可用量已與 Step 1 採用量合併計算；不重複確認採用。"
            )
        elif event.action == "INTERNAL_TRACKING":
            details.append("快遞單號：" + data.get("tracking_number", "—"))
        elif event.action == "INTERNAL_COMPLETE":
            for receipt in data.get("receipts", []):
                details.append(
                    str(receipt.get("source_reference", "—"))
                    + "；驗收可用量 "
                    + quantity(receipt.get("quantity"), receipt.get("unit", ""))
                    + "；重量 "
                    + quantity(receipt.get("weight"), receipt.get("weight_unit", ""))
                )
            details.append("發料人已確認，交收辦結並合併需求覆蓋。")
        elif event.action == "INTERNAL_PURCHASE_REQUEST":
            details.append("僅建立採購申請草稿，未直接下單或批准。")
            resource = db.session.get(WorkResource, data.get("request_id"))
            for item in resource.data.get("items", []) if resource else []:
                details.append(
                    item_text(item)
                    + "；剩餘缺口 "
                    + quantity(
                        data.get("quantities", {}).get(item["id"]), item.get("unit", "")
                    )
                )
        elif event.action == "INTERNAL_CANCEL":
            details.append("未發料派單已取消，恢復石房查詢調整；歷史檢查記錄保留。")
        elif event.action == "INQUIRY_ADOPT":
            for allocation in data.get("allocations", []):
                candidate = offer_map.get(allocation.get("offer_id"))
                if candidate:
                    offer, snapshot, source_room = candidate
                    details.append(
                        f"{item_text(snapshot)}；採用 {quantity(allocation.get('quantity'), offer.get('unit', ''))}；{room(source_room)}／{offer.get('source_reference')}／{RESULTS.get(offer.get('kind'), '用途待確認')}"
                    )
                else:
                    details.append(
                        "採用歷史候選石料，數量 "
                        + quantity(allocation.get("quantity"))
                        + "（來源快照未記錄）"
                    )
            if not data.get("allocations"):
                details.append("已清除本輪採用方案，需求缺口重新計算。")
        elif event.action == "INQUIRY_CLOSE":
            details.append(
                "全部需求已由確認採用的可直接用／可改造石料覆蓋，完成非外購結案；其餘查詢待辦停止。"
            )
            # The order is immutable after closure; these names are safe to use.
            current = {line.id: line for line in inquiries.lines(order)}
            for state in data.get("coverage", []):
                line = current.get(state.get("line_id"))
                details.append(
                    f"{line.stone_type if line else '歷史石料'}：已採用 {quantity(state.get('confirmed_quantity'), line.unit if line else '')}；待採購缺口 {quantity(state.get('gap'), line.unit if line else '')}"
                )
        elif event.action == "INQUIRY_REPLY_WITHDRAW":
            details.append(
                room(data.get("room"))
                + "已撤回本石房回覆並回到待檢查；原回覆留存歷史，不再計入可用量。其他石房回覆不變。"
            )
            details.append(
                "取消本石房相關採用記錄 "
                + str(len(data.get("cancelled_adoption_ids", [])))
                + " 條，需求缺口已重新計算，待本石房重新回覆。"
            )
        elif event.action == "INQUIRY_WITHDRAW":
            details.append(
                "工單已停止派發，接收石房不再可見；未完成待辦停止。重新提交後另起查詢輪次。"
            )
        elif event.action == "INQUIRY_REMIND":
            details.append(
                "已向"
                + room(data.get("room"))
                + "發送催單通知，提醒處理尚未回覆的石料需求。"
            )
        elif event.action == "INQUIRY_DELETE":
            details.append(
                "工單已從工單池移除，待辦停止、通知停用；原資料及稽核歷史保留。"
            )
        if event.action.startswith("EXTERNAL_"):
            if data.get("room"):
                details.append("簽回石房：" + room(data["room"]))
            if data.get("decision"):
                details.append(
                    "簽回結果："
                    + (
                        "已核對確認"
                        if data["decision"] == "CONFIRMED"
                        else "退回重新核對"
                    )
                )
            if data.get("item"):
                details.append(
                    item_text(data["item"])
                    + "；外購缺口 "
                    + quantity(data["item"].get("gap"), data["item"].get("unit", ""))
                )
            for item in data.get("items", []):
                details.append(
                    item_text(item)
                    + "；外購缺口 "
                    + quantity(item.get("gap"), item.get("unit", ""))
                )
        if event.action == "INQUIRY_REVISE":
            details.append(
                "上一輪核查快照保留；新增或變更的需求須重新派發確認，不沿用上一輪採用量。"
            )
        if event.action.startswith("INQUIRY_CLAIM_"):
            details.append("處理石房：" + room(data.get("room")))
            if data.get("handler"):
                details.append("處理人：" + data["handler"])
            if data.get("previous_handler"):
                details.append("交出人：" + data["previous_handler"])
            if data.get("expires_at"):
                details.append("本次鎖定期限：" + hk(data["expires_at"]))
            if "item_count" in data:
                details.append(
                    "暫存石料項目："
                    + str(data["item_count"])
                    + " 項；未作正式回覆、不抵扣需求。"
                )
            if data.get("reason"):
                details.append(data["reason"])
        if event.action.startswith("APPROVAL_"):
            if data.get("stage"):
                details.append(
                    "審批階段："
                    + (
                        data.get("approval_label")
                        or ("老闆預審" if data["stage"] == "A" else "審批主管審批")
                    )
                )
            if data.get("document_number"):
                details.append("文件編號：" + data["document_number"])
            if data.get("decision"):
                details.append(
                    "整單結果："
                    + (
                        "批准"
                        if data["decision"] == "APPROVED"
                        else "退回修訂，重新完成兩級審批"
                    )
                )
            if data.get("reference"):
                details.append("郵件參考：" + data["reference"])
        if data.get("remarks"):
            details.append("操作說明：" + data["remarks"])
        timeline.append(
            {
                "title": "發起人確認驗收並通知發料人"
                if event.action == "INTERNAL_RECEIVE"
                and data.get("awaiting_shipper_confirmation")
                else ACTIONS[event.action],
                "at": hk(event.at),
                "actor": actor(event.actor_id),
                "version": event.version,
                "round": data.get("round"),
                "details": details,
            }
        )
    return {
        "history": history,
        "timeline": timeline,
        "access": list(access.values()),
        "status_name": STATES.get(order.status, "狀態待確認"),
        "room_name": room,
        "line_names": {line.id: line.stone_type for line in inquiries.lines(order)},
    }
