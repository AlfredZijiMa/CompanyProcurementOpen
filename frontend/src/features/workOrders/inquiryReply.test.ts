import { describe, it, expect } from "vitest";
import { duplicateSource, replyItem } from "./inquiryReply";

describe("兩層石房查詢回覆", () => {
  it("同一需求候選來源重複會識別，忽略首尾空格但不誤判自身", () => {
    const offers = [{ source_reference: "batch-1" }, { source_reference: " batch-1 " }];
    expect(duplicateSource(offers, 1, "batch-1")).toBe(true);
    expect(duplicateSource(offers, 0, " batch-1 ")).toBe(true);
    expect(duplicateSource(offers, 1, "batch-2")).toBe(false);
    expect(duplicateSource([offers[0]], 0, "batch-1")).toBe(false);
    expect(duplicateSource(offers, 1, "")).toBe(false);
  });
  it("不具備不提交暫存候選明細，但保留備註", () => {
    expect(
      replyItem("L", { result: "NONE", offers: [{ kind: "AVAILABLE" }], comment: "未找到" }),
    ).toEqual({ line_id: "L", result: "NONE", offers: [], comment: "未找到" });
  });
  it.each(["AVAILABLE", "REWORK"])("具備時依候選配石方式產生結果：%s", (kind) => {
    expect(replyItem("L", { result: "PRESENT", offers: [{ kind, quantity: "4" }] }).result).toBe(kind);
  });
  it("同一需求可混合直接可用及可改造，不需要再選第三個條件", () => {
    const result = replyItem("L", {
      result: "PRESENT",
      offers: [
        { kind: "AVAILABLE", quantity: "4" },
        { kind: "REWORK", quantity: "6" },
      ],
    });
    expect(result.result).toBe("MIXED");
    expect(result.offers).toHaveLength(2);
  });
  it("改為直接可用時不提交隱藏的改造欄位，亦不清除表單暫存值", () => {
    const candidate = {
      kind: "AVAILABLE",
      quantity: "4",
      rework_plan: "暫存方案",
      input_quantity: "6",
      input_unit: "粒",
      target_specification: "3mm",
    };
    expect(replyItem("L", { result: "PRESENT", offers: [candidate] }).offers).toEqual([
      { kind: "AVAILABLE", quantity: "4" },
    ]);
    expect(candidate.rework_plan).toBe("暫存方案");
  });
  it("具備不能提交空白或無效的配石方式", () => {
    expect(() => replyItem("L", { result: "PRESENT", offers: [] })).toThrow();
    expect(() => replyItem("L", { result: "PRESENT", offers: [{ kind: "INVALID" }] })).toThrow();
  });
});
