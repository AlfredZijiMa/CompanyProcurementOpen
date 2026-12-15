import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { display, label, newKey, referenceOptions, localDateTime } from "./domain";
import type { Order } from "./domain";
import PrintSummary from "./PrintSummary";

const order: Order = {
  id: "order",
  number: "WO-001",
  title: "正式測試",
  source_reference: "000123",
  status: "INVENTORY",
  version: 1,
  policy: { version: 1 },
  data: { demand_room: "LF" },
  people: { "8": "采购乙" },
  lines: [
    {
      id: "line",
      status: "",
      category: "CRYSTAL",
      stone_type: "晶石",
      description: "原需求",
      quantity: "10.0000",
      unit: "CT",
      supplied: "0.0000",
      gap: "10.0000",
      buyer_id: 8,
      revision: 1,
      data: {},
    },
  ],
  packets: [],
  resources: [],
  allocations: [],
  tasks: [],
  actions: [],
  events: [],
  files: [
    {
      id: "ready",
      purpose: "SOURCE",
      original_name: "原單.xlsx",
      status: "READY",
      sha256: "abc",
      size: 20,
    },
    {
      id: "quarantine",
      purpose: "SOURCE",
      original_name: "未檢查.xlsx",
      status: "QUARANTINED",
      sha256: "def",
      size: 20,
    },
  ],
};

describe("正式PRD v1 工單呈現", () => {
  it("繁體中文區分三路結案及各具名審批角色", () => {
    expect(label("CLOSED_STOCK")).toBe("库存供料完成");
    expect(label("CLOSED_INTERNAL")).toBe("晶石内调完成");
    expect(label("BOSS_APPROVER")).not.toBe(label("FINAL_APPROVER"));
  });
  it("保留零值與帶前導零來源號碼", () => {
    expect(display(0)).toBe("0");
    expect(display("000123")).toBe("000123");
    expect(display(null)).toBe("—");
  });
  it("未檢查附件不能被選作正式證據", () => {
    expect(referenceOptions("files", order).map((r) => r.value)).toEqual(["ready"]);
  });
  it("原生內網HTTP不依賴secure-context randomUUID產生冪等鍵", () => {
    const keys = Array.from({ length: 20 }, newKey);
    expect(keys.every((k) => /^[a-f0-9]{48}$/.test(k))).toBe(true);
    expect(new Set(keys).size).toBe(20);
  });
  it("打印直接包含未開啟分頁的原需求與具名責任人", () => {
    const html = renderToStaticMarkup(<PrintSummary order={order} />);
    expect(html).toContain("000123");
    expect(html).toContain("原需求");
    expect(html).toContain("采购乙");
    expect(html).toContain("打印不是新的业务批准");
  });
  it("代理期限由UTC轉本機顯示再儲存不偏移八小時", () => {
    const source = "2026-10-16T00:00:00Z";
    expect(new Date(localDateTime(source)).getTime()).toBe(Date.parse(source));
    expect(localDateTime("2026-10-16T00:00:00")).toBe(localDateTime(source));
  });
});
