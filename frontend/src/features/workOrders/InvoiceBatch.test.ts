import { expect, it } from "vitest";
import { invoiceTotal } from "./InvoiceBatch";
const item = (quantity: string, unit_price: string) => ({
  batch_id: "b",
  line_id: "l",
  quantity,
  unit_price,
  unit: "CT",
});
it("calculates invoice totals with decimal half-up rounding and configured precision", () => {
  expect(invoiceTotal([item("99.21", "225"), item("71.46", "180")])).toBe("35185.05");
  expect(invoiceTotal([item("95.37", "180")])).toBe("17166.60");
  expect(invoiceTotal([item("1", "1.005")])).toBe("1.01");
  expect(invoiceTotal([item("1", "1.005")], 3)).toBe("1.005");
  expect(invoiceTotal([item("1", "1.5")], 0)).toBe("2");
  expect(invoiceTotal([item("bad", "1")])).toBe("");
});
