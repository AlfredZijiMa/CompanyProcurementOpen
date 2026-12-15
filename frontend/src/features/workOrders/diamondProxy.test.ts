import { expect, it } from "vitest";
import { diamondProxyPayload } from "./diamondProxy";
import type { InquiryOrder } from "./Inquiry";
const lines = [
  { id: "d1", stone_type: "DD", description: "", unit: "CT", data: { size: "-2" } },
] as unknown as InquiryOrder["lines"];
it("only submits API fields and discards hidden stock values after selecting no stock", () => {
  const values = {
    reason: "HK checked offline",
    confirmed: true,
    rows: [{ result: "NONE", source: "old", quantity: "80" }],
  };
  expect(diamondProxyPayload(values, lines)).toEqual({
    reason: values.reason,
    confirmed: true,
    items: [{ line_id: "d1", result: "NONE", comment: "", offers: [] }],
  });
  expect(values.rows[0].quantity).toBe("80");
});
it("preserves the available stock evidence and confirmation", () => {
  const payload = diamondProxyPayload(
    {
      reason: "HK checked",
      confirmed: false,
      rows: [{ result: "AVAILABLE", source: "HK safe", quantity: "2.5", comment: "checked" }],
    },
    lines,
  );
  expect(payload.confirmed).toBe(false);
  expect(payload.items[0]).toMatchObject({
    line_id: "d1",
    comment: "checked",
    offers: [{ quantity: "2.5", source_reference: "HK safe", unit: "CT", size: "-2" }],
  });
  expect(Object.keys(payload).sort()).toEqual(["confirmed", "items", "reason"]);
});
