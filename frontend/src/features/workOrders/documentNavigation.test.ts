import { describe, it, expect } from "vitest";
import {
  documentTitle,
  documentUrl,
  taskDocumentUrl,
  taskSection,
  processingUrl,
} from "./documentNavigation";

describe("獨立唯讀原表與同頁工單處理的連結", () => {
  it.each([
    ["CRYSTAL", "晶石訂購表"],
    ["DIAMOND", "鑽石訂購表"],
    ["GEMSTONE", "寶石訂購表"],
    ["SEMIPRECIOUS", "半寶石訂購表"],
  ])("保留%s表名", (category, title) => expect(documentTitle([{ category }])).toBe(title));
  it("混合石類及空單採通用表名", () => {
    expect(documentTitle([{ category: "CRYSTAL" }, { category: "GEMSTONE" }])).toBe("石類訂購表");
    expect(documentTitle([])).toBe("石類訂購表");
  });
  it.each([
    ["diamond_boss", "diamond"],
    ["diamond_receipt", "diamond"],
    ["diamond_request", "diamond"],
    ["inquiry_close", "adoption"],
    ["inquiry_adopt", "adoption"],
    ["internal_start", "internal"],
    ["billing_initialize", "billing"],
    ["fulfil_initialize", "fulfilment"],
    ["inquiry_reply", "room"],
    ["internal_check", "internal"],
    ["internal-receive", "internal"],
    ["external_signoff", "external"],
    ["adopt", "adoption"],
    ["quote", "action"],
  ])("按操作分類而不改待辦身份：%s", (action, section) => expect(taskSection(action)).toBe(section));
  it("保留具體待辦操作、目標、石房；同單不同項不會合併", () => {
    const task = {
      order_id: "a".repeat(32),
      action: "external_signoff",
      target_id: "item-1",
      room: "PY",
    };
    const link = taskDocumentUrl(task);
    const url = new URL(link, "https://local.invalid");
    expect(url.pathname).toBe(`/work-orders/${task.order_id}`);
    expect(url.searchParams.get("target")).toBe("item-1");
    expect(url.searchParams.get("room")).toBe("PY");
    expect(url.searchParams.get("section")).toBe("external");
    expect(link).not.toBe(taskDocumentUrl({ ...task, target_id: "item-2" }));
  });
  it("空參數不產生多餘查詢；特殊值編碼而不當成路由", () => {
    expect(documentUrl("abc")).toBe("/work-orders/abc/form");
    expect(processingUrl("abc", { section: "room" })).toBe("/work-orders/abc?section=room");
    expect(
      new URL(documentUrl("abc", { target: "a&room=HK" }), "https://local.invalid").searchParams.get(
        "target",
      ),
    ).toBe("a&room=HK");
  });
});
