import { expect, it } from "vitest";
import { workOrderReturnTarget } from "./workOrderReturn";

it("returns to the entry list including filters", () => {
  expect(workOrderReturnTarget("/?category=inventory")).toBe("/?category=inventory");
  expect(workOrderReturnTarget("/work-orders?search=PO143")).toBe("/work-orders?search=PO143");
  expect(workOrderReturnTarget("/")).toBe("/");
});
it("uses the pool for direct entry or invalid destinations", () => {
  for (const path of [undefined, "https://example.com", "//example.com", "/work-orders/123"])
    expect(workOrderReturnTarget(path)).toBe("/work-orders");
});
