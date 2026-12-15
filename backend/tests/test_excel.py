"""Generated purchase sheets are editable without any private reference files."""

from io import BytesIO

import pytest
import xlrd
from openpyxl import load_workbook
from xlutils.copy import copy

from backend.app.services.inquiry_excel import KINDS
from backend.app.services.demo_sheet import stage_sheet
from backend.app.services.factory_inquiry_excel import FactoryBook, detect

ENDPOINT = "/api/v1/work-inquiries/excel"


def preview(client, token, content, extension="xlsx"):
    return client.post(
        f"{ENDPOINT}/preview?filename=example.{extension}",
        data=content,
        content_type="application/octet-stream",
        headers={"X-CSRF-Token": token},
    )


@pytest.mark.parametrize("kind", ["UNIFIED", *KINDS])
def test_template_round_trip(api, kind):
    client, token = api.session("requester")
    response = client.get(f"{ENDPOINT}/templates/{kind}.xlsx")
    assert response.status_code == 200
    book = load_workbook(BytesIO(response.data))
    assert book["_範本識別"]["B1"].value == kind
    sheet = book.active
    assert sheet["C10"].value is None
    assert sheet.freeze_panes == "D10"
    assert sheet["A9"].fill.fgColor.rgb.endswith("901729")
    assert book["_範本識別"].sheet_state == "hidden"
    for cell, value in {
        "B4": "DEMO-TEST",
        "J4": "LF",
        "B7": "PY",
        "C10": "Sample",
        "G10": 5,
        "H10": "CT",
        "N10": "Grade A",
    }.items():
        sheet[cell] = value
    if kind == "UNIFIED":
        sheet["B10"] = "天然鑽石"
    stream = BytesIO()
    book.save(stream)
    book.close()
    result = preview(client, token, stream.getvalue())
    assert result.status_code == 200, result.json
    data = result.json["data"]
    assert not data["issues"]
    assert data["header"]["source_reference"] == "DEMO-TEST"
    assert data["lines"][0]["quantity"] == "5"
    assert data["storage"] == "memory_only"
    assert "no-store" in result.headers["Cache-Control"]


@pytest.mark.parametrize("kind", KINDS)
def test_factory_xls_round_trip(api, kind):
    client, token = api.session("requester")
    download = client.get(f"{ENDPOINT}/templates/{kind}.xls")
    assert download.status_code == 200
    book = copy(xlrd.open_workbook(file_contents=download.data, formatting_info=True))
    sheet = book.get_sheet(0)
    sheet.write(7, 1, "Sample")
    sheet.write(7, 9, "1.75CT")
    stream = BytesIO()
    book.save(stream)
    result = preview(client, token, stream.getvalue(), "xls")
    assert result.status_code == 200, result.json
    data = result.json["data"]
    assert not data["issues"]
    assert data["lines"][0]["category"] == kind
    assert data["lines"][0]["quantity"] == "1.75"


@pytest.mark.parametrize("kind", KINDS)
def test_generated_stage_form(kind):
    stream = BytesIO()
    stage_sheet(kind).save(stream)
    book = FactoryBook(stream.getvalue())
    try:
        assert detect(book)[1] == kind
    finally:
        book.close()


def test_excel_boundaries(api):
    client, token = api.session("requester")
    content = client.get(f"{ENDPOINT}/templates/UNIFIED.xlsx").data
    assert preview(client, token, content, "xls").status_code == 422
    book = load_workbook(BytesIO(content))
    book.active["G10"] = "=SUM(1,2)"
    invalid = BytesIO()
    book.save(invalid)
    assert preview(client, token, invalid.getvalue()).status_code == 422
    # The source application only enables demand import. Validation stays in the UI.
    response = client.post(
        "/api/v1/work-inquiries/sample/stage-excel/room-download",
        headers={"X-CSRF-Token": token},
    )
    assert response.status_code == 410


def test_room_labels_can_be_entered_in_both_scripts():
    from backend.app.services.inquiry_excel import room_list

    assert room_list("岚枫、璞云、宝石厂、香港") == ["LF", "PY", "GEM_FACTORY", "HK"]
    assert room_list("嵐楓、璞雲、寶石廠、香港") == ["LF", "PY", "GEM_FACTORY", "HK"]
    assert room_list("LF, PY, GF, HK") == ["LF", "PY", "GEM_FACTORY", "HK"]
