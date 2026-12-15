import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import OrderDocumentSheet from "./OrderDocumentSheet";
import type { Order } from "./domain";

const sample = (): Order => ({
  id: "order",
  number: "WO-001",
  title: "原表測試",
  source_reference: "000123",
  status: "PROCUREMENT",
  version: 3,
  policy: {},
  data: { demand_room: "LF" },
  people: { "1": "具名審批人" },
  actions: [],
  tasks: [],
  files: [],
  allocations: [],
  events: [],
  lines: [
    {
      id: "line",
      status: "OPEN",
      category: "GEMSTONE",
      stone_type: "藍寶石",
      description: "圓形A級",
      quantity: "2",
      unit: "粒",
      gap: "2",
      supplied: "0",
      buyer_id: 1,
      revision: 1,
      data: { size: "3mm" },
    },
  ],
  packets: [
    {
      id: "packet",
      buyer_id: 1,
      status: "PURCHASE_AUTHORIZED",
      revision: 2,
      snapshot: null,
      snapshot_hash: "hash",
      data: {},
    },
  ],
  resources: [
    {
      id: "approval",
      packet_id: "packet",
      kind: "APPROVAL",
      status: "APPROVED",
      actor_id: 1,
      created_at: "2026-10-26T02:00:00Z",
      data: { stage: "A", revision: 1, remarks: "舊版已批准" },
    },
  ],
});

describe("原表只讀簽認必須區分版次及真實時間", () => {
  it("顯示姓名及香港時間，舊批准不冒充本版批准", () => {
    const html = renderToStaticMarkup(<OrderDocumentSheet order={sample()} />);
    expect(html).toContain("寶石訂購表");
    expect(html).toContain("具名審批人");
    expect(html).toContain("10:00:00 HKT");
    expect(html).toContain("A预审");
    expect(html).toContain("历史版，不代表本版批准");
    expect(html).not.toContain("<form");
  });
  it("同版簽認不標成歷史，優先使用實際簽認時間", () => {
    const order = sample();
    order.resources[0].data = { stage: "B", revision: 2, signed_at: "2026-10-26T03:00:00Z" };
    const html = renderToStaticMarkup(<OrderDocumentSheet order={order} />);
    expect(html).toContain("B终审");
    expect(html).toContain("11:00:00 HKT");
    expect(html).not.toContain("历史版，不代表本版批准");
  });
  it("沒有授權記錄不製造簽名，資料文字經React轉義", () => {
    const order = sample();
    order.resources = [];
    order.packets = [];
    order.lines[0].description = "<script>bad()</script>";
    const html = renderToStaticMarkup(<OrderDocumentSheet order={order} />);
    expect(html).toContain("尚无可查阅的前序确认记录");
    expect(html).not.toContain("具名審批人");
    expect(html).not.toContain("<script>");
  });
});
