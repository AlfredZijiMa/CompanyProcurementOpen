"""Round-trip the original factory forms, entirely in memory, for room checking."""

from io import BytesIO
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from copy import copy
from datetime import date, datetime
import re
from zipfile import BadZipFile
from xml.etree.ElementTree import ParseError

from flask import current_app
from itsdangerous import URLSafeSerializer, BadSignature
from openpyxl import load_workbook
from openpyxl.styles import Alignment, PatternFill, Border, Side, Protection
from openpyxl.utils import get_column_letter
import xlrd

from .factory_inquiry_excel import FactoryBook, detect
from .inquiry_excel import KINDS, ROOMS
from . import stage_excel, inquiry_claims as claims
from .prd_v1 import fail
from ..i18n import translate

from .demo_sheet import stage_sheet

FIELDS = {
    "kind": "方式",
    "source_reference": "來源",
    "stone_type": "石種",
    "description": "品質",
    "quantity": "數量",
    "unit": "單位",
    "shape": "形狀",
    "size": "尺碼",
    "grade": "級別",
    "specification": "規格",
    "input_quantity": "投入數量",
    "input_unit": "投入單位",
    "rework_plan": "改造方案",
    "target_specification": "改造目標",
}
INTERNAL_FIELDS = {
    "supply_room": "供料石房",
    "weight": "重量",
    "weight_unit": "重量單位",
}
ALIASES = {
    **{v: k for k, v in INTERNAL_FIELDS.items()},
    **{k: k for k in INTERNAL_FIELDS},
    "供料石房": "supply_room",
    "重量单位": "weight_unit",
    "来源": "source_reference",
    "石种": "stone_type",
    "品质": "description",
    "数量": "quantity",
    "单位": "unit",
    "形状": "shape",
    "尺码": "size",
    "级别": "grade",
    "规格": "specification",
    "投入数量": "input_quantity",
    "投入单位": "input_unit",
    "方式": "kind",
    "改造方案": "rework_plan",
    "改造目标": "target_specification",
    **{v: k for k, v in FIELDS.items()},
    **{k: k for k in FIELDS},
}


def signer():
    return URLSafeSerializer(
        current_app.config["SECRET_KEY"], salt="room-original-excel-v1"
    )


def unpack(value):
    try:
        return signer().loads(value)
    except (BadSignature, TypeError):
        fail("Excel 對應資訊無效，請重新下載本石房表格", 422)


def scope(order, room):
    return {
        "order": order.id,
        "version": order.version,
        "round": order.data.get("round"),
        "room": room,
    }


def scoped(order, args):
    return {
        **scope(order, args["room"]),
        **(
            {"case_id": args["case_id"], "check_run": args.get("check_run")}
            if args.get("stage") == "internal"
            else {}
        ),
    }


def clean(order, user, args, values):
    case = stage_excel.context(order, user, args)[3]
    return claims.clean_draft(order, values, internal_case=case)


def groups(order, user, args):
    stage, lines, room, _ = stage_excel.context(order, user, args)
    if stage not in {"room", "internal"}:
        fail("原表核查僅適用石房及具名查料")
    if stage == "internal":
        args["room"] = "GEM_FACTORY"
        args["check_run"] = _.data.get("run")
        room = "NAMED-" + str(args["case_id"])
    if any(line.category not in KINDS for line in lines):
        fail("本石房需求包含尚無原始範本的石種，請使用網頁填寫")
    result = []
    for kind in KINDS:
        selected = [line for line in lines if line.category == kind]
        capacity = 9 if kind == "CRYSTAL" else 4
        for offset in range(0, len(selected), capacity):
            part = offset // capacity + 1
            result.append(
                {
                    "key": f"{kind}-{part}",
                    "kind": kind,
                    "lines": selected[offset : offset + capacity],
                    "filename": f"{order.number}-{room}-{kind}-{part}.xlsx",
                }
            )
    return result


def manifest(order, user, args):
    return {
        "files": [
            {
                "key": g["key"],
                "kind": g["kind"],
                "filename": g["filename"],
                "line_ids": [line.id for line in g["lines"]],
                "count": len(g["lines"]),
            }
            for g in groups(order, user, args)
        ]
    }


def coordinates(kind, room, index):
    stock = 20 if kind == "CRYSTAL" else 19
    status = {"GEM_FACTORY": 2, "LF": 3, "PY": 4, "HK": 5}[room]
    detail = (
        {"GEM_FACTORY": 6, "LF": 14, "PY": 19, "HK": 24}
        if kind in {"CRYSTAL", "DIAMOND"}
        else {"GEM_FACTORY": 6, "LF": 15, "PY": 21, "HK": 25}
    )[room]
    return stock + index, status, detail


PROMPTS = {
    "kind": "【直接用】／【改造】",
    "source_reference": "【必填：庫存批號，例如 A-REWORK-RUN】",
    "description": "【必填：實際品質，例如 A級】",
    "quantity": "【必填：可供數量，只填數字】",
    "shape": "【選填】",
    "size": "【選填】",
    "grade": "【選填】",
    "specification": "【選填】",
    "input_quantity": "【改造必填：投入數量，只填數字，例如5】",
    "input_unit": "【改造必填：只填單位，例如粒，不填5粒】",
    "rework_plan": "【改造必填：加工方法，例如切磨】",
    "target_specification": "【改造必填：完成後規格，例如3mm／A級】",
}


def candidate_text(item, line, internal=False):
    offers = list(item.get("offers") or [])
    # A ready-to-edit spare source is in the SAME cell, never the next demand row.
    if len(offers) < 50:
        offers.append({})
    blocks = []
    for index, offer in enumerate(offers, 1):
        values = {
            **PROMPTS,
            **(
                {
                    "supply_room": "【LF】／【PY】／【GEM_FACTORY】／【HK】",
                    "weight": "【必填：重量，只填數字】",
                    "weight_unit": "【必填：重量單位】",
                }
                if internal
                else {}
            ),
            "stone_type": line.stone_type,
            "unit": line.unit,
            **offer,
        }
        if offer.get("kind") == "AVAILABLE":
            for k in (
                "input_quantity",
                "input_unit",
                "rework_plan",
                "target_specification",
            ):
                values[k] = PROMPTS[k]
        values["kind"] = {"AVAILABLE": "直接用", "REWORK": "改造"}.get(
            values["kind"], values["kind"]
        )
        if values["kind"] in {"直接用", "改造"}:
            values["kind"] = "【" + values["kind"] + "】"
        required = [
            "kind",
            "source_reference",
            "stone_type",
            "description",
            "quantity",
            "unit",
        ]
        if internal:
            required += list(INTERNAL_FIELDS)
        if offer.get("kind") == "REWORK":
            required += [
                "input_quantity",
                "input_unit",
                "rework_plan",
                "target_specification",
            ]
        complete = bool(offer) and all(
            str(offer.get(k, "")).strip() and not is_prompt(str(offer[k]))
            for k in required
        )
        heading = f"# 來源 {index}：" + (
            "已完整帶入；灰色字體僅供參考，無需重填"
            if complete
            else "以下內容需要進行填寫；已保留草稿，請補齊必填內容"
            if offer
            else "新增來源範本：有新增來源才填寫以下內容；不用可保留待填文字"
        )
        fields = {**FIELDS, **INTERNAL_FIELDS} if internal else FIELDS
        if complete:
            # Do not ask again for optional or inapplicable values in a completed source.
            fields = {
                k: v
                for k, v in fields.items()
                if offer.get(k) not in (None, "")
                and (
                    offer.get("kind") == "REWORK"
                    or k
                    not in {
                        "input_quantity",
                        "input_unit",
                        "rework_plan",
                        "target_specification",
                    }
                )
            }
        blocks.append(
            heading
            + "\n"
            + "\n".join(
                f"{fields[k]}: {values.get(k) or PROMPTS.get(k, '【待填】')}"
                for k in fields
            )
        )
    return (
        "# 固定選項只保留一個，例如方式:【直接用】，刪除另一選項及／；其他欄位修改提示內容，中英文冒號均可，每欄獨立一行。\n"
        + "\n---\n".join(blocks)
    )


def candidate_rich_text(text):
    parts = []
    reference = False
    for line in text.splitlines(keepends=True):
        if line.startswith("# 來源 "):
            reference = "已完整帶入" in line
        if line.strip() == "---":
            reference = False
        parts.append(
            TextBlock(
                InlineFont(
                    color="707070" if reference else "A33B00", b=not reference, sz=10
                ),
                line,
            )
        )
    return CellRichText(parts)


def same_demand_value(actual, expected):
    # Excel may represent an unchanged date as a typed date after saving.
    if isinstance(actual, datetime):
        if actual.time() != datetime.min.time():
            return False
        actual = actual.date()
    if isinstance(actual, date):
        return actual.isoformat() == expected
    if isinstance(actual, float) and actual.is_integer():
        actual = int(actual)
    return str(actual).replace("\r\n", "\n") == expected.replace("\r\n", "\n")


def workbook(order, user, args, values):
    available = groups(order, user, args)
    group = next((g for g in available if g["key"] == args.get("file_key")), None)
    if not group:
        fail("請選擇本石房需填寫的範本")
    values = clean(order, user, args, values)
    kind = group["kind"]
    room = args["room"]
    crystal = kind == "CRYSTAL"
    diamond = kind == "DIAMOND"
    cells = {}
    cells[5, 3] = str(order.data.get("document_date") or "")
    cells[(4, 27) if crystal else (5, 29 if diamond else 28)] = order.number
    for i, line in enumerate(group["lines"]):
        r = 8 + i if crystal else 8 + 2 * i
        data = line.data
        row = {
            1: i + 1,
            2: line.stone_type,
            5: data.get("shape", ""),
            7: data.get("size", ""),
            9: data.get("grade", ""),
            10: f"{stage_excel.context(order, user, args)[3].data['gaps'][line.id] if args.get('stage') == 'internal' else line.quantity}{line.unit}",
            12 if diamond else 14: data.get("customer")
            or order.data.get("customer", ""),
            14 if diamond else 16: data.get("order_reference")
            or order.source_reference,
            16 if diamond else 18: data.get("style") or order.data.get("style", ""),
            18 if diamond else 20 if crystal else 22: data.get("due_date", ""),
        }
        if not diamond:
            row[21 if crystal else 20] = data.get("order_date", "")
        cells.update({(r, c): str(v or "") for c, v in row.items()})
        if not crystal:
            cells[r + 1, 2] = "；".join(
                str(v)
                for v in [
                    line.description,
                    data.get("specification"),
                    data.get("request_note"),
                ]
                if v
            )
        sr, sc, dc = coordinates(kind, room, i)
        item = values.get("results", {}).get(line.id, {})
        cells[sr, 1] = str(i + 1)
        cells[sr, sc] = {"PRESENT": "【有】", "NONE": "【無】"}.get(
            item.get("result"), "【有】／【無】"
        )
        cells[sr, dc] = candidate_text(item, line, args.get("stage") == "internal")
        if item.get("comment"):
            cells[sr, dc] += "\n備註: " + item["comment"]
    # Snapshot all demand cells. An upload can only change the assigned stock cells.
    locked = [[r, c, str(v)] for (r, c), v in cells.items() if r <= 16]
    unused = []
    for i in range(len(group["lines"]), 9 if crystal else 8):
        sr, sc, dc = coordinates(kind, room, i)
        for c, text in [
            (sc, "勿填"),
            (
                dc,
                "非本次需求，請勿填寫。新增候選來源請填回上方對應需求的同一黃色格，以 --- 分隔。",
            ),
        ]:
            cells[sr, c] = text
            unused.append([sr, c, text])
    first, sc, dc = coordinates(kind, room, 0)
    guide_cells = {(first - 2, 6), (first - 1, sc), (first - 1, dc)}
    cells[first - 2, 6] = (
        f"本次只核查 {len(group['lines'])} 項需求。只修改黃色格；灰色勿填。新增來源＝同一黃色格內以 --- 分隔，不可填下一行。"
    )
    cells[first - 1, sc] = ROOMS[room] + "\n選一項：【有】／【無】"
    cells[first - 1, dc] = (
        ROOMS[room]
        + "：核查資料（黃色格可修改）\n直接用＋改造須填在同一格，已附新增來源範本；雙擊或按F2修改。"
    )
    marker = {
        **scoped(order, args),
        "key": group["key"],
        "kind": kind,
        "ids": [order_line.id for order_line in group["lines"]],
        "locked": locked,
        "unused": unused,
    }
    instructions = [
        f"{order.number} · {ROOMS[room]} · {KINDS[kind]}",
        "只填原表下半部本石房「存貨有沒有石」及本石房庫存資料格。其他石房及簽名不會匯入。",
        "存貨格的【有】／【無】只保留一個選項，例如【有】，刪除另一選項及／。不可留空；無貨也須回傳。本檔每個編號對應上方同編號需求。",
        "有貨：在本石房右側大格逐行填「欄名: 內容」，保留欄名。方式的【直接用】／【改造】只保留一個；兩種方式都有時分成兩個來源。亦接受 AVAILABLE 或 REWORK。",
        "來源、石種、品質、數量、單位必填；數量是本石房實際可供量，不是需求量。多個來源用單獨一行 --- 分隔。",
        "每個黃色資料格均已附完整來源範本，直接修改冒號後的提示內容。實際資料有無【】均可，例如數量：【4】及數量:4都會讀為4；中英文冒號均可。不用的新增來源範本保持原樣即可。",
        "例：方式: AVAILABLE\n來源: STOCK-001\n石種: 藍寶石\n品質: A級\n數量: 10\n單位: 粒",
        "請勿增刪原表行列或改動需求。收齊本石房全部檔案後，帶入網頁核對、保存、覆核，再正式提交。",
        "雙擊黃色格或按F2編輯；Alt+Enter在同一格換行。直接用和改造是同一需求的兩個來源，不是兩項需求，不能填到下一行。",
        "投入數量填5，投入單位填粒；不要把5粒填到投入單位。無貨填「無」，候選資料只保留未填範本或清空；若已有舊來源，請刪除舊來源。",
        "例：同一需求直接6＋改造4：在同一黃色格保留第一段直接用6，在 --- 後的新增範本填改造、來源A-REWORK-RUN、數量4、投入數量5、投入單位粒、改造方案切磨、改造目標3mm／A級。",
        *[
            f"需求 {i + 1}（{order_line.stone_type}）：存貨填 {get_column_letter(coordinates(kind, room, i)[1])}{coordinates(kind, room, i)[0]}；全部候選來源填 {get_column_letter(coordinates(kind, room, i)[2])}{coordinates(kind, room, i)[0]}。"
            for i, order_line in enumerate(group["lines"])
        ],
        "不填公式；白色需求區唯讀，灰色不屬本次填寫範圍。伺服器不保存 Excel 原檔。",
    ]
    wb = stage_sheet(kind)
    ws = wb.worksheets[0]
    for (r, c), value in cells.items():
        ws.cell(r, c, value)
        ws.cell(r, c).data_type = "s"
    ws.protection.sheet = True
    ws.protection.formatRows = False
    for r, c in guide_cells | {(r, c) for r, c, _ in unused}:
        ws.cell(r, c).alignment = Alignment(wrap_text=True, vertical="top")
        ws.cell(r, c).fill = PatternFill(
            "solid", fgColor="EAF3ED" if (r, c) in guide_cells else "E7E6E6"
        )
        font = copy(ws.cell(r, c).font)
        font.sz = 11
        font.bold = (r, c) in guide_cells
        ws.cell(r, c).font = font
    for r in [first - 2, first - 1]:
        ws.row_dimensions[r].height = 50
    for i in range(len(group["lines"])):
        r, sc, dc = coordinates(kind, room, i)
        ws.row_dimensions[r].height = min(
            409, max(120, (cells[r, dc].count("\n") + 2) * 16)
        )
        for c in [sc, dc]:
            ws.cell(r, c).alignment = Alignment(wrap_text=True, vertical="top")
            ws.cell(r, c).fill = PatternFill("solid", fgColor="FFF8DE")
            font = copy(ws.cell(r, c).font)
            font.sz = 10
            ws.cell(r, c).font = font
            ws.cell(r, c).protection = Protection(locked=False)
            edge = Side(style="medium", color="A66A00")
            ws.cell(r, c).border = Border(left=edge, right=edge, top=edge, bottom=edge)
        ws.cell(r, dc).value = candidate_rich_text(cells[r, dc])
    note = wb.create_sheet("核查填寫說明")
    note.column_dimensions["A"].width = 110
    instructions.insert(
        0,
        "灰色字體：完整已填來源，僅供參考無需重填。橙色粗體：未完成草稿須補齊；新增來源範本僅在有新增來源時填寫。系統不會代填未知的庫存、數量或重量。",
    )
    for text in instructions:
        note.append([text])
    for row in note:
        row[0].alignment = Alignment(wrap_text=True, vertical="top")
        note.row_dimensions[row[0].row].height = 60
    if args.get("stage") == "internal":
        ws.cell(first - 1, sc, "具名核查：選一項【有】／【無】")
        ws.cell(
            first - 1, dc, "具名核查資料：只修改黃色格；供料石房、重量及重量單位必填。"
        )
        overall = wb.create_sheet("具名核查說明")
        overall.append(["核查說明（選填，可於網頁補填）", values.get("comment", "")])
        overall.column_dimensions["A"].width = 35
        overall.column_dimensions["B"].width = 85
        overall.protection.sheet = True
        overall["B1"].protection = Protection(locked=False)
        overall["B1"].fill = PatternFill("solid", fgColor="FFF8DE")
        note.append(
            [
                "具名核查使用標示「具名核查」的黃色格。候選須另填供料石房（LF／PY／GEM_FACTORY／HK）、重量及重量單位；只需填妥訂購表工作表即可匯入。「具名核查說明」可留空，匯入後於網頁補填核查說明，保存核查結果時才檢查必填。"
            ]
        )
    meta = wb.create_sheet("_room_metadata")
    meta.cell(1, 1, signer().dumps(marker))
    meta.sheet_state = "veryHidden"
    output = BytesIO()
    wb.save(output)
    if hasattr(wb, "close"):
        wb.close()
    return output.getvalue(), group["filename"]


def input_text(value):
    """Brackets are optional decoration, never a signal to discard actual data."""
    return str(value).replace("【", "").replace("】", "").strip()


def is_prompt(value):
    return translate(input_text(value), "zh-CN") in {
        translate(input_text(v), "zh-CN")
        for v in [
            *PROMPTS.values(),
            "【LF】／【PY】／【GEM_FACTORY】／【HK】",
            "【必填：重量，只填數字】",
            "【必填：重量單位】",
            "待填",
            "填有或無",
            "【必填：直接用或改造】",
        ]
    }


def parse_details(text, cell="核查資料格"):
    offers = []
    comment = []
    offer = {}
    seen = set()
    aliases = {**ALIASES, **{k: "comment" for k in ["備註", "备注", "comment"]}}
    nested = re.compile(
        r"("
        + "|".join(re.escape(k) for k in sorted(aliases, key=len, reverse=True))
        + r")\s*[:：]"
    )

    def problem(row, message):
        fail(
            translate("儲存格 {cell} 第 {line} 行：{detail}").format(
                cell=cell, line=row, detail=message
            )
        )

    def finish():
        if any(k not in {"stone_type", "unit"} for k in offer):
            result = dict(offer)
            result["kind"] = {
                "直接用": "AVAILABLE",
                "可直接用": "AVAILABLE",
                "改造": "REWORK",
                "可改造": "REWORK",
            }.get(result.get("kind"), result.get("kind"))
            offers.append(result)

    for row, raw in enumerate(text.splitlines(), 1):
        line = input_text(raw)
        if not line or line.startswith("# "):
            continue
        if line == "---":
            finish()
            offer = {}
            seen = set()
            continue
        parts = re.split("[:：]", line, maxsplit=1)
        if len(parts) != 2:
            problem(
                row,
                translate(
                    "欄名及內容須在同一行，以中文或英文冒號分隔，例如「數量：4」。新增來源的 --- 必須獨立一行。"
                ),
            )
        key, value = [p.strip() for p in parts]
        field = aliases.get(key)
        if not field:
            problem(
                row,
                translate(
                    "無法識別欄名「{field}」，請保留範本欄名，每個欄位獨立一行。"
                ).format(field=key),
            )
        if field in seen:
            problem(
                row,
                translate(
                    "欄位「{field}」重複；同一來源每欄只填一行，新增來源請先另起一行填 ---。"
                ).format(field=key),
            )
        seen.add(field)
        if is_prompt(value):
            continue
        match = nested.search(value)
        if match:
            if aliases[match[1]] == field:
                problem(
                    row,
                    translate(
                        "欄名「{field}」在同一行重複；請刪除多餘欄名及冒號，只保留一次欄名和實際值，例如「【投入數量】:5」。不要把重複欄名換到下一行。"
                    ).format(field=key),
                )
            problem(
                row,
                translate(
                    "「{first}」與「{second}」疑似串在同一行；請在「{second}」前用 Alt+Enter 換行，每行只填一個欄位。"
                ).format(first=key, second=match[1]),
            )
        if field == "comment":
            if value:
                comment.append(value)
        elif value:
            offer[field] = value
    finish()
    return offers, "\n".join(comment)


def parse(order, user, args, content):
    available = groups(order, user, args)
    if not content or len(content) > stage_excel.LIMIT:
        fail("Excel 不可超過5MB")
    book = None
    try:
        book = FactoryBook(content)
        meta = next(
            (
                s
                for s in book.sheets
                if (s.name if book.xls else s.title) == "_room_metadata"
            ),
            None,
        )
        if meta is None:
            fail("請使用本石房下載的原表核查檔案")
        marker = unpack(book.value(meta, 1, 1))
        group = next((g for g in available if g["key"] == marker.get("key")), None)
        if (
            any(
                marker.get(k) != v
                for k, v in scoped(order, args).items()
                if k != "version"
            )
            or not group
            or marker.get("ids") != [order_line.id for order_line in group["lines"]]
        ):
            fail("工單、石房或版本已改變，請重新下載本石房表格", 409)
        if marker.get("version") != order.version:
            # A recalled reply can reuse its original workbook only when the
            # signed demand snapshot still matches today's generated demand.
            if (
                not claims.withdrawn_draft(order, args["room"])
                or not isinstance(marker.get("version"), int)
                or marker["version"] > order.version
            ):
                fail("工單、石房或版本已改變，請重新下載本石房表格", 409)
            current_content, _ = workbook(
                order, user, {**args, "file_key": group["key"]}, {}
            )
            current_book = load_workbook(BytesIO(current_content))
            try:
                current_marker = unpack(current_book["_room_metadata"].cell(1, 1).value)
            finally:
                current_book.close()
            if marker["locked"] != current_marker["locked"]:
                fail("工單、石房或版本已改變，請重新下載本石房表格", 409)
        sheet, kind = detect(book)
        if kind != group["kind"]:
            fail("石種範本與本次需求不符")
        for r, c, value in marker["locked"]:
            actual = book.value(sheet, r, c)
            if not same_demand_value(actual, value):
                fail(
                    translate(
                        "需求明細 {cell} 與下載時不同（原值：{expected}；目前：{actual}）。請勿修改需求區，重新下載後只填黃色核查格。"
                    ).format(
                        cell=f"{get_column_letter(c)}{r}",
                        expected=str(value)[:80] or "—",
                        actual=str(actual)[:80] or "—",
                    )
                )
        unused = marker.get("unused")
        if unused is None:
            unused = [
                (r, c, "")
                for i in range(len(group["lines"]), 9 if kind == "CRYSTAL" else 8)
                for r, sc, dc in [coordinates(kind, args["room"], i)]
                for c in [sc, dc]
            ]
        for r, c, value in unused:
            if str(book.value(sheet, r, c)) != value:
                fail(
                    translate(
                        "儲存格 {cell} 不對應本次需求。請把新增來源移回該需求的同一黃色資料格，兩個來源用單獨一行 --- 分隔；不要填下一行。"
                    ).format(cell=f"{get_column_letter(c)}{r}")
                )
        results = {}
        preview = []
        for i, line in enumerate(group["lines"]):
            r, sc, dc = coordinates(kind, args["room"], i)
            status = input_text(book.value(sheet, r, sc)).upper()
            mode = {
                "有": "PRESENT",
                "具備": "PRESENT",
                "具备": "PRESENT",
                "PRESENT": "PRESENT",
                "YES": "PRESENT",
                "Y": "PRESENT",
                "無": "NONE",
                "无": "NONE",
                "沒有": "NONE",
                "没有": "NONE",
                "不具備": "NONE",
                "不具备": "NONE",
                "NONE": "NONE",
                "NO": "NONE",
                "N": "NONE",
            }.get(status)
            if not mode:
                fail(
                    translate(
                        "石料 {index} 的儲存格 {cell} 只填「有」或「無」；候選來源請填 {details}，每個欄位獨立一行。"
                    ).format(
                        index=i + 1,
                        cell=f"{get_column_letter(sc)}{r}",
                        details=f"{get_column_letter(dc)}{r}",
                    )
                )
            offers, note = parse_details(
                str(book.value(sheet, r, dc)), f"{get_column_letter(dc)}{r}"
            )
            if mode == "NONE":
                # Empty prompt fields are not evidence of stock.
                if any(any(k not in {"stone_type", "unit"} for k in o) for o in offers):
                    fail(
                        translate("石料 {index}：無貨不可同時填寫候選來源").format(
                            index=i + 1
                        )
                    )
                offers = []
            if mode == "PRESENT":
                from .inquiries import validate_offers

                for index, offer in enumerate(offers, 1):
                    required = [
                        "kind",
                        "source_reference",
                        "stone_type",
                        "description",
                        "quantity",
                        "unit",
                    ]
                    if args.get("stage") == "internal":
                        required += list(INTERNAL_FIELDS)
                    if offer.get("kind") == "REWORK":
                        required += [
                            "input_quantity",
                            "input_unit",
                            "rework_plan",
                            "target_specification",
                        ]
                    missing = [
                        {**FIELDS, **INTERNAL_FIELDS}[k]
                        for k in required
                        if not offer.get(k)
                    ]
                    if missing:
                        fail(
                            translate(
                                "儲存格 {cell} 的來源 {index} 尚未填寫：{fields}。請把相應【提示】替換成實際資料。"
                            ).format(
                                cell=f"{get_column_letter(dc)}{r}",
                                index=index,
                                fields="、".join(translate(v) for v in missing),
                            )
                        )
                if args.get("stage") == "internal":
                    from .prd_v1 import number

                    for offer in offers:
                        if offer.get("supply_room") not in ROOMS:
                            fail("供料石房須填 LF、PY、GEM_FACTORY 或 HK")
                        number(offer.get("weight"))
                kinds = {o.get("kind") for o in offers}
                result = "MIXED" if len(kinds) > 1 else next(iter(kinds), "AVAILABLE")
                validate_offers({"result": result, "offers": offers}, line)
            results[line.id] = {"result": mode, "offers": offers, "comment": note}
            preview.append(
                {
                    "line_id": line.id,
                    "stone_type": line.stone_type,
                    "result": mode,
                    "offers": offers,
                    "comment": note,
                }
            )
        values = clean(order, user, args, {"results": results, "comment": ""})
        if args.get("stage") == "internal":
            overall = next(
                (
                    s
                    for s in book.sheets
                    if (s.name if book.xls else s.title) == "具名核查說明"
                ),
                None,
            )
            # Omit empty optional fields so an import never erases webpage input.
            values.pop("comment", None)
            if overall is not None:
                comment = input_text(book.value(overall, 1, 2))
                if comment:
                    values["comment"] = comment
        payload = {**scoped(order, args), "key": group["key"], "values": values}
        return {
            "key": group["key"],
            "preview": preview,
            "values": values,
            "token": signer().dumps(payload),
        }
    except (
        ValueError,
        KeyError,
        OSError,
        TypeError,
        BadZipFile,
        ParseError,
        xlrd.XLRDError,
    ):
        fail("無法讀取原表核查檔案，請使用本石房下載的 Excel")
    finally:
        if book:
            book.close()


def complete(order, user, args, tokens):
    available = groups(order, user, args)
    expected = {g["key"] for g in available}
    if not isinstance(tokens, list) or not tokens or len(tokens) > 200:
        fail("本石房 Excel 尚未收齊，請上傳所有石種及分檔")
    results = {}
    seen = set()
    for token in tokens:
        data = unpack(token)
        if any(data.get(k) != v for k, v in scoped(order, args).items()):
            fail("上傳結果已過期，請重新下載核查", 409)
        key = data.get("key")
        if key not in expected:
            fail("核查檔案重複或不屬於本次需求")
        seen.add(key)
        for lid, item in data["values"]["results"].items():
            offers = (
                {}
                if item["result"] == "NONE"
                else {
                    o["source_reference"].strip(): o
                    for o in results.get(lid, {}).get("offers", [])
                }
            )
            for offer in item["offers"]:
                offers[offer["source_reference"].strip()] = offer
            results[lid] = {
                **item,
                "comment": item.get("comment")
                or results.get(lid, {}).get("comment", ""),
                "offers": list(offers.values()),
            }
    if seen != expected:
        fail("本石房 Excel 尚未收齊，請上傳所有石種及分檔")
    values = clean(order, user, args, {"results": results, "comment": ""})
    proof = signer().dumps(
        {**scoped(order, args), "ids": sorted(results), "purpose": "complete"}
    )
    return {"values": values, "proof": proof}


def verify_proof(order, room, proof, draft):
    data = unpack(proof)
    from . import inquiries as iq

    ids = sorted(
        line.id
        for line in iq.room_lines(order, room)
        if not line.data.get("retain_confirmations")
    )
    if (
        data.get("purpose") != "complete"
        or any(data.get(k) != v for k, v in scope(order, room).items())
        or data.get("ids") != ids
    ):
        fail("Excel 核查檔案未收齊或已過期，請重新上傳", 409)
    if sorted(draft["results"]) != ids or any(
        v["result"] not in {"PRESENT", "NONE"} for v in draft["results"].values()
    ):
        fail("請完整核對所有石料後再保存")
    return {"round": order.data.get("round"), "ids": ids}
