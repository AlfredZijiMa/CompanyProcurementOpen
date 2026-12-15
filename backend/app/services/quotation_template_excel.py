"""Protected supplier-quotation entry on the original factory order form."""

from .stone_units import same_unit

from copy import copy, deepcopy
from io import BytesIO
import re
from flask import current_app
from itsdangerous import URLSafeSerializer, BadSignature
from openpyxl.cell.cell import MergedCell
from openpyxl.styles import Font, PatternFill, Alignment, Protection
from .demo_sheet import stage_sheet
from . import inquiry_quotations as quotes
from .prd_v1 import fail

FIELDS = {
    "supplier_name": "供應商",
    "price": "單價",
    "currency": "幣種",
    "unit": "計價單位",
    "quotation_date": "報價日期",
    "channel": "詢價渠道",
    "reference": "溝通參考",
    "contact": "聯絡方式",
    "valid_until": "有效期至",
    "delivery_terms": "交期條件",
    "remarks": "備註",
}
REQUIRED = {
    "supplier_name",
    "price",
    "currency",
    "unit",
    "quotation_date",
    "channel",
    "reference",
}


def signer():
    return URLSafeSerializer(
        current_app.config["SECRET_KEY"], salt="quotation-original-v1"
    )


def entry(row, unit):
    return "\n".join(
        label
        + ": "
        + str(
            row.get(key)
            or (
                unit
                if key == "unit"
                else "HKD"
                if key == "currency"
                else "【必填】"
                if key in REQUIRED
                else "【選填】"
            )
        )
        for key, label in FIELDS.items()
    )


def unmerge_area(ws, left, top, right, bottom):
    """Remove every intersecting range, including ranges crossing the new block."""
    for merged in list(ws.merged_cells):
        if not (
            merged.max_col < left
            or merged.min_col > right
            or merged.max_row < top
            or merged.min_row > bottom
        ):
            ws.unmerge_cells(str(merged))


def fill_check_history(ws, order, line, kind):
    from ..extensions import db
    from ..models import User
    from ..models.prd_v1 import WorkResource
    from .prd_v1 import rows
    from .inquiry_archive import hk, offer_text, RESULTS
    from .room_template_excel import coordinates

    records = [
        r
        for r in rows(WorkResource, order_id=order.id)
        if r.line_id == line.id and r.kind in {"INQUIRY_REPLY", "INTERNAL_REPLY"}
    ]
    records.sort(
        key=lambda r: (
            str(r.data.get("replied_at") or r.data.get("checked_at") or ""),
            r.id,
        )
    )
    room_indexes = {}
    named = []
    for record in records:
        d = record.data
        person = db.session.get(User, record.actor_id)
        state = (
            "已撤回"
            if record.status == "WITHDRAWN"
            else "已取代（歷史）"
            if record.status == "SUPERSEDED"
            else "本輪已確認"
            if d.get("round") == order.data.get("round")
            else "前輪歷史"
        )
        result = RESULTS.get(d.get("result"), str(d.get("result") or "未記錄"))
        parts = [
            f"{person.display_name if person else '歷史帳號'} · {hk(d.get('replied_at') or d.get('checked_at'))}",
            f"第{d.get('round', '—')}輪 · {state} · {result}",
        ]
        parts.extend(offer_text(o) for o in d.get("offers", []))
        parts.extend(str(d[k]) for k in ("comment", "order_comment") if d.get(k))
        detail = "\n".join(parts)
        room = d.get("room")
        if record.kind == "INTERNAL_REPLY":
            named.append(detail)
            continue
        if room not in {"LF", "PY", "HK", "GEM_FACTORY"}:
            continue
        index = room_indexes.get(room, 0)
        room_indexes[room] = index + 1
        r, sc, dc = coordinates(kind, room, index)
        # Extend room detail merges for additional historical rows as needed.
        end = (
            {"GEM_FACTORY": 13, "LF": 18, "PY": 23, "HK": 27}
            if kind in {"CRYSTAL", "DIAMOND"}
            else {"GEM_FACTORY": 14, "LF": 20, "PY": 24, "HK": 28}
        )[room]
        unmerge_area(ws, dc, r, end, r)
        ws.merge_cells(start_row=r, end_row=r, start_column=dc, end_column=end)
        ws.cell(r, sc, result).alignment = Alignment(wrap_text=True, vertical="top")
        ws.cell(r, dc, detail).alignment = Alignment(wrap_text=True, vertical="top")
        ws.row_dimensions[r].height = min(
            409, max(ws.row_dimensions[r].height or 0, 120, len(parts) * 22)
        )
    first = max(
        32,
        (20 if kind == "CRYSTAL" else 19) + max(room_indexes.values(), default=0) + 2,
    )
    if named:
        for r, detail in enumerate(["具名核查歷史（唯讀）"] + named, first):
            unmerge_area(ws, 2, r, 29, r)
            ws.merge_cells(start_row=r, end_row=r, start_column=2, end_column=29)
            ws.cell(r, 2, detail).alignment = Alignment(wrap_text=True, vertical="top")
            ws.row_dimensions[r].height = (
                30 if r == first else min(409, max(100, (detail.count("\n") + 1) * 22))
            )
    ws.print_area = f"A1:AD{max(30, first + len(named))}"


def workbook(order, user, args, values):
    from .stage_excel import metadata, scalar

    packet = quotes.packet_for(order, user, args)
    line = quotes.line_for(order, packet, args)
    combined = args.get("stage") == "pricing-bundle"
    kind = line.category
    saved = [
        q
        for q in quotes.records(order, packet, "QUOTE", line.id)
        if q.status == "RECORDED"
    ]
    saved.sort(key=lambda q: q.data.get("position", 999))
    rows = values.get("quotes", [{"id": q.id, **q.data} for q in saved])
    if (
        not isinstance(rows, list)
        or len(rows) > 100
        or any(not isinstance(row, dict) for row in rows)
    ):
        fail("報價列表最多100行")
    active = {q.id for q in saved}
    seen = set()
    for row in rows:
        if row.get("id"):
            if row["id"] not in active or row["id"] in seen:
                fail("報價ID重複或不屬於本項有效報價")
            seen.add(row["id"])
    wb = stage_sheet(kind)
    base = wb.worksheets[0]
    for other in list(wb.worksheets)[1:]:
        wb.remove(other)
    crystal = kind == "CRYSTAL"
    diamond = kind == "DIAMOND"
    start = 22 if crystal or diamond else 23
    # Retain original headings, logo, dimensions and print layout; remove historic entries.
    for row in base:
        for cell in row:
            if isinstance(cell, MergedCell):
                continue
            if cell.row >= 8 and cell.row not in ({18, 19} if crystal else {17, 18}):
                cell.value = None
            cell.protection = Protection(locked=True)
            font = copy(cell.font)
            font.color = "808080"
            cell.font = font
    for cell in ["C5", "AB5", "AC5"]:
        if not isinstance(base[cell], MergedCell):
            base[cell] = None
    base["C5"] = str(order.data.get("document_date") or "")
    base.cell(
        4 if crystal else 5, 27 if crystal else 29 if diamond else 28, order.number
    )
    data = line.data
    demand = {
        1: "1",
        2: line.stone_type,
        5: data.get("shape", ""),
        7: data.get("size", ""),
        9: data.get("grade", ""),
        10: str(packet.data["quantities"][line.id]) + line.unit,
        12 if diamond else 14: data.get("customer") or order.data.get("customer", ""),
        14 if diamond else 16: data.get("order_reference") or order.source_reference,
        16 if diamond else 18: data.get("style") or order.data.get("style", ""),
        18 if diamond else 20 if crystal else 22: data.get("due_date", ""),
    }
    if not diamond:
        demand[21 if crystal else 20] = data.get("order_date", "")
    for col, value in demand.items():
        base.cell(8, col, scalar(value)).data_type = "s"
    if not crystal:
        base.cell(9, 2, line.description or "").data_type = "s"
    sale = quotes.sales(order, packet, line)
    choice = packet.data.get("choices", {}).get(line.id, {})
    if choice and packet.status == "QUOTATION" and packet.data.get("simple_quotation"):
        choice = quotes.formula_choice(order, choice)

    def price(value, currency):
        return f"{value} {currency}/{line.unit}"

    base.cell(
        8,
        21 if diamond else 12,
        price(sale.data["price"], sale.data["currency"]) if sale else "待填寫銷售價",
    ).data_type = "s"
    if diamond:
        base.cell(
            8,
            20,
            price(choice["factory_price"], choice["factory_currency"])
            if choice
            else "待選商計算",
        )
    for col in [20, 21] if diamond else [12]:
        base.cell(8, col).alignment = Alignment(wrap_text=True, vertical="top")
        font = copy(base.cell(8, col).font)
        font.sz = 9
        base.cell(8, col).font = font
    fill_check_history(base, order, line, kind)
    pages = []
    slots = []
    count = min(100, max(3, len(rows) + 3))
    for page in range((count + 2) // 3):
        ws = base if page == 0 or combined else wb.copy_worksheet(base)
        if page and not combined:
            ws._images = [deepcopy(image) for image in base._images]
        ws.title = "訂購表1" if combined else "訂購表" + str(page + 1)
        top = max(40, ws.max_row + 3) if combined and page else 8
        if top != 8:
            ws.cell(top - 1, 2, "更多供應商報價（同頁填寫）")
            for offset in range(3):
                ws.cell(top - 1, start + offset * 2, f"供應商 {page * 3 + offset + 1}")
        ws.sheet_view.view = "normal"
        ws.protection.sheet = True
        ws.protection.formatRows = False
        for offset in range(3):
            col = start + offset * 2
            unmerge_area(ws, col, top, col + 1, top + 7)
            ws.merge_cells(
                start_row=top, end_row=top + 7, start_column=col, end_column=col + 1
            )
            index = page * 3 + offset
            cell = ws.cell(top, col)
            if index >= count:
                continue
            row = rows[index] if index < len(rows) else {}
            cell.value = entry(row, line.unit)
            cell.data_type = "s"
            cell.protection = Protection(locked=False)
            cell.font = Font(name="Arial", size=10, bold=True, color="A64B00")
            cell.fill = PatternFill("solid", fgColor="FFF8DE")
            cell.alignment = Alignment(wrap_text=True, vertical="top")
            slots.append(
                {
                    "sheet": ws.title,
                    "cell": cell.coordinate,
                    "id": row.get("id", ""),
                    "initial": cell.value,
                    "blank": not bool(row),
                }
            )
        # Spread multiline entry over the original quotation area without adding demand rows.
        for r in range(top, top + 8):
            ws.row_dimensions[r].height = 42
        pages.append(ws)
    sales_slots = []
    if combined:
        from .stage_excel import SALES

        sales_values = values.get("sales", sale.data if sale else {})
        ws = base
        sale_col = 21 if diamond else 12
        cell = ws.cell(8, sale_col)
        cell.value = str(sales_values.get("price") or "")
        cell.data_type = "s"
        cell.protection = Protection(locked=False)
        cell.fill = PatternFill("solid", fgColor="FFF8DE")
        cell.font = Font(color="A64B00", size=11)
        sales_slots.append({"key": "price", "sheet": ws.title, "cell": cell.coordinate})
        for r, (key, label) in enumerate(
            [(k, v) for k, v in SALES.items() if k != "price"], 10
        ):
            unmerge_area(ws, 2, r, start - 1, r)
            ws.merge_cells(start_row=r, end_row=r, start_column=2, end_column=5)
            ws.merge_cells(start_row=r, end_row=r, start_column=6, end_column=start - 1)
            ws.cell(r, 2, label).alignment = Alignment(
                wrap_text=True, vertical="center"
            )
            cell = ws.cell(
                r,
                6,
                str(
                    sales_values.get(key)
                    or (
                        line.unit
                        if key == "unit"
                        else "HKD"
                        if key == "currency"
                        else ""
                    )
                ),
            )
            cell.data_type = "s"
            cell.alignment = Alignment(wrap_text=True, vertical="center")
            cell.protection = Protection(locked=key == "unit")
            if key != "unit":
                cell.fill = PatternFill("solid", fgColor="FFF8DE")
                cell.font = Font(color="A64B00")
                sales_slots.append(
                    {"key": key, "sheet": ws.title, "cell": cell.coordinate}
                )
        wb.active = 0
    base.print_area = f"A1:AD{max(30, base.max_row)}"
    note = wb.create_sheet("報價填寫說明")
    note.column_dimensions["A"].width = 110
    for text in [
        "灰色字體僅供參考無需填寫；以下黃色橙字供應商報價內容需要進行填寫。",
        (
            "沿用原訂購表右側A／B／C供應商區，每格一家；更多報價使用同頁下方黃色格，從上至下及從左至右帶入。"
            if combined
            else "沿用原訂購表右側A／B／C供應商區，每格一家；多家報價按工作表及由左至右次序帶入。新增報價請使用後續訂購表的空白黃色格。"
        ),
        "雙擊黃色格或按F2；每行保留欄名，只修改冒號後內容。日期填YYYY-MM-DD，必填未知內容不會由系統代填。未使用的新增範本保持原樣即可；空白格不會帶入；刪除已有報價請在網頁列表操作後保存。",
        (
            "同頁原訂購表的賣價格填銷售單價，左側黃色格填銷售確認資料，右側填供應商報價；廠價仍待選商計算。"
            if combined
            else "只有右側黃色報價格可修改；需求、賣價、廠價及其他位置均唯讀。不得修改公式、行列、工作表或報價對應資訊。"
        ),
        "已確認賣價："
        + (
            price(sale.data["price"], sale.data["currency"])
            if sale
            else "尚未確認；請填本頁黃色賣價格"
        ),
        "廠價："
        + (
            price(choice["factory_price"], choice["factory_currency"])
            if choice
            else "待選商後按供應商買價 ÷ 工單系數計算；目前未產生廠價。"
        ),
        "廠價與賣價都用於後續詢價核對／審批；匯入不會自動保存、選商或回交，仍須在網頁核對並保存。",
    ]:
        note.append([text])
        note.cell(note.max_row, 1).alignment = Alignment(wrap_text=True, vertical="top")
        note.row_dimensions[note.max_row].height = 44
    if choice and choice.get("factory_price_adjusted"):
        note.append(
            [
                "預設廠價："
                + price(choice["calculated_factory_price"], choice["factory_currency"])
                + "；廠價調整說明："
                + choice["factory_price_reason"]
            ]
        )
        note.cell(note.max_row, 1).alignment = Alignment(wrap_text=True, vertical="top")
        note.row_dimensions[note.max_row].height = 44
    if combined:
        note.append(
            [
                "本次在訂購表1完成黃色賣價格、左側銷售確認資料及右側至少一家供應商報價；上傳核對後一併保存前兩步。下方核查紀錄唯讀，歷史結果不代表當前可用量。"
            ]
        )
    note.protection.sheet = True
    editable = {(slot["sheet"], slot["cell"]) for slot in slots + sales_slots}
    locked = {
        ws.title: {
            c.coordinate: scalar(c.value)
            for row in ws
            for c in row
            if not isinstance(c, MergedCell)
            and (ws.title, c.coordinate) not in editable
            and scalar(c.value) != ""
        }
        for ws in wb
    }
    marker = {
        "context": metadata(
            order, args.get("stage"), [line], packet.id + ":" + line.id
        ),
        "slots": slots,
        "sales_slots": sales_slots,
        "locked": locked,
        "merges": {ws.title: sorted(str(m) for m in ws.merged_cells) for ws in wb},
    }
    meta = wb.create_sheet("_quote_template")
    token = signer().dumps(marker)
    for i in range(0, len(token), 30000):
        meta.append([token[i : i + 30000]])
    meta.sheet_state = "veryHidden"
    output = BytesIO()
    wb.save(output)
    wb.close()
    return output.getvalue()


def parse(wb, order, user, args):
    from .stage_excel import metadata, scalar

    packet = quotes.packet_for(order, user, args)
    line = quotes.line_for(order, packet, args)
    if "_quote_template" not in wb:
        fail("請重新下載原訂購表報價範本")
    try:
        marker = signer().loads(
            "".join(
                str(row[0] or "")
                for row in wb["_quote_template"].iter_rows(values_only=True)
            )
        )
    except (BadSignature, TypeError):
        fail("報價範本對應資訊無效")
    if marker["context"] != metadata(
        order, args.get("stage"), [line], packet.id + ":" + line.id
    ):
        fail("工單、步驟或版本已改變；請重新下載最新表格，勿使用舊檔", 409)
    if set(wb.sheetnames) != set(marker["locked"]) | {"_quote_template"}:
        fail("不可增刪報價範本工作表")
    editable = {
        (s["sheet"], s["cell"]) for s in marker["slots"] + marker.get("sales_slots", [])
    }
    for name, locked in marker["locked"].items():
        ws = wb[name]
        if ws.max_row > 2000 or ws.max_column > 100:
            fail("報價範本不可新增行列")
        if sorted(str(m) for m in ws.merged_cells) != marker["merges"][name]:
            fail("報價範本合併欄位已改變")
        actual = {}
        for row in ws:
            for cell in row:
                if cell.data_type in {"f", "e"}:
                    fail(f"{name} {cell.coordinate}：不接受公式或錯誤值")
                if scalar(cell.value) != "" and (name, cell.coordinate) not in editable:
                    actual[cell.coordinate] = scalar(cell.value)
        if actual != locked:
            fail(name + "：灰色唯讀資料已改變，請只修改黃色報價格")
    entries = []
    preview = []
    aliases = {label: key for key, label in FIELDS.items()}
    aliases.update(
        {
            "供应商": "supplier_name",
            "单价": "price",
            "币种": "currency",
            "计价单位": "unit",
            "报价日期": "quotation_date",
            "询价渠道": "channel",
            "沟通参考": "reference",
            "联络方式": "contact",
            "有效期至": "valid_until",
            "交期条件": "delivery_terms",
            "备注": "remarks",
        }
    )
    for slot in marker["slots"]:
        raw = scalar(wb[slot["sheet"]][slot["cell"]].value).strip()
        if not raw or slot["blank"] and raw == slot["initial"]:
            continue
        row = {k: "" for k in FIELDS}
        seen = set()
        for text in raw.splitlines():
            if not text.strip():
                continue
            parts = re.split("[:：]", text, maxsplit=1)
            key = aliases.get(parts[0].strip())
            if len(parts) != 2 or not key or key in seen:
                fail(f"{slot['sheet']} {slot['cell']}：請每行保留一個正確欄名及冒號")
            seen.add(key)
            value = parts[1].strip()
            row[key] = "" if value in {"【必填】", "【選填】", "【选填】"} else value
        if not same_unit(row["unit"], line.unit):
            fail("計價單位不可變更")
        row["id"] = slot["id"]
        entries.append(row)
        preview.append(
            {
                "sheet": slot["sheet"],
                "row": slot["cell"],
                "values": "；".join(
                    FIELDS[k] + "：" + v for k, v in row.items() if k in FIELDS and v
                ),
            }
        )
    if not entries:
        fail("請至少填寫一筆供應商報價")
    values = {"quotes": entries}
    if args.get("stage") == "pricing-bundle":
        sales_data = {
            "unit": line.unit,
            **{
                slot["key"]: scalar(wb[slot["sheet"]][slot["cell"]].value).strip()
                for slot in marker.get("sales_slots", [])
            },
        }
        quotes.validate_bundle(
            order, user, {**args, "sales": sales_data, "quotes": entries}
        )
        values["sales"] = sales_data
        preview.insert(
            0,
            {
                "sheet": marker["sales_slots"][0]["sheet"],
                "row": ", ".join(x["cell"] for x in marker["sales_slots"]),
                "values": "；".join(k + "：" + v for k, v in sales_data.items()),
            },
        )
    return {
        "values": values,
        "preview": preview,
        "notice": "只帶入右側供應商報價，尚未保存；請在網頁核對及完成必填資料後保存。",
    }
