import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import StaticOrderDocument from "./StaticOrderDocument";
import OrderDocumentSheet from "./OrderDocumentSheet";
import type { Order } from "./domain";

const sample = (): Order => ({
  id: "o",
  number: "WO-01",
  title: "原表測試",
  source_reference: "001",
  status: "PROCUREMENT",
  version: 7,
  policy: {},
  data: {},
  people: { "2": "實際確認人" },
  actions: ["quote"],
  tasks: [],
  files: [],
  allocations: [],
  events: [],
  packets: [],
  lines: [
    {
      id: "line",
      status: "OPEN",
      category: "GEMSTONE",
      stone_type: "藍寶石",
      description: "品質A",
      quantity: "2",
      unit: "粒",
      gap: "2",
      supplied: "0",
      buyer_id: 2,
      revision: 1,
      data: {},
    },
  ],
  resources: [
    {
      id: "sign",
      kind: "INVENTORY",
      status: "CONFIRMED",
      actor_id: 2,
      created_at: "2026-10-26T02:00:00Z",
      data: { comment: "本人核對" },
    },
  ],
});

describe("完整原表唯讀展示與操作隔離", () => {
  it("即使本人有操作權限，展示也不生成處理／認領／輸入入口", () => {
    const order = sample();
    const html = renderToStaticMarkup(
      <StaticOrderDocument order={order}>
        <OrderDocumentSheet order={order} />
      </StaticOrderDocument>,
    );
    for (const token of [
      "寶石訂購表",
      "打印／另存PDF",
      "汇出完整申请表",
      "已保存版本 7",
      "實際確認人",
      "本人核對",
    ])
      expect(html).toContain(token);
    for (const forbidden of [
      "<form",
      "<input",
      "<textarea",
      "<select",
      "開始處理",
      "正式提交工單",
      "釋放／轉派",
    ])
      expect(html).not.toContain(forbidden);
  });
  it("展示明確標示保存邊界，不把未保存變更列為正式確認", () => {
    const order = sample();
    const html = renderToStaticMarkup(
      <StaticOrderDocument order={order}>
        <OrderDocumentSheet order={order} />
      </StaticOrderDocument>,
    );
    expect(html).toContain("若处理页有未保存变更");
    expect(html).toContain("不会认领或提交工单");
    expect(html).toContain("10:00:00 HKT");
  });
  it("顯示使用者文字時保留轉義，不執行原始HTML", () => {
    const order = sample();
    order.lines[0].description = "<script>bad()</script>";
    const html = renderToStaticMarkup(
      <StaticOrderDocument order={order}>
        <OrderDocumentSheet order={order} />
      </StaticOrderDocument>,
    );
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>bad()");
  });
});
