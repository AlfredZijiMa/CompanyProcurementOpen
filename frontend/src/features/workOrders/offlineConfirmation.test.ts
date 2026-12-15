import { describe, it, expect } from "vitest";
import { offlineConfirmation as hint } from "./offlineConfirmation";

describe("offline confirmation scope", () => {
  it("keeps checking and shipping offline, with no attachment requirement", () => {
    expect(hint.check).toContain("線下完成");
    expect(hint.ship).toContain("流程單、對貨及運輸交接");
    for (const text of [hint.check, hint.review, hint.ship]) expect(text).toContain("毋須上傳附件");
  });
  it("makes the existing submission the operator confirmation, not another person signature", () => {
    expect(hint.review).toContain("確認提交即表示");
    expect(hint.review).toContain("不代替其他人簽署");
  });
  it("keeps the second signoff round separate and unordered without bypassing its gate", () => {
    expect(hint.signoff).toContain("與前段查料分開留痕");
    expect(hint.signoff).toContain("任意順序");
    expect(hint.signoff).toContain("全部確認後才可提交詢價");
  });
});

import { localizeText } from "../../i18n/LocalizedText";
it("translates all shared offline confirmation hints into English and simplified Chinese", () => {
  for (const text of Object.values(hint)) {
    expect(localizeText(text, "en-SG")).not.toMatch(/[㐀-鿿]/);
    expect(localizeText(text, "zh-CN")).not.toMatch(/[請線寶廠確認傳運輸單對貨資簽]/);
  }
});
