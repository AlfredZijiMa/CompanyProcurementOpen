import { describe, it, expect } from "vitest";
import { excelRows, excelBatchProblem } from "./excelImport";
import type { ExcelPreview } from "./excelImport";

const sample = (sha256 = "a"): ExcelPreview => ({
  filename: `${sha256}.xlsx`,
  sha256,
  template_kind: "GEMSTONE",
  storage: "memory_only",
  issues: [],
  warnings: [],
  header: {
    title: "需求",
    source_reference: "000123",
    customer: "客名",
    style: "款號",
    comment: "原表備註",
    query_rooms: ["PY"],
    demand_room: "LF",
  },
  lines: [
    {
      excel_row: 10,
      category: "GEMSTONE",
      stone_type: "藍寶石",
      shape: "圓",
      size: "3mm",
      grade: "A",
      quantity: "2.5000",
      unit: "粒",
      description: "藍色",
      specification: "其他",
      order_date: "2026-10-26",
      due_date: "2026-11-05",
      customer: "",
      order_reference: "",
      style: "",
      query_rooms: [],
    },
  ],
});

describe("Excel multi-file data mapping", () => {
  it("preserves every template detail and materializes file defaults without mutating preview", () => {
    const p = sample();
    const before = JSON.stringify(p);
    const rows = excelRows(p);
    expect(rows).toEqual([
      {
        category: "GEMSTONE",
        stone_type: "藍寶石",
        shape: "圓",
        size: "3mm",
        grade: "A",
        quantity: "2.5000",
        unit: "粒",
        description: "藍色",
        specification: "其他",
        order_date: "2026-10-26",
        due_date: "2026-11-05",
        customer: "客名",
        order_reference: "000123",
        style: "款號",
        query_rooms: ["PY"],
        request_note: "原表備註",
      },
    ]);
    expect(JSON.stringify(p)).toBe(before);
  });
  it("retains each workbook defaults separately instead of replacing them with chosen global header", () => {
    const a = sample(),
      b = sample("b");
    b.header = {
      ...b.header,
      customer: "B客名",
      source_reference: "B000",
      style: "B款號",
      query_rooms: ["HK"],
      comment: "B備註".repeat(1000),
    };
    expect(
      [a, b]
        .flatMap(excelRows)
        .map((r) => [r.customer, r.order_reference, r.style, r.query_rooms, r.request_note]),
    ).toEqual([
      ["客名", "000123", "款號", ["PY"], "原表備註"],
      ["B客名", "B000", "B款號", ["HK"], "B備註".repeat(1000)],
    ]);
  });
  it("prefers explicit row fields over workbook defaults", () => {
    const p = sample();
    p.lines[0] = {
      ...p.lines[0],
      customer: "行客名",
      order_reference: "行柯打",
      style: "行款號",
      query_rooms: ["HK", "PY"],
    };
    expect(excelRows(p)[0]).toMatchObject({
      customer: "行客名",
      order_reference: "行柯打",
      style: "行款號",
      query_rooms: ["HK", "PY"],
    });
  });
  it("blank room defaults remain inherited from the final order", () => {
    const p = sample();
    p.header.query_rooms = [];
    delete p.lines[0].query_rooms;
    expect(excelRows(p)[0]).not.toHaveProperty("query_rooms");
  });
  it("preserves factory per-item notes and reference prices when adding a file-level note", () => {
    const p = sample();
    p.filename = "寶石原表.xls";
    p.lines[0].request_note = "原表備註；原表參考（未經系統確認）：原表賣價：150";
    expect(excelRows(p)[0].request_note).toBe(p.lines[0].request_note + "；原表備註");
  });
  it("allows distinct valid files and rejects repeated fingerprints even with changed filenames", () => {
    expect(excelBatchProblem([sample(), sample("b")], [])).toBe("");
    expect(excelBatchProblem([sample(), { ...sample(), filename: "別名.xlsx" }], [])).toContain("重复");
    expect(excelBatchProblem([sample()], ["a"])).toContain("已带入");
  });
  it("blocks mixed rooms and mismatches without forcing a new blank header", () => {
    const b = sample("b");
    b.header.demand_room = "PY";
    expect(excelBatchProblem([sample(), b], [])).toContain("需求石房不同");
    expect(excelBatchProblem([b], [], "LF")).toContain("目前工單不同");
    expect(excelBatchProblem([sample()], [], "LF")).toBe("");
  });
  it("rejects invalid, empty or old disk-backed preview responses", () => {
    const p = sample();
    p.issues = [{ cell: "G10", field: "quantity", message: "必填" }];
    expect(excelBatchProblem([p], [])).not.toBe("");
    expect(excelBatchProblem([{ ...sample(), lines: [] }], [])).not.toBe("");
    expect(excelBatchProblem([{ ...sample(), storage: "disk" as "memory_only" }], [])).not.toBe("");
  });
});
