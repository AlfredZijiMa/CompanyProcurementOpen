import { describe, expect, it } from "vitest";
import { deliveryTiming, stageContext, taskLink, workflowPath } from "./workOrders";

describe("工單工作區的狀態呈現", () => {
  it("庫存和內調暫停不呈現外購關單進度", () => {
    const stock = workflowPath("STOCK", "STOCK_HOLD", false);
    const internal = workflowPath("FACTORY_CART", "INTERNAL_SETTLEMENT", false);
    expect(stock.current).toBeLessThan(stock.labels.length - 1);
    expect(internal.current).toBeLessThan(internal.labels.length - 1);
    expect(stock.labels).not.toContain("香港確認");
    expect(internal.labels).not.toContain("雙文件審批");
    expect(stageContext("APPROVAL_BLOCKED").blocked).toBe(true);
  });

  it("分批收貨和香港現場確認各有對應階段", () => {
    const receipt = workflowPath("EXTERNAL", "RECEIVING", false);
    const hk = workflowPath("EXTERNAL", "HK_REVIEW", false);
    expect(receipt.labels[receipt.current]).toBe("收貨與退石");
    expect(hk.labels[hk.current]).toBe("香港確認");
    expect(workflowPath("EXTERNAL", "COMPLETED", false).current).toBe(hk.labels.length - 1);
  });

  it("逾期僅針對未結束工單，使用交期而非任務 SLA", () => {
    expect(deliveryTiming("2026-10-14", "SUBMITTED", "2026-10-15").overdue).toBe(true);
    expect(deliveryTiming("2026-10-15", "SUBMITTED", "2026-10-15").overdue).toBe(false);
    for (const status of ["CLOSED", "CANCELLED"])
      expect(deliveryTiming("2026-10-14", status, "2026-10-15").overdue).toBe(false);
    expect(deliveryTiming(undefined, "SUBMITTED").label).toBe("未指定交期");
  });

  it("待辦深連結可定位正確石料項目", () => {
    expect(taskLink(20, 52)).toBe("/procurement/20?item=52");
    expect(stageContext("FUTURE_STAGE").label).toBe("FUTURE_STAGE");
  });
});
