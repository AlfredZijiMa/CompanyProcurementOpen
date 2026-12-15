"""Clean-room purchase forms with the cell positions expected by the importer."""

from io import BytesIO

import xlwt
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from .inquiry_excel import KINDS
from .prd_v1 import fail


def headings(kind):
    if kind not in KINDS:
        fail("請選擇晶石、鑽石、寶石或半寶石範本")
    crystal = kind == "CRYSTAL"
    diamond = kind == "DIAMOND"
    stock_row = 18 if crystal else 17
    headers = {
        1: "編號",
        2: "石類",
        5: "形狀",
        7: "尺碼",
        9: "級別",
        10: "粒" if crystal else "數量/CT",
        12 if diamond else 14: "客名",
        14 if diamond else 16: "柯打NO",
        16 if diamond else 18: "款號",
        18 if diamond else 20 if crystal else 22: "交貨期",
        21 if diamond else 12: "賣價",
    }
    if diamond:
        headers[20] = "廠價"
    else:
        headers[21 if crystal else 20] = "開單期"
    start = 22 if crystal or diamond else 23
    for index, letter in enumerate("ABC"):
        headers[start + index * 2] = f"供應商 {letter}"
        headers[start + index * 2 + 1] = "價錢"

    yield 1, 1, "FACET"
    yield 4, 13, KINDS[kind] + "訂購表"
    yield 5, 2, "日期"
    yield (4 if crystal else 5), (26 if crystal else 28 if diamond else 27), "PO"
    for col, text in headers.items():
        yield 6, col, text
    for row in range(8, stock_row - 1):
        yield row, 1, row - 7
    yield stock_row, 1, "編號"
    yield stock_row, 2, "存貨有沒有石"


def stage_sheet(kind):
    book = Workbook()
    sheet = book.active
    for row, col, value in headings(kind):
        cell = sheet.cell(row, col, value)
        if row == 6:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="901729")
        elif row < 6:
            cell.font = Font(bold=True, color="901729")
    sheet.title = KINDS[kind]
    for col in range(1, 31):
        sheet.column_dimensions[get_column_letter(col)].width = 16
    sheet.freeze_panes = "C8"
    return book


def factory_xls(kind):
    """Supply legacy BIFF8 downloads without storing a workbook in the repo."""
    book = xlwt.Workbook()
    sheet = book.add_sheet("FACET")
    header = xlwt.easyxf(
        "font: bold on, colour white; pattern: pattern solid, fore_colour dark_red;"
    )
    for row, col, value in headings(kind):
        sheet.write(
            row - 1, col - 1, value, header if row == 6 else xlwt.Style.default_style
        )
        sheet.col(col - 1).width = 16 * 256
    sheet.set_panes_frozen(True)
    sheet.set_horz_split_pos(7)
    sheet.set_vert_split_pos(2)
    out = BytesIO()
    book.save(out)
    return out.getvalue()
