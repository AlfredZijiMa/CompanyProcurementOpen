import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import TaskOperation from "./TaskOperation";

describe("待办显示业务操作及对应石料", () => {
  const item = {
    line_id: "private-id",
    index: 1,
    stone_type: "藍寶石",
    description: "圓形",
    size: "3mm",
    quantity: "10.0000",
    unit: "PCS",
  };
  it("同工单两项查询不再显示为相同行", () => {
    const first = renderToStaticMarkup(
      <TaskOperation task={{ label: "逐項查詢石料並回覆", task_items: [item] }} />,
    );
    const second = renderToStaticMarkup(
      <TaskOperation
        task={{ label: "逐项查询石料并回复", task_items: [{ ...item, index: 2, stone_type: "红宝石" }] }}
      />,
    );
    expect(first).toContain("逐项查询石料并回复");
    expect(first.replace(/<[^>]*>/g, "")).toContain("石料 1 · 藍寶石 · 3mm · 10.00 · PCS");
    expect(second).toContain("石料 2 · 红宝石");
    expect(first).not.toEqual(second);
    expect(first).not.toContain("private-id");
  });
  it("一个子单多条石料全部列出，旧资料无明细仍显示操作", () => {
    const html = renderToStaticMarkup(
      <TaskOperation
        task={{ label: "核对实收", task_items: [item, { ...item, line_id: "second", index: 2 }] }}
      />,
    );
    expect(html.match(/task-item-detail/g)).toHaveLength(2);
    expect(renderToStaticMarkup(<TaskOperation task={{ label: "既有操作" }} />)).toContain("既有操作");
  });
  it("使用者填写的文字经React转义", () => {
    const html = renderToStaticMarkup(
      <TaskOperation
        task={{ label: "查询", task_items: [{ ...item, stone_type: "<script>bad()</script>" }] }}
      />,
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
  it("converts a persisted task label while retaining its document reference", () => {
    const html = renderToStaticMarkup(
      <TaskOperation task={{ label: "待工廠核對發票 · INV-繁體-001" }} />,
    );
    expect(html).toContain("待工厂核对发票 · INV-繁體-001");
  });
});
