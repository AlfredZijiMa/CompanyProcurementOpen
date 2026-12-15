import { sectionGuidance } from "../features/workOrders/taskWorkspace";
import { describe, expect, it } from "vitest";
import { localizeText } from "./LocalizedText";
import inventory from "./jsx-inventory.json";
import fields from "./fields-pending.json";

describe("display text localization", () => {
  it("translates work-order labels, validation and dynamic message templates", () => {
    expect(localizeText("訂購表 PO／來源單號（如 PO001）", "en-SG")).toBe(
      "Order sheet PO / source reference (e.g. PO001)",
    );
    for (const text of [
      "請先保存石料明細，再儲存工單。",
      "收合明細",
      "展開明細",
      "確認正式提交查詢工單？",
      "請選擇有效幣種",
      "處理人：{value0}",
      "{value0}（留空沿用表頭）",
    ]) {
      expect(localizeText(text, "en-SG"), text).not.toMatch(/[\u3400-\u9fff]/);
    }
    expect(localizeText("處理人：{value0}", "en-SG")).toBe("Handler: {value0}");
    expect(localizeText("PO001", "en-SG")).toBe("PO001");
  });
  it("uses Refresh and 刷新 for every legacy refresh button label", () => {
    for (const label of ["刷新", "重新整理", "重新載入", "重新整理處理狀態", "重新載入流程"]) {
      expect(localizeText(label, "zh-CN")).toBe("刷新");
      expect(localizeText(label, "en-SG")).toBe("Refresh");
    }
  });
  it("translates numeric Excel statuses and notices without altering business data", () => {
    expect(localizeText("已讀取 12條", "en-SG")).toBe("Read 12 stone lines");
    expect(localizeText("已讀取 12條", "zh-CN")).toBe("已读取 12条");
    expect(localizeText("第12行與第8行內容相同，請確認是否重複。", "en-SG")).toBe(
      "Row 12 matches row 8. Check whether it is a duplicate.",
    );
    expect(localizeText("不可超過120字", "en-SG")).toBe("Must not exceed 120 characters");
    expect(
      localizeText(
        "J8未另寫單位，依原表「數量/CT」讀為1.25 CT；若實為粒數，請改填1.25粒或帶入後修改單位。",
        "en-SG",
      ),
    ).toContain("1.25 CT");
    expect(
      localizeText(
        "J8未另寫單位，依原表「數量/CT」讀為1.25 CT；若實為粒數，請改填1.25粒或帶入後修改單位。",
        "en-SG",
      ),
    ).not.toMatch(/[\u3400-\u9fff]/);
    expect(localizeText("MIN-C-20261103", "en-SG")).toBe("MIN-C-20261103");
  });
  it("uses the company name published on the official contact page", () => {
    expect(localizeText("棱光珠宝有限公司", "en-SG")).toBe("Facet Demo Co.");
    expect(localizeText("棱光珠宝有限公司 · 本平台仅供内部授权人员使用", "en-SG")).toBe(
      "Facet Demo Co. · For authorised internal use only",
    );
  });
  it("uses natural simplified Chinese for account controls", () => {
    expect(localizeText("登入", "zh-CN")).toBe("登录");
    expect(localizeText("登出", "zh-CN")).toBe("退出登录");
    expect(localizeText("帳號", "zh-CN")).toBe("账号");
    expect(localizeText("请输入帐号", "en-SG")).toBe(localizeText("请输入账号", "en-SG"));
  });
  it("converts traditional Chinese display text to simplified Chinese", () => {
    expect(localizeText("供應商報價記錄", "zh-CN")).toBe("供应商报价记录");
  });
  it("uses the English catalog for translated text", () => {
    expect(localizeText("供應商報價記錄", "en-SG")).toBe("Supplier quotation history");
  });
  it("preserves numbers and placeholders during Chinese conversion", () => {
    expect(localizeText("報價 ${price} SGD 1,234.50", "zh-CN")).toBe("报价 ${price} SGD 1,234.50");
  });
  it("keeps an untranslated message readable", () => {
    expect(localizeText("未翻譯的訊息", "en-SG")).toBe("未翻译的讯息");
  });
  it("has English translations for the migrated page and field inventories", () => {
    for (const source of [...inventory, ...fields]) {
      expect(localizeText(source, "en-SG"), source).not.toMatch(/[\u3400-\u9fff]/);
    }
  });
  it("preserves whitespace around translated inline fragments", () => {
    expect(localizeText(" 已保存 ", "en-SG")).toBe(" Saved ");
  });
});

it("clarifies stone-room wording for current and historical UI labels", () => {
  for (const text of ["本房查料", "本石房查料"]) {
    expect(localizeText(text, "zh-CN")).toBe("本石房查料");
    expect(localizeText(text, "en-SG")).toContain("stone room");
  }
  expect(localizeText("全部同房人员（自由接手）", "zh-CN")).toBe("全部同一石房人员（自由接手）");
  expect(localizeText("全部同一石房人员（自由接手）", "en-SG")).toContain("same stone room");
  expect(localizeText("需求房：", "zh-CN")).toBe("需求石房：");
  expect(localizeText("{room}：逐项查询及可用石料确认", "en-SG")).toContain("{room}");
});

it("translates work-order guidance and quotation progress in English", () => {
  const labels = [
    ...Object.values(sectionGuidance).flatMap((section) => [section.title, section.description]),
    "確認售價",
    "選商核對",
    "回交發起人",
  ];
  for (const label of labels) expect(localizeText(label, "en-SG"), label).not.toMatch(/[\u3400-\u9fff]/);
  expect(localizeText("確認售價", "en-SG")).toBe("Confirm selling price");
});
