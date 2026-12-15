import { describe, expect, it } from "vitest";
import { localizeText } from "../i18n/LocalizedText";
import { notificationCopy } from "./notificationCopy";

function renderCopy(title: string, message: string, language: string) {
  return notificationCopy({ title, message }, (text, values = {}) =>
    localizeText(text, language).replace(/\{(\w+)\}/g, (_, key) => String(values[key])),
  );
}

describe("stored notification display", () => {
  const number = "UAT-IQ-20261119-0B6C630C";
  const title = "新增待辦 · " + number;
  it("renders existing notifications in either language using the same stored values", () => {
    const text = "內部供料：核對實收數量／重量及是否符合需求";
    expect(renderCopy(title, text, "zh-CN")).toEqual({
      title: "新增待办 · " + number,
      message: "内部供料：核对实收数量／重量及是否符合需求",
    });
    expect(renderCopy(title, text, "en-SG")).toEqual({
      title: "New task · " + number,
      message:
        "Internal supply: verify the quantity and weight received and check that the stones meet the requirements.",
    });
    for (const body of [
      "必要簽回已完成：提交外購申請",
      "核查已返回，處理剩餘缺口外購申請",
      "石房核查已返回：處理缺口並派發具名核查",
    ]) {
      expect(renderCopy(title, body, "en-SG").message).not.toMatch(/[\u3400-\u9fff]/);
    }
  });
  it("keeps sender names and external references intact", () => {
    expect(
      renderCopy("購買跟進 · " + number, "[UAT] 示例买手 請你跟進本子單的線下購買。", "en-SG"),
    ).toEqual({
      title: "Purchase follow-up · " + number,
      message: "[UAT] 示例买手 asked you to follow up on the offline purchase for this sub-order.",
    });
    expect(renderCopy(title, "已購買，待登記送貨 · 寶石-001", "en-SG").message).toBe(
      "Purchased; awaiting delivery registration · 寶石-001",
    );
  });
});
