import { describe, it, expect } from "vitest";
import {
  defaultSupplierSelections,
  sortedQuotes,
  selectionsComplete,
  addApprovalQuote,
  removeApprovalQuote,
  removedSupplierQuotes,
  addedSupplierQuotes,
  approvalStones,
  stoneQuotes,
} from "./ApprovalSupplierLines";
import type { ApprovalDocument } from "./InquiryApprovals";
const line = {
  item: { id: "stone", stone_type: "Sapphire", unit: "CT", description: "", data: {} },
  quantity: "2",
  choice: { quote_id: "high" },
  quotes: [
    { id: "high", data: { price: "100", currency: "USD", unit: "CT" } },
    { id: "low", data: { price: "85", currency: "USD", unit: "CT" } },
  ],
};
const doc = (value = line) =>
  ({
    data: {
      stage: "A",
      approval_order: "REVIEWER_THEN_BOSS",
      snapshot: { simple_quotation: true, lines: [value] },
    },
  }) as unknown as ApprovalDocument;
describe("approver supplier selection", () => {
  it("removes candidates without resurrecting the old selection or changing history", () => {
    const original = doc();
    let edited = removeApprovalQuote(original, "stone", "low");
    expect(selectionsComplete(edited, { stone: "low" })).toBe(false);
    edited = removeApprovalQuote(edited, "stone", "high");
    expect(stoneQuotes(approvalStones(edited)[0])).toEqual([]);
    expect(removedSupplierQuotes(edited)).toEqual(["high", "low"]);
    expect(stoneQuotes(approvalStones(original)[0])).toHaveLength(2);
  });
  it("validates inline drafts, updates the same row and discards deleted new rows", () => {
    const quote = {
      id: "new:test",
      data: { supplier_name: "", price: "", currency: "USD", unit: "CT" },
    };
    let edited = addApprovalQuote(doc(), "stone", quote);
    expect(selectionsComplete(edited, { stone: "high" })).toBe(false);
    edited = addApprovalQuote(edited, "stone", {
      ...quote,
      data: { ...quote.data, supplier_name: "New supplier", price: "70" },
    });
    expect(addedSupplierQuotes(edited)).toHaveLength(1);
    expect(selectionsComplete(edited, { stone: quote.id })).toBe(true);
    edited = removeApprovalQuote(edited, "stone", quote.id);
    expect(addedSupplierQuotes(edited)).toEqual([]);
    expect(removedSupplierQuotes(edited)).toEqual([]);
  });
  it("sorts low first and defaults to lowest instead of buyer recommendation", () => {
    expect(sortedQuotes(line).map((q) => q.id)).toEqual(["low", "high"]);
    expect(defaultSupplierSelections(doc())).toEqual({ stone: "low" });
  });
  it("excludes superseded quotes from lowest-price defaults", () => {
    const old = { id: "old", status: "SUPERSEDED", data: { price: "1", currency: "USD", unit: "CT" } };
    expect(defaultSupplierSelections(doc({ ...line, quotes: [old, ...line.quotes] }))).toEqual({
      stone: "low",
    });
  });
  it("requires a quote from each specific stone", () => {
    expect(selectionsComplete(doc(), {})).toBe(false);
    expect(selectionsComplete(doc(), { stone: "other" })).toBe(false);
    expect(selectionsComplete(doc(), { stone: "high" })).toBe(true);
  });
  it("does not default across currencies or units", () => {
    for (const update of [{ currency: "HKD" }, { unit: "PCS" }])
      expect(
        defaultSupplierSelections(
          doc({
            ...line,
            quotes: line.quotes.map((q, i) => (i ? { ...q, data: { ...q.data, ...update } } : q)),
          }),
        ),
      ).toEqual({});
  });
});
