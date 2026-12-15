import { describe, it, expect } from "vitest";
import { mergeQuotationImports } from "./quotationImport";
describe("quotation Excel merging", () => {
  it("removes empty defaults, appends in upload order and keeps partially entered rows", () => {
    expect(
      mergeQuotationImports(
        [{ currency: "HKD", unit: "PCS", channel: "WeChat" }, { price: "5" }],
        [{ supplier_name: "A" }, { supplier_name: "B" }],
      ),
    ).toEqual([{ price: "5" }, { supplier_name: "A" }, { supplier_name: "B" }]);
  });
  it("updates saved ID and repeated supplier without duplicating or losing IDs", () => {
    const old = [{ id: "1", supplier_name: "A", currency: "HKD", unit: "PCS", price: "5" }];
    expect(
      mergeQuotationImports(old, [{ supplier_name: "a", currency: "HKD", unit: "PCS", price: "8" }]),
    ).toEqual([{ ...old[0], supplier_name: "a", price: "8" }]);
    expect(mergeQuotationImports(old, [{ id: "1", supplier_name: "Renamed", price: "9" }])).toHaveLength(
      1,
    );
    expect(old[0].price).toBe("5");
  });
  it("keeps different currencies separate and ignores blank imported rows", () => {
    expect(
      mergeQuotationImports(
        [{ supplier_name: "A", currency: "HKD", unit: "PCS" }],
        [{}, { supplier_name: "A", currency: "USD", unit: "PCS" }],
      ),
    ).toHaveLength(2);
  });
});
