"""Optional, non-mutating Excel adapter for existing inquiry forms.

Import only returns form values. Existing save/submit commands remain the sole
authority for quantities, claims, signatures, audit and workflow transitions.
"""

from .stone_units import same_unit

import json
from datetime import date, datetime
from io import BytesIO
from zipfile import ZipFile, BadZipFile
from xml.etree.ElementTree import ParseError

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.utils.exceptions import InvalidFileException

from .prd_v1 import fail
from ..i18n import translate
from . import (
    inquiries as iq,
    inquiry_claims as claims,
    internal_sourcing as internal,
    inquiry_quotations as quotes,
)

LIMIT = 5 * 1024 * 1024
VERSION = "FACET_STAGE_1"
OFFER = {
    "kind": "供料方式（AVAILABLE直接用／REWORK改造）",
    "source_reference": "來源編號",
    "stone_type": "實際石類",
    "description": "品質說明",
    "shape": "形狀",
    "size": "尺碼",
    "grade": "級別",
    "specification": "其他規格",
    "quantity": "可用數量",
    "unit": "可用單位",
    "input_quantity": "改造投入數量",
    "input_unit": "改造投入單位",
    "rework_plan": "改造方案",
    "target_specification": "改造目標規格",
}
INTERNAL = {
    "supply_room": "供料石房（LF／PY／GEM_FACTORY／HK）",
    "weight": "重量",
    "weight_unit": "重量單位",
}
PRICE = {
    "price": "單價",
    "currency": "幣種",
    "unit": "計價單位",
    "reference": "溝通參考",
    "remarks": "備註",
}
SALES = {
    **PRICE,
    "sales_provider": "銷售提供人",
    "sales_date": "定價日期（YYYY-MM-DD）",
}
QUOTE = {
    **PRICE,
    "supplier_name": "供應商名稱",
    "contact": "聯絡人／方式",
    "quotation_date": "報價日期（YYYY-MM-DD）",
    "channel": "詢價渠道",
    "valid_until": "有效期至（YYYY-MM-DD）",
    "delivery_terms": "交期／供貨條件",
    "supersedes_id": "更正報價ID（選填）",
}
TITLES = {
    "room": "石房查料",
    "internal": "具名核查",
    "sales": "銷售定價",
    "quote": "供應商報價",
}
TITLES["quote-list"] = "供應商報價列表"
TITLES["pricing-bundle"] = "銷售定價及供應商報價"
QUOTE_LIST = {
    "id": "報價ID（原有勿改；新增留空）",
    **{k: v for k, v in QUOTE.items() if k != "supersedes_id"},
}


def context(order, user, args):
    stage = args.get("stage")
    if stage not in TITLES:
        fail("不支援此階段的 Excel 填寫")
    if not iq.is_inquiry(order):
        fail("不是石料查詢工單", 409)
    case = None
    if stage == "room":
        claims.require(
            order,
            user,
            {"room": args.get("room"), "claim_token": args.get("claim_token")},
        )
        lines = [
            order_line
            for order_line in iq.room_lines(order, args.get("room"))
            if not order_line.data.get("retain_confirmations")
        ]
        target = args.get("room")
    elif stage == "internal":
        case = internal.case_for(order, user, args)
        internal.require_checker(order, user, case)
        if case.status != "CHECKING" or not case.data.get("processing_started_at"):
            fail("請先開始具名核查，已確認資料不能直接匯入", 409)
        lines = [
            order_line
            for order_line in iq.lines(order)
            if order_line.id in case.data["line_ids"]
        ]
        target = case.id
    else:
        packet = quotes.packet_for(order, user, args)
        line = quotes.line_for(order, packet, args)
        if stage in {"quote", "quote-list"} and not quotes.sales(order, packet, line):
            fail("請先確認銷售定價，再填供應商報價", 409)
        lines = [line]
        target = packet.id + ":" + line.id
    return stage, lines, target, case


def schema(stage):
    if stage == "quote-list":
        return {"報價列表": QUOTE_LIST}
    if stage in {"sales", "quote"}:
        return {"價格資料": SALES if stage == "sales" else QUOTE}
    return {
        "核查結果": {
            "line_id": "需求明細ID（勿改）",
            "result": "核查結果（PRESENT具備／NONE不具備）",
            "comment": "逐項說明",
        },
        "候選來源": {
            "line_id": "需求明細ID（勿改）",
            **OFFER,
            **(INTERNAL if stage == "internal" else {}),
        },
        "整體說明": {"comment": "核查說明"},
    }


def metadata(order, stage, lines, target):
    return [
        VERSION,
        order.id,
        str(order.version),
        stage,
        target,
        json.dumps([line.id for line in lines]),
    ]


def scalar(value):
    if value is None:
        return ""
    if isinstance(value, (date, datetime)):
        return (
            value.date().isoformat()
            if isinstance(value, datetime)
            else value.isoformat()
        )
    if isinstance(value, (dict, list)):
        fail("Excel 欄位只能填寫文字或數字")
    value = str(value)
    if len(value) > 4000:
        fail("Excel 欄位超過4000字")
    return value


def workbook(order, user, args, values):
    stage, lines, target, case = context(order, user, args)
    if not isinstance(values, dict):
        fail("表單資料格式不正確")
    if stage in {"room", "internal"}:
        values = claims.clean_draft(order, values, internal_case=case)
    if stage in {"quote-list", "pricing-bundle"}:
        from . import quotation_template_excel

        return quotation_template_excel.workbook(order, user, args, values)
    wb = Workbook()
    summary = wb.active
    summary.title = "填寫說明"
    summary.append(["FACET · " + TITLES[stage] + "（選用）", order.number])
    summary.append(["只填本步驟資料；上傳只帶入表單，仍須本人保存或確認。"])
    summary.append(["黃色欄位可填；灰色明細ID勿改。其他工作表不會匯入。"])
    summary.append(["允許未填完後帶回草稿；正式提交仍按網頁必填與數量規則驗證。"])
    summary.append(
        [
            {
                "room": "回覆必填：逐項結果；具備時填來源、實際石類、品質說明、可用量及單位；改造另填投入與方案。",
                "internal": "核查必填：逐項結果、整體說明；具備時填來源明細、供料石房、重量及單位；改造另填投入與方案。",
                "sales": "定價必填：單價、幣種、單位、銷售提供人、日期、溝通參考。備註選填。",
                "quote": "報價必填：供應商名稱、單價、幣種、單位、日期、渠道、溝通參考。聯絡、有效期、交期、更正ID及備註選填。",
                "quote-list": "每行一家報價；必填供應商、單價、幣種、單位、日期、渠道、溝通參考。新增行ID留空，已有ID勿改；行序會帶入列表。刪行代表移除，確認保存後生效。",
            }[stage]
        ]
    )
    summary.append(["日期請填 YYYY-MM-DD；請填值，不使用公式、巨集或外部連結。"])
    summary.append(
        [
            "核查：每個需求在「核查結果」保留一行；具備時在「候選來源」填一或多行，新增來源請複製需求明細ID。"
        ]
    )
    summary.append(
        [
            "報價列表：每行一家供應商，按行序帶入後統一保存；刪除已有行代表移除該報價。"
            if stage == "quote-list"
            else "詢價：每份表對應本項石料的一份定價／供應商報價。"
        ]
    )
    summary.append(
        ["需求明細ID", "石種分類", "石類", "品質／規格", "數量／缺口", "單位"]
    )
    for line in lines:
        summary.append(
            [
                line.id,
                line.category,
                line.stone_type,
                line.description,
                str(case.data["gaps"][line.id] if case else line.quantity),
                line.unit,
            ]
        )
    meta = wb.create_sheet("_對應")
    meta.append(metadata(order, stage, lines, target))
    meta.sheet_state = "veryHidden"
    results = values.get("results", {})
    for name, fields in schema(stage).items():
        ws = wb.create_sheet(name)
        ws.append(list(fields.values()))
        rows = []
        if name == "報價列表":
            rows = values.get("quotes", [])
            if (
                not isinstance(rows, list)
                or len(rows) > 100
                or any(not isinstance(r, dict) for r in rows)
            ):
                fail("報價列表最多100行")
        elif name == "價格資料":
            rows = [values]
        elif name == "核查結果":
            rows = [
                {
                    "line_id": line.id,
                    **{
                        k: v
                        for k, v in results.get(line.id, {}).items()
                        if k in {"result", "comment"}
                    },
                }
                for line in lines
            ]
        elif name == "候選來源":
            for line in lines:
                for offer in results.get(line.id, {}).get("offers", []) or [{}]:
                    rows.append(
                        {
                            **offer,
                            "line_id": line.id,
                            "unit": offer.get("unit", line.unit),
                        }
                    )
        else:
            rows = [{"comment": values.get("comment", "")}]
        for row in rows:
            ws.append([scalar(row.get(k)) for k in fields])
        for col, key in enumerate(fields, 1):
            options = {
                "result": "PRESENT,NONE",
                "kind": "AVAILABLE,REWORK",
                "currency": "HKD,CNY,USD,EUR,JPY,GBP",
                "supply_room": "LF,PY,GEM_FACTORY,HK",
            }.get(key)
            if options:
                dv = DataValidation(
                    type="list", formula1='"' + options + '"', allow_blank=True
                )
                dv.errorTitle = translate("請選擇有效值")
                dv.error = translate("請使用下拉選項")
                dv.showErrorMessage = True
                ws.add_data_validation(dv)
                dv.add(
                    f"{ws.cell(2, col).column_letter}2:{ws.cell(2, col).column_letter}1000"
                )
    for ws in wb:
        if ws == meta:
            continue
        ws.freeze_panes = "B2"
        ws.sheet_view.showGridLines = False
        for row in ws:
            for cell in row:
                # User text must never become executable workbook formulas.
                cell.data_type = "s"
                cell.number_format = "@"
                cell.alignment = Alignment(vertical="top", wrap_text=True)
                cell.font = Font(
                    name="Microsoft JhengHei",
                    size=11,
                    color="FFFFFF" if cell.row == 1 else "183C34",
                    bold=cell.row == 1,
                )
                cell.fill = PatternFill(
                    "solid",
                    fgColor="006B50"
                    if cell.row == 1
                    else "F0F2F0"
                    if cell.column == 1 and ws.title in {"核查結果", "候選來源"}
                    else "FFF8DE",
                )
        for col in ws.columns:
            ws.column_dimensions[col[0].column_letter].width = (
                38 if col[0].column == 1 else 26
            )
        if ws == summary:
            ws.column_dimensions["A"].width = 100
    # Localise schema labels only; editable business data and identifiers stay intact.
    summary.cell(
        1, 1, "FACET · " + translate(TITLES[stage]) + " " + translate("（選用）")
    )
    for sheet in wb.worksheets:
        if sheet.title == "_對應":
            sheet.title = "_metadata"
            continue
        for row in sheet.iter_rows(min_row=1, max_row=9 if sheet is summary else 1):
            for cell in row:
                if isinstance(cell.value, str):
                    cell.value = translate(cell.value)
        sheet.title = translate(sheet.title)
    output = BytesIO()
    wb.save(output)
    return output.getvalue()


def parse(order, user, args, content):
    stage, lines, target, case = context(order, user, args)
    if not content or len(content) > LIMIT:
        fail("請上傳不超過5MB的本步驟 .xlsx")
    try:
        with ZipFile(BytesIO(content)) as archive:
            if (
                sum(f.file_size for f in archive.infolist()) > 25 * 1024 * 1024
                or len(archive.infolist()) > 300
            ):
                fail("Excel 解壓後過大")
            if any(
                "vbaproject" in f.filename.lower()
                or "externallinks/" in f.filename.lower()
                for f in archive.infolist()
            ):
                fail("不接受巨集或外部連結")
        wb = load_workbook(
            BytesIO(content),
            read_only=stage not in {"quote-list", "pricing-bundle"},
            data_only=False,
            keep_links=False,
        )
    except (
        BadZipFile,
        ValueError,
        KeyError,
        OSError,
        ParseError,
        InvalidFileException,
    ):
        fail("無法讀取 Excel，請使用本步驟下載的 .xlsx")
    try:
        if stage in {"quote-list", "pricing-bundle"}:
            from . import quotation_template_excel

            return quotation_template_excel.parse(wb, order, user, args)
        meta_name = "_metadata" if "_metadata" in wb else "_對應"
        if meta_name not in wb:
            fail("缺少工單對應資訊，請下載本步驟表格")
        meta = next(wb[meta_name].iter_rows(values_only=True), ())
        if list(meta) != metadata(order, stage, lines, target):
            fail("工單、步驟或版本已改變；請重新下載最新表格，勿使用舊檔", 409)
        parsed = {}
        preview = []
        for name, fields in schema(stage).items():
            matching = [
                n
                for n in dict.fromkeys(
                    [name, translate(name, "zh-CN"), translate(name, "en-SG")]
                )
                if n in wb
            ]
            if len(matching) != 1:
                fail("缺少或重复工作表：" + name)
            ws = wb[matching[0]]
            legacy_overall = (
                stage == "internal" and name == "整體說明" and ws.max_column == 2
            )
            if ws.max_row > 1001 or (
                ws.max_column > len(fields) and not legacy_overall
            ):
                fail(name + "：最多1000行，不可增加欄位")
            iterator = ws.iter_rows()
            headers = next(iterator, ())
            allowed_headers = [list(fields.values())] + [
                [translate(v, locale) for v in fields.values()]
                for locale in ["zh-CN", "en-SG"]
            ]
            if legacy_overall:
                old_headers = [*fields.values(), "可以運輸（是／否）"]
                allowed_headers = [
                    old_headers,
                    *[
                        [translate(v, locale) for v in old_headers]
                        for locale in ["zh-CN", "en-SG"]
                    ],
                ]
            # Accept the previous stone-room wording in previously downloaded files.
            allowed_headers += [
                [
                    v.replace("供料石房", "供料房")
                    .replace("stone room", "room")
                    .replace("Stone room", "Room")
                    for v in header
                ]
                for header in list(allowed_headers)
            ]
            if [c.value for c in headers] not in allowed_headers:
                fail(name + "：欄位名稱已變更，請使用下載的格式")
            entries = []
            for rownum, row in enumerate(iterator, 2):
                if any(c.data_type in {"f", "e"} for c in row):
                    fail(f"{name} 第{rownum}行：請填值，不接受公式或錯誤值")
                values = {k: scalar(c.value).strip() for k, c in zip(fields, row)}
                if not any(values.values()):
                    continue
                entries.append(values)
                preview.append(
                    {
                        "sheet": name,
                        "row": rownum,
                        "values": "；".join(
                            f"{fields[k]}：{v}" for k, v in values.items() if v
                        ),
                    }
                )
            parsed[name] = entries
        if stage == "quote-list":
            entries = parsed["報價列表"]
            if len(entries) > 100:
                fail("報價列表最多100行")
            active = {
                r.id
                for r in quotes.records(
                    order, quotes.packet_for(order, user, args), "QUOTE", lines[0].id
                )
                if r.status == "RECORDED"
            }
            seen = set()
            for row in entries:
                if not same_unit(row["unit"], lines[0].unit):
                    fail("計價單位不可變更")
                if row["id"]:
                    if row["id"] not in active or row["id"] in seen:
                        fail("報價ID重複或不屬於本項有效報價")
                    seen.add(row["id"])
            values = {"quotes": entries}
        elif stage in {"sales", "quote"}:
            if len(parsed["價格資料"]) != 1:
                fail("本表只接受本項石料的一份定價／報價；多家供應商請分別帶入及保存")
            values = parsed["價格資料"][0]
            if not same_unit(values["unit"], lines[0].unit):
                fail("計價單位不可變更")
            if values.get("supersedes_id") and not any(
                r.id == values["supersedes_id"] and r.status == "RECORDED"
                for r in quotes.records(
                    order, quotes.packet_for(order, user, args), "QUOTE", lines[0].id
                )
            ):
                fail("更正報價不屬於本項有效記錄")
        else:
            expected = {line.id for line in lines}
            results = {}
            for row in parsed["核查結果"]:
                lid = row["line_id"]
                if lid not in expected or lid in results:
                    fail("核查結果含錯誤或重複需求明細ID")
                if row["result"] not in {"", "PRESENT", "NONE"}:
                    fail("核查結果請選 PRESENT 或 NONE")
                results[lid] = {
                    "result": row["result"] or None,
                    "comment": row["comment"],
                    "offers": [],
                }
            if set(results) != expected:
                fail("核查結果不可刪除需求行；無貨請填 NONE")
            for row in parsed["候選來源"]:
                lid = row.pop("line_id")
                if lid not in results:
                    fail("候選來源不屬於本次需求")
                if not any(v for k, v in row.items() if k != "unit"):
                    continue
                if results[lid]["result"] == "NONE":
                    fail("不具備的需求不可同時填寫候選來源")
                if row["kind"] not in {"", "AVAILABLE", "REWORK"}:
                    fail("供料方式請選 AVAILABLE 或 REWORK")
                results[lid]["offers"].append({k: v for k, v in row.items() if v})
            if len(parsed["整體說明"]) > 1:
                fail("整體說明只可有一行")
            overall = next(iter(parsed["整體說明"]), {})
            values = {"results": results, "comment": overall.get("comment", "")}
            values = claims.clean_draft(order, values, internal_case=case)
        return {
            "values": values,
            "preview": preview,
            "notice": translate(
                "只帶入本步驟表單，尚未保存或簽認；其他工作表不會匯入。正式提交時仍須通過原有驗證。"
            ),
        }
    finally:
        wb.close()
