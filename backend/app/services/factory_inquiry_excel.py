"""Read the four factory purchase forms, without executing or storing uploads.

Column mappings are evidenced by the supplied originals, not file names. Prices,
stock ticks and signatures are references only, never workflow authority.
"""

from .stone_units import normalize_unit

from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from io import BytesIO, StringIO
import re
import struct
from xml.etree import ElementTree
from zipfile import ZipFile

import xlrd
from xlrd.compdoc import CompDoc
from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

from ..schemas.validation import APIError
from .prd_v1 import fail

VERSION = "FACTORY_PURCHASE_20261026_V2"
KINDS = {
    "CRYSTAL": "晶石",
    "DIAMOND": "鑽石",
    "GEMSTONE": "寶石",
    "SEMIPRECIOUS": "半寶石",
}
NORMAL = str.maketrans(
    {
        "宝": "寶",
        "钻": "鑽",
        "订": "訂",
        "购": "購",
        "类": "類",
        "码": "碼",
        "级": "級",
        "数": "數",
        "卖": "賣",
        "价": "價",
        "货": "貨",
        "单": "單",
        "厂": "廠",
        "号": "號",
        "状": "狀",
        "编": "編",
    }
)


def normalized(value):
    return re.sub(r"\s+", "", str(value or "")).translate(NORMAL).replace("没", "沒")


def inspect_xlsx(content):
    """Bound XML expansion and reject active/external content before openpyxl."""
    with ZipFile(BytesIO(content)) as archive:
        infos = archive.infolist()
        if (
            len(infos) > 200
            or sum(i.file_size for i in infos) > 20 * 1024 * 1024
            or any(i.flag_bits & 1 for i in infos)
        ):
            fail("Excel內容過大或加密，請使用原始採購表")
        for entry in infos:
            name = entry.filename.lower()
            if any(
                word in name for word in ("vbaproject", "externallinks/", "embeddings/")
            ) or (
                name.endswith(".bin")
                and not re.fullmatch(
                    r"xl/printersettings/printersettings\d+\.bin", name
                )
            ):
                fail("不接受巨集、外部連結或嵌入檔案")
            if not name.endswith((".xml", ".rels")):
                continue
            payload = archive.read(entry)
            upper = payload.replace(b"\x00", b"").upper()
            if b"<!DOCTYPE" in upper or b"<!ENTITY" in upper:
                fail("Excel含有不允許的XML定義")
            if name.endswith(".rels") and re.search(
                rb'TARGETMODE\s*=\s*[\'"]EXTERNAL[\'"]', upper
            ):
                fail("不接受外部連結")
            if name.startswith("xl/worksheets/"):
                count = 0
                for _, node in ElementTree.iterparse(BytesIO(payload), events=("end",)):
                    if node.tag.rsplit("}", 1)[-1] == "c":
                        count += 1
                    if count > 50000:
                        fail("Excel儲存格過多")
                    node.clear()


class FactoryBook:
    def __init__(self, content):
        self.xls = content.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
        if self.xls:
            compound = CompDoc(content, logfile=StringIO())
            if any(
                any(
                    word in d.name.lower()
                    for word in ("vba", "_vba", "objectpool", "encryptedpackage")
                )
                for d in compound.dirlist
            ):
                fail("不接受巨集、嵌入檔案或加密Excel")
            stream = compound.get_named_stream("Workbook") or compound.get_named_stream(
                "Book"
            )
            if not stream:
                fail("不是有效的.xls活頁簿")
            pos = 0
            while pos + 4 <= len(stream):
                code, size = struct.unpack_from("<HH", stream, pos)
                payload = stream[pos + 4 : pos + 4 + size]
                pos += 4 + size
                if len(payload) != size:
                    fail("Excel二進位記錄不完整")
                if code in {0x0006, 0x0206, 0x0406}:
                    fail("Excel含有公式，請在副本貼上實際數值後再上傳")
                if code in {0x002F, 0x00D3}:
                    fail("不接受加密或巨集Excel")
                if code == 0x01AE and payload[2:4] != b"\x01\x04":
                    fail("不接受外部連結")
            self.book = xlrd.open_workbook(
                file_contents=content, formatting_info=True, logfile=StringIO()
            )
            self.sheets = self.book.sheets()
        else:
            inspect_xlsx(content)
            self.book = load_workbook(
                BytesIO(content), data_only=False, keep_links=False
            )
            self.sheets = self.book.worksheets
        if not 1 <= len(self.sheets) <= 10:
            fail("Excel工作表數量超出原表範圍")
        for sheet in self.sheets:
            nr, nc = self.dimensions(sheet)
            if nr > 2000 or nc > 256 or nr * nc > 100000:
                fail("Excel工作表超過讀取上限")
            for r in range(1, nr + 1):
                for c in range(1, nc + 1):
                    if self.xls:
                        if sheet.cell(r - 1, c - 1).ctype == xlrd.XL_CELL_ERROR:
                            fail("Excel含有錯誤儲存格，請先修正")
                    elif sheet.cell(r, c).data_type in {"f", "e"}:
                        fail("Excel含有公式或錯誤儲存格，請貼上實際數值")

    def dimensions(self, sheet):
        return (
            (sheet.nrows, sheet.ncols)
            if self.xls
            else (sheet.max_row, sheet.max_column)
        )

    def value(self, sheet, row, col):
        nr, nc = self.dimensions(sheet)
        if row > nr or col > nc:
            return ""
        cell = sheet.cell(row - 1, col - 1) if self.xls else sheet.cell(row, col)
        value = cell.value
        if self.xls and cell.ctype == xlrd.XL_CELL_BOOLEAN:
            return bool(value)
        if self.xls and cell.ctype == xlrd.XL_CELL_DATE:
            try:
                return xlrd.xldate.xldate_as_datetime(value, self.book.datemode)
            except (ValueError, OverflowError):
                return str(value)
        # Preserve numeric identifiers whose visible Excel format has leading zeros.
        fmt = (
            self.book.format_map[self.book.xf_list[cell.xf_index].format_key].format_str
            if self.xls
            else cell.number_format
        )
        if (
            isinstance(value, (int, float))
            and not isinstance(value, bool)
            and re.fullmatch(r"0{2,}", fmt or "")
            and float(value).is_integer()
        ):
            return str(int(value)).zfill(len(fmt))
        return "" if value is None else value

    def merged(self, sheet, row, col):
        ranges = (
            sheet.merged_cells
            if self.xls
            else [
                (x.min_row - 1, x.max_row, x.min_col - 1, x.max_col)
                for x in sheet.merged_cells.ranges
            ]
        )
        return next(
            (
                (r1 + 1, r2, c1 + 1, c2)
                for r1, r2, c1, c2 in ranges
                if r1 < row <= r2 and c1 < col <= c2
            ),
            None,
        )

    def close(self):
        if self.xls:
            self.book.release_resources()
        else:
            self.book.close()


def detect(book):
    found = []
    for sheet in book.sheets:
        title = normalized(book.value(sheet, 4, 13))
        kind = (
            "SEMIPRECIOUS"
            if "半寶石訂購表" in title
            else "CRYSTAL"
            if "晶石訂購表" in title
            else "DIAMOND"
            if "鑽石訂購表" in title
            else "GEMSTONE"
            if "寶石訂購表" in title
            else None
        )
        if not kind:
            continue
        expected = {
            1: "編號",
            2: "石類",
            5: "形狀",
            7: "尺碼",
            9: "級別",
            10: "粒" if kind == "CRYSTAL" else "數量/CT",
        }
        # 編号 uses a simplified 編 in some references; compare semantic anchors.
        for col, label in expected.items():
            actual = normalized(book.value(sheet, 6, col)).replace("编", "編")
            if actual != label:
                fail(
                    f"原始採購表欄位已移動或變更：{get_column_letter(col)}6應為「{label}」"
                )
        found.append((sheet, kind))
    if len(found) != 1:
        fail(
            "請上傳四類原始採購表；每份文件只接受一張有效訂購表，勿改表名標題及欄位結構"
        )
    return found[0]


def parse(content, user):
    from .inquiry_excel import allowed_rooms

    book = None
    try:
        book = FactoryBook(content)
        sheet, kind = detect(book)
        issues = []
        warnings = [
            "請核對原表日期、單號與申請人資料；歷史庫存勾選、價格及簽字不會成為系統確認或批准。"
        ]
        if len(book.sheets) > 1:
            warnings.append("只讀取訂購表；色板等附頁保持原樣，不帶入工單。")

        def get(r, c):
            return book.value(sheet, r, c)

        def text(r, c, key, limit=500):
            v = get(r, c)
            if isinstance(v, bool):
                issues.append(
                    {
                        "cell": f"{get_column_letter(c)}{r}",
                        "field": key,
                        "message": "請填文字或數字，不接受布林值",
                    }
                )
            if isinstance(v, float) and v.is_integer():
                v = int(v)
            value = str(v).strip()
            if len(value) > limit:
                issues.append(
                    {
                        "cell": f"{get_column_letter(c)}{r}",
                        "field": key,
                        "message": f"不可超過{limit}字",
                    }
                )
            return value

        def day(r, c, key):
            value = get(r, c)
            if value == "" or isinstance(value, str) and not value.strip():
                return ""
            try:
                if isinstance(value, (datetime, date)):
                    return value.strftime("%Y-%m-%d")
                value = str(value).strip()
                for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%d/%m/%Y"):
                    try:
                        return datetime.strptime(value, fmt).date().isoformat()
                    except ValueError:
                        pass
                raise ValueError
            except (ValueError, OverflowError):
                issues.append(
                    {
                        "cell": f"{get_column_letter(c)}{r}",
                        "field": key,
                        "message": "日期請填Excel日期、YYYY-MM-DD或日/月/年",
                    }
                )
                return ""

        diamond = kind == "DIAMOND"
        crystal = kind == "CRYSTAL"
        stock_row = 18 if crystal else 17
        if (
            normalized(get(stock_row, 1)) != "編號"
            or normalized(get(stock_row, 2)) != "存貨有沒有石"
        ):
            fail(
                "原表明細或庫存區的位置已變更；請保留原表行數，明細較多時使用多份原表追加匯入"
            )
        cols = {
            "customer": 12 if diamond else 14,
            "order_reference": 14 if diamond else 16,
            "style": 16 if diamond else 18,
            "due_date": 18 if diamond else 20 if crystal else 22,
        }
        for key, c in cols.items():
            wanted = {
                "customer": "客名",
                "order_reference": "柯打NO",
                "style": "款號",
                "due_date": "交貨期",
            }[key]
            if normalized(get(6, c)) != wanted:
                fail(f"原始採購表欄位不符：{get_column_letter(c)}6應為{wanted}")
        rows = range(8, 17) if crystal else range(8, 16)
        price_cols = (
            [(20, "原表廠價"), (21, "原表賣價")] if diamond else [(12, "原表賣價")]
        )
        for c, letter in zip(
            [22, 24, 26] if crystal or diamond else [23, 25, 27], "ABC"
        ):
            price_cols.extend(
                [
                    (c, "原表供應商" + letter + "公司"),
                    (c + 1, "原表供應商" + letter + "價錢"),
                ]
            )
        price_cols.extend(
            [
                (28 if crystal or diamond else 29, "原表購買意向"),
                (29 if crystal or diamond else 30, "原表改石意向"),
            ]
        )
        result = []
        seen = {}
        for r in rows:
            merged = book.merged(sheet, r, 2)
            note_row = bool(merged and merged[3] >= 15)
            if note_row:
                continue
            raw = [text(r, c, "lines") for c in (2, 5, 7, 9, 10, *cols.values())]
            if not any(raw) and not any(text(r, c, "reference") for c, _ in price_cols):
                continue
            stone = text(r, 2, "stone_type", 120)
            if not stone:
                issues.append(
                    {
                        "cell": f"B{r}",
                        "field": "stone_type",
                        "message": "請填石類；不能只有數量或訂單資料",
                    }
                )
            quantity_raw = get(r, 10)
            quantity = ""
            unit = ""
            try:
                if isinstance(quantity_raw, bool):
                    raise ValueError
                match = re.fullmatch(
                    r"\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(CT|CTS|CARATS?|克拉|粒|PCS?|顆|颗|千克|公斤|KG|克|G)?\s*",
                    str(quantity_raw),
                    re.I,
                )
                if not match:
                    raise ValueError
                q = Decimal(match[1])
                suffix = (match[2] or "").upper()
                unit = normalize_unit(suffix) if suffix else "粒" if crystal else "CT"
                if not unit:
                    raise ValueError
                if (
                    not q.is_finite()
                    or not 0 < q < Decimal("10000000000")
                    or q != q.quantize(Decimal(".0001"))
                ):
                    raise ValueError
                quantity = format(q.normalize(), "f")
                if not suffix and not crystal:
                    warnings.append(
                        f"J{r}未另寫單位，依原表「數量/CT」讀為{quantity} CT；若實為粒數，請改填{quantity}粒或帶入後修改單位。"
                    )
            except (ValueError, InvalidOperation):
                issues.append(
                    {
                        "cell": f"J{r}",
                        "field": "quantity",
                        "message": "數量須大於0、最多4位小數；數量/CT欄請明寫單位，例如10粒或1.25CT",
                    }
                )
            note = ""
            if (
                not crystal
                and r + 1 < 16
                and book.merged(sheet, r + 1, 2)
                and book.merged(sheet, r + 1, 2)[3] >= 15
            ):
                note = text(r + 1, 2, "request_note", 3000)
                extra = [
                    get_column_letter(c) + str(r + 1)
                    for c in range(5, 23)
                    if c not in {p[0] for p in price_cols} and text(r + 1, c, "lines")
                ]
                if extra:
                    issues.append(
                        {
                            "cell": extra[0],
                            "field": "lines",
                            "message": "這是合併備註行；石料需求及訂單資料請填上一條完整明細行",
                        }
                    )
            item = {
                "category": kind,
                "stone_type": stone,
                "shape": text(r, 5, "shape"),
                "size": text(r, 7, "size"),
                "grade": text(r, 9, "grade"),
                "quantity": quantity,
                "unit": unit,
                **{
                    k: day(r, c, k) if k.endswith("_date") else text(r, c, k, 120)
                    for k, c in cols.items()
                },
                "order_date": day(r, 21 if crystal else 20, "order_date")
                if not diamond
                else "",
                "description": "；".join(v for v in [stone, text(r, 9, "grade")] if v),
                "specification": "",
                "request_note": note,
                "excel_row": r,
            }
            # Preserve original numeric/pricing intentions as clearly labelled text,
            # not actual quote choices, purchase approval, stock or signatures.
            reference = []
            reference_rows = [r, r + 1] if not crystal and r + 1 < 16 else [r]
            for ref_row in reference_rows:
                for c, label in price_cols:
                    value = text(ref_row, c, "reference", 200)
                    if value:
                        reference.append(
                            label + f"（{get_column_letter(c)}{ref_row}）：" + value
                        )
            if reference:
                item["request_note"] = "；".join(
                    v
                    for v in [note, "原表參考（未經系統確認）：" + "；".join(reference)]
                    if v
                )
            if len(item["description"]) > 500:
                issues.append(
                    {
                        "cell": f"B{r}",
                        "field": "description",
                        "message": "石類及級別合計不可超過500字",
                    }
                )
            if len(item["request_note"]) > 4000:
                issues.append(
                    {
                        "cell": f"B{r + 1}",
                        "field": "request_note",
                        "message": "備註及原表參考合計不可超過4000字",
                    }
                )
            signature = repr({k: v for k, v in item.items() if k != "excel_row"})
            if signature in seen:
                warnings.append(
                    f"第{r}行與第{seen[signature]}行內容相同，請確認是否重複。"
                )
            seen[signature] = r
            result.append(item)
        if not result:
            issues.append(
                {
                    "cell": "B8",
                    "field": "lines",
                    "message": "請至少填寫一條原表石料明細；備註行不當作石料",
                }
            )
        rooms = allowed_rooms(user)
        header = {
            "title": KINDS[kind] + "石料查詢",
            "source_reference": text(4, 27, "source_reference", 100)
            if crystal
            else text(5, 29 if diamond else 28, "source_reference", 100),
            "document_date": day(5, 3, "document_date"),
            "customer": "",
            "style": "",
            "comment": "",
            "applicant_phone": "",
        }
        if len(rooms) == 1:
            header["demand_room"] = rooms[0]
        else:
            warnings.append("原表沒有需求石房欄，請在工單頁選擇本人獲授權的需求石房。")
        if not header["source_reference"]:
            header["source_reference"] = next(
                (x["order_reference"] for x in result if x["order_reference"]), ""
            )
        if not header["source_reference"]:
            warnings.append("原表單號及柯打為空，請在工單頁補填柯打／生產單號後保存。")
        return {
            "header": header,
            "lines": result,
            "issues": issues,
            "warnings": warnings,
            "template_kind": kind,
            "template_version": VERSION,
        }
    except APIError:
        raise
    except Exception:
        fail("無法讀取Excel；請使用四類原始採購表的.xls或.xlsx，勿只更改副檔名")
    finally:
        if book:
            book.close()
