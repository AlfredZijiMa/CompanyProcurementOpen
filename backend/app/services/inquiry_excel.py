"""Demand-only Excel templates and stateless, in-memory parsing.

Preview never creates or mutates an order. Confirmation still uses the normal
versioned draft-save API. Workbook contents cannot grant roles or sign anything.
"""

from .stone_units import STONE_UNITS, normalize_unit

from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from io import BytesIO
import re
from xml.etree import ElementTree
from zipfile import ZipFile

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation
from ..models.prd_v1 import WorkResource
from ..schemas.validation import APIError
from .prd_v1 import fail, bindings, rows

KINDS = {
    "CRYSTAL": "晶石",
    "DIAMOND": "鑽石",
    "GEMSTONE": "寶石",
    "SEMIPRECIOUS": "半寶石",
}
CATEGORIES = {**KINDS, "PEARL": "珍珠", "OTHER": "其他"}
ROOMS = {"LF": "嵐楓", "GEM_FACTORY": "寶石廠", "PY": "璞雲", "HK": "香港"}
VERSION = "FACET_INQUIRY_V1"
LIMIT = 5 * 1024 * 1024
UNIFIED_VERSION = "FACET_INQUIRY_V2"
DIAMOND_ORIGINS = {"天然鑽石": "NATURAL", "培育鑽石": "LAB_GROWN"}
DEMAND_CATEGORIES = {
    label: category
    for category, category_label in CATEGORIES.items()
    for label in (DIAMOND_ORIGINS if category == "DIAMOND" else [category_label])
}
HEADERS = [
    "編號",
    "石料大類",
    "石類",
    "形狀",
    "尺碼",
    "級別",
    "數量",
    "單位",
    "客名",
    "柯打NO",
    "款號",
    "開單期",
    "交貨期",
    "品質要求",
    "其他規格／備註",
    "確認石房",
]
UNIFIED_HEADERS = HEADERS + ["原表參考（價錢／供應商／意向，選填）"]
FIELDS = [
    "_number",
    "category",
    "stone_type",
    "shape",
    "size",
    "grade",
    "quantity",
    "unit",
    "customer",
    "order_reference",
    "style",
    "order_date",
    "due_date",
    "description",
    "specification",
    "query_rooms",
]
HEADER_CELLS = {
    "title": "B3",
    "document_date": "J3",
    "source_reference": "B4",
    "demand_room": "J4",
    "customer": "B5",
    "style": "J5",
    "applicant_phone": "B6",
    "comment": "J6",
    "query_rooms": "B7",
}


def allowed_rooms(user):
    return sorted(
        {
            b.room
            for b in bindings(user)
            if b.role in {"ROOM", "REQUESTER"} and b.room in ROOMS
        }
    )


def build_template(kind):
    """Build a deployable blank asset; never used to persist user uploads."""
    unified = kind == "UNIFIED"
    if not unified and kind not in KINDS:
        fail("請選擇晶石、鑽石、寶石或半寶石範本")
    wb = Workbook()
    ws = wb.active
    ws.title = "需求填寫"
    ws.sheet_view.showGridLines = False
    ws.merge_cells("A1:P1")
    ws["A1"] = (
        "FACET｜石料需求 Excel 範本"
        if unified
        else "FACET｜" + KINDS[kind] + "需求匯入範本"
    )
    ws["A1"].font = Font(name="Microsoft JhengHei", size=18, bold=True, color="901729")
    ws.row_dimensions[1].height = 36
    ws.merge_cells("A2:P2")
    ws["A2"] = (
        "只填需求；不含報價、查料結果或簽批。請保留表頭及工作表，最多100條。上傳後先預覽，確認才帶入草稿。"
    )
    ws["A2"].font = Font(name="Microsoft JhengHei", size=11, color="676767")
    ws.row_dimensions[2].height = 28
    for row, left, right in [
        (3, "工單標題*", "日期"),
        (4, "柯打NO*", "需求石房"),
        (5, "客名", "款號"),
        (6, "聯絡電話", "申請備註"),
    ]:
        ws.cell(row, 1, left)
        ws.cell(row, 9, right)
        ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=8)
        ws.merge_cells(start_row=row, start_column=10, end_row=row, end_column=16)
        ws.row_dimensions[row].height = 30
    ws["A7"] = "查詢石房"
    ws.merge_cells("B7:P7")
    ws.row_dimensions[7].height = 30
    ws["B3"] = "石料查詢" if unified else KINDS[kind] + "石料查詢"
    ws["A8"] = (
        "* 必填；每條石料須有石類、數量、單位、品質要求。客名／柯打／款號留空沿用表頭。日期用 YYYY-MM-DD。"
    )
    ws.merge_cells("A8:P8")
    ws.row_dimensions[8].height = 28
    ws["A8"].font = Font(size=11, color="676767")
    widths = [8, 14, 20, 12, 14, 12, 14, 12, 18, 22, 18, 16, 16, 32, 32, 24]
    headers = UNIFIED_HEADERS if unified else HEADERS
    if unified:
        widths.append(42)
    for col, (heading, width) in enumerate(zip(headers, widths), 1):
        cell = ws.cell(
            9,
            col,
            heading + ("*" if col in {3, 7, 8, 14} or (unified and col == 2) else ""),
        )
        cell.font = Font(name="Microsoft JhengHei", bold=True, color="FFFFFF", size=11)
        cell.fill = PatternFill("solid", fgColor="901729")
        cell.alignment = Alignment(vertical="center", wrap_text=True)
        ws.column_dimensions[cell.column_letter].width = width
    ws.row_dimensions[9].height = 30
    for row in range(10, 110):
        ws.cell(row, 1, row - 9)
        if not unified:
            ws.cell(row, 2, KINDS[kind])
            ws.cell(row, 8, "粒" if kind != "DIAMOND" else "CT")
        ws.row_dimensions[row].height = 26
        for col in range(1, len(headers) + 1):
            cell = ws.cell(row, col)
            cell.font = Font(name="Microsoft JhengHei", size=11, color="1D1D1B")
            cell.alignment = Alignment(
                vertical="center",
                wrap_text=True,
                horizontal="right" if col == 7 else "left",
            )
            cell.fill = PatternFill(
                "solid", fgColor="F8F2E9" if row % 2 == 0 else "FFFFFF"
            )
            cell.number_format = (
                "0.0000" if col == 7 else "yyyy-mm-dd" if col in {12, 13} else "@"
            )
    for row in range(3, 8):
        for col in range(1, 17):
            cell = ws.cell(row, col)
            cell.alignment = Alignment(vertical="center", wrap_text=True)
            cell.font = Font(
                name="Microsoft JhengHei",
                size=11,
                color="901729" if col in {1, 9} else "1D1D1B",
            )
            cell.border = Border(bottom=Side(style="hair", color="DFD5C9"))
            if col in {1, 9}:
                cell.fill = PatternFill("solid", fgColor="F8F2E9")
    ws["J3"].number_format = "yyyy-mm-dd"
    for target, values in [
        ("B10:B109", list(DEMAND_CATEGORIES) if unified else list(CATEGORIES.values())),
        ("H10:H109", list(STONE_UNITS)),
        ("J4", list(ROOMS.values())),
    ]:
        rule = DataValidation(
            type="list", formula1='"' + ",".join(values) + '"', allow_blank=True
        )
        rule.errorTitle = "請選擇清單項目"
        rule.error = "請使用下拉選單中的值"
        rule.showErrorMessage = True
        ws.add_data_validation(rule)
        rule.add(target)
    ws.freeze_panes = "D10"
    ws.auto_filter.ref = "A9:P109"
    ws.print_title_rows = "1:9"
    ws.print_options.horizontalCentered = True
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A3
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_area = "A1:P109"
    if unified:
        ws.auto_filter.ref = "A9:Q109"
        ws.print_area = "A1:Q109"
        ws["A8"] = (
            "每行一種石料。請選石料大類及單位，數量只填數字。客名、柯打及款號留空沿用表頭。"
        )
    note = wb.create_sheet("填寫說明")
    note.sheet_view.showGridLines = False
    notes = [
        "填寫及匯入說明",
        "1. 下載對應範本，只填「需求填寫」；請勿刪改表頭或識別工作表。",
        "2. 每條石料一行。客名、柯打NO、款號留空時，工單沿用表頭。",
        "3. 數量必須大於0，最多4位小數；單位請與原需求一致。",
        "4. 日期填YYYY-MM-DD或Excel日期；編號／柯打／款號請用文字，保留前導零。",
        "5. 查詢石房可填嵐楓、寶石廠、璞雲、香港，多石房以「、」分隔；空白沿用畫面選擇。",
        "6. 不接受公式、巨集、外部連結。不要填入庫存結果、報價、簽名或批准狀態。",
        "7. 可上傳多份，全部完成後確認帶入；請自行檢查工單，再保存及正式提交。伺服器不保存Excel原檔。",
        "8. 只能匯入系統範本.xlsx；舊.xls及真實歷史採購表不直接匯入。",
        "9. 同一石料多張訂單請分行列出。本表不包含實際庫存／預留帳本。",
    ]
    if unified:
        notes[1] = "1. 在「需求填寫」逐行登記石料，可混填不同石料大類及單位。"
        notes[8] = "8. 原表參考可填廠價、賣價、供應商或採購意向；帶入後保存在石料備註。"
    note.column_dimensions["A"].width = 110
    for i, value in enumerate(notes, 1):
        note.cell(i, 1, value)
        note.row_dimensions[i].height = 36
        note.cell(i, 1).alignment = Alignment(wrap_text=True, vertical="center")
        note.cell(i, 1).font = Font(
            name="Microsoft JhengHei",
            size=16 if i == 1 else 11,
            bold=i == 1,
            color="901729" if i == 1 else "1D1D1B",
        )
    marker = wb.create_sheet("_範本識別")
    marker.append([UNIFIED_VERSION if unified else VERSION, kind])
    marker.sheet_state = "hidden"
    stream = BytesIO()
    wb.save(stream)
    wb.close()
    return stream.getvalue()


def template(kind, user):
    if kind not in KINDS:
        fail("請選擇晶石、鑽石、寶石或半寶石範本")
    return build_template(kind)


def room_list(value):
    aliases = {
        **{v: k for k, v in ROOMS.items()},
        **{k: k for k in ROOMS},
        "GF": "GEM_FACTORY",
        "岚枫": "LF",
        "璞云": "PY",
        "宝石厂": "GEM_FACTORY",
    }
    result = []
    for item in re.split(r"[、,，;；\s]+", str(value or "").strip()):
        if not item:
            continue
        room = aliases.get(item.upper())
        if not room:
            raise ValueError("石房只接受嵐楓、寶石廠、璞雲、香港")
        if room not in result:
            result.append(room)
    return result


def parse(content, user):
    if not content or len(content) > LIMIT:
        fail("Excel不可為空，且不可超過5MB")
    if content.startswith(b"PK"):
        from .factory_inquiry_excel import inspect_xlsx

        try:
            inspect_xlsx(content)
            with ZipFile(BytesIO(content)) as z:
                sheets = ElementTree.fromstring(z.read("xl/workbook.xml")).findall(
                    ".//{*}sheet"
                )
                marked = any(sheet.get("name") == "_範本識別" for sheet in sheets)
        except APIError:
            raise
        except Exception:
            fail("Excel結構損壞，請使用原始採購表")
        if marked:
            return parse_legacy(content, user)
    from .factory_inquiry_excel import parse as parse_factory

    return parse_factory(content, user)


def parse_legacy(content, user):
    if not content or len(content) > LIMIT:
        fail("Excel不可為空，且不可超過5MB")
    try:
        with ZipFile(BytesIO(content)) as z:
            info = z.infolist()
            if (
                len(info) > 150
                or sum(i.file_size for i in info) > 20 * 1024 * 1024
                or any(i.flag_bits & 1 for i in info)
            ):
                fail("Excel內容過大或加密，請重新下載範本")
            names = [i.filename.lower() for i in info]
            if any(
                "vbaproject" in n
                or "externallinks/" in n
                or "embeddings/" in n
                or n.endswith(".bin")
                for n in names
            ):
                fail("不接受巨集、外部連結或嵌入檔案")
            cells = 0
            for entry in info:
                if not entry.filename.lower().endswith((".xml", ".rels")):
                    continue
                payload = z.read(entry)
                normalized = payload.replace(b"\x00", b"").upper()
                if b"<!DOCTYPE" in normalized or b"<!ENTITY" in normalized:
                    fail("Excel含有不允許的XML定義")
                if entry.filename.lower().endswith(".rels") and re.search(
                    rb'TARGETMODE\s*=\s*[\'"]EXTERNAL[\'"]', normalized
                ):
                    fail("不接受外部連結")
                if entry.filename.lower().startswith("xl/worksheets/"):
                    for _, element in ElementTree.iterparse(
                        BytesIO(payload), events=("end",)
                    ):
                        if element.tag.rsplit("}", 1)[-1] == "c":
                            cells += 1
                        if cells > 2500:
                            fail("Excel儲存格過多，請使用未改動結構的系統範本")
                        element.clear()
        wb = load_workbook(BytesIO(content), data_only=False, keep_links=False)
    except APIError:
        raise
    except Exception:
        fail("無法讀取Excel，請使用系統下載的.xlsx範本")
    try:
        if set(wb.sheetnames) != {"需求填寫", "填寫說明", "_範本識別"}:
            fail("請使用系統範本，勿新增、刪除或更名工作表")
        marker = wb["_範本識別"]
        kind = marker["B1"].value
        version = marker["A1"].value
        unified = version == UNIFIED_VERSION and kind == "UNIFIED"
        if not unified and (version != VERSION or kind not in KINDS):
            fail("範本版本不支援，請重新下載")
        ws = wb["需求填寫"]
        headers = UNIFIED_HEADERS if unified else HEADERS
        if ws.max_row > 109 or ws.max_column > len(headers):
            fail("最多100條石料，請勿在範本範圍外新增欄位或資料")
        if [
            str(ws.cell(9, c).value or "").rstrip("*")
            for c in range(1, len(headers) + 1)
        ] != headers:
            fail("範本欄位已變更，請保留原表頭")
        for sheet in wb:
            if sheet.max_row > 150 or sheet.max_column > len(headers):
                fail("工作表超過範本範圍")
            for row in sheet:
                if any(c.data_type in {"f", "e"} for c in row):
                    fail("Excel含有公式或錯誤儲存格；請改填實際數值")
        issues = []
        warnings = []

        def val(cell, key, maxlen=500, required=False):
            value = cell.value
            if key in {"order_date", "due_date", "document_date"}:
                if value in {None, ""}:
                    return ""
                try:
                    if isinstance(value, datetime):
                        return value.date().isoformat()
                    if isinstance(value, date):
                        return value.isoformat()
                    value = str(value).strip()
                    if date.fromisoformat(value).isoformat() != value:
                        raise ValueError
                    return value
                except ValueError:
                    issues.append(
                        {
                            "cell": cell.coordinate,
                            "field": key,
                            "message": "日期請填YYYY-MM-DD或Excel日期",
                        }
                    )
                    return ""
            if isinstance(value, bool):
                issues.append(
                    {
                        "cell": cell.coordinate,
                        "field": key,
                        "message": "請填寫文字或數字，不接受布林值",
                    }
                )
                return ""
            value = "" if value is None else str(value).strip()
            if len(value) > maxlen or (required and not value):
                issues.append(
                    {
                        "cell": cell.coordinate,
                        "field": key,
                        "message": ("必填，且" if required else "")
                        + f"不可超過{maxlen}字",
                    }
                )
            return value

        header = {
            k: val(
                ws[cell],
                k,
                200
                if k == "title"
                else 100
                if k == "source_reference"
                else 60
                if k == "applicant_phone"
                else 4000
                if k == "comment"
                else 120,
                k in {"title", "source_reference"},
            )
            for k, cell in HEADER_CELLS.items()
            if k not in {"query_rooms", "demand_room"}
        }
        for key in ["query_rooms", "demand_room"]:
            try:
                values = room_list(ws[HEADER_CELLS[key]].value)
                if (
                    key == "demand_room"
                    and values
                    and (len(values) != 1 or values[0] not in allowed_rooms(user))
                ):
                    raise ValueError("需求石房必須是本人獲授權的石房")
                if values:
                    header[key] = values if key == "query_rooms" else values[0]
            except ValueError as e:
                issues.append(
                    {"cell": HEADER_CELLS[key], "field": key, "message": str(e)}
                )
        result = []
        seen = {}
        aliases = {
            **{v: k for k, v in CATEGORIES.items()},
            **{k: k for k in CATEGORIES},
        }
        if unified:
            aliases = DEMAND_CATEGORIES
        for r in range(10, 110):
            # Ignore reserved blank lines carrying only printed index/category/unit.
            if not any(
                ws.cell(r, c).value not in {None, ""}
                for c in (
                    range(2, 18)
                    if unified
                    else [3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 16]
                )
            ):
                continue
            item = {
                k: val(
                    ws.cell(r, c),
                    k,
                    120
                    if k in {"stone_type", "customer", "order_reference", "style"}
                    else 30
                    if k == "unit"
                    else 500,
                    k in {"stone_type", "description", "unit"},
                )
                for c, k in enumerate(FIELDS, 1)
                if k not in {"_number", "quantity", "category", "query_rooms"}
            }
            item["unit"] = normalize_unit(item["unit"])
            if item["unit"] not in STONE_UNITS:
                issues.append(
                    {
                        "cell": f"H{r}",
                        "field": "unit",
                        "message": "石料單位僅支援：粒、CT、PCS、KG、G",
                    }
                )
            cat = aliases.get(str(ws.cell(r, 2).value or "").strip().upper())
            if not cat:
                issues.append(
                    {
                        "cell": f"B{r}",
                        "field": "category",
                        "message": "請選擇有效石料大類",
                    }
                )
            item["category"] = cat or ("" if unified else kind)
            if unified:
                if cat == "DIAMOND":
                    item["diamond_origin"] = DIAMOND_ORIGINS[
                        str(ws.cell(r, 2).value).strip()
                    ]
                reference = val(ws.cell(r, 17), "request_note", 3900)
                if reference:
                    item["request_note"] = "原表參考（未經系統確認）：" + reference
            try:
                q = ws.cell(r, 7).value
                if isinstance(q, bool):
                    raise ValueError
                quantity = Decimal(str(q))
                if (
                    not quantity.is_finite()
                    or not 0 < quantity < Decimal("10000000000")
                    or quantity != quantity.quantize(Decimal("0.0001"))
                ):
                    raise ValueError
                item["quantity"] = format(quantity, "f")
            except (ValueError, InvalidOperation):
                item["quantity"] = ""
                issues.append(
                    {
                        "cell": f"G{r}",
                        "field": "quantity",
                        "message": "數量須大於0、小於100億且最多4位小數",
                    }
                )
            try:
                selected = room_list(ws.cell(r, 16).value)
                if selected:
                    item["query_rooms"] = selected
            except ValueError as e:
                issues.append(
                    {"cell": f"P{r}", "field": "query_rooms", "message": str(e)}
                )
            signature = repr(sorted(item.items()))
            if signature in seen:
                warnings.append(
                    f"第{r}行與第{seen[signature]}行內容相同，請確認是否重複。"
                )
            seen[signature] = r
            result.append({**item, "excel_row": r})
        if not result:
            issues.append(
                {"cell": "C10", "field": "lines", "message": "請至少填寫一條石料需求"}
            )
        return {
            "header": header,
            "lines": result,
            "issues": issues,
            "warnings": warnings,
            "template_kind": kind,
            "template_version": version,
        }
    finally:
        wb.close()


IMPORTABLE = {"DRAFT", "REVISION_DRAFT"}


def history(order):
    # Read legacy metadata only. Never open or expose legacy stored Excel bytes.
    legacy = [
        {"filename": r.data["name"], "sha256": r.data["sha256"], "line_count": 0}
        for r in rows(WorkResource, order_id=order.id, kind="INQUIRY_IMPORT")
    ]
    return legacy + order.data.get("excel_import_history", [])


def record_imports(order, values):
    """Optional small audit labels, not files, cached rows, or trusted business data."""
    if not isinstance(values, list) or len(values) > 100:
        fail("Excel來源記錄格式不正確")
    if values and order.status not in IMPORTABLE:
        fail("目前工單狀態不可帶入Excel", 409)
    existing = history(order)
    seen = {r["sha256"] for r in existing}
    added = []
    if len(existing) + len(values) > 100:
        fail("每張工單最多記錄100份Excel來源")
    for value in values:
        if not isinstance(value, dict) or set(value) != {
            "filename",
            "sha256",
            "line_count",
        }:
            fail("Excel只接受檔名、指紋及行數記錄，不接受原檔或解析快取")
        name = value["filename"]
        digest = value["sha256"]
        count = value["line_count"]
        if (
            not isinstance(name, str)
            or not name.strip()
            or not name.lower().endswith((".xls", ".xlsx"))
            or len(name) > 255
            or any(ord(c) < 32 for c in name)
            or not isinstance(digest, str)
            or not re.fullmatch("[a-f0-9]{64}", digest)
            or type(count) is not int
            or not 1 <= count <= 100
        ):
            fail("Excel來源記錄格式不正確")
        if digest in seen:
            fail("這份Excel已帶入此工單，請勿重複匯入", 409)
        seen.add(digest)
        added.append(
            {
                "filename": name.replace("\\", "/").rsplit("/", 1)[-1],
                "sha256": digest,
                "line_count": count,
            }
        )
    if added:
        order.data = {
            **order.data,
            "excel_import_history": order.data.get("excel_import_history", []) + added,
        }
    return added
