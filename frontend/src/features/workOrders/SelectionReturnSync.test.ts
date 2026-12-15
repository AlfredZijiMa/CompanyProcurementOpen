import { describe, it, expect } from "vitest";
import { selectionReturnUpdates } from "./InquiryFulfilment";

describe("selection and return quantities stay linked", () => {
  const items = [{ received: "2" }, { received: "5.5000" }];
  it("replaces a recalled quantity after changing retention, including all kept and back again", () => {
    for (const [retained, expected] of [
      ["0", "2"],
      ["1", "1"],
      ["2", "0"],
      ["0", "2"],
    ]) {
      expect(selectionReturnUpdates({ items: [{ retained }] }, items)).toEqual([
        { name: ["items", 0, "return_quantity"], value: expected },
      ]);
    }
  });
  it("updates only the changed stone and keeps four-decimal quantities", () => {
    expect(selectionReturnUpdates({ items: [undefined, { retained: "1.2345" }] }, items)).toEqual([
      { name: ["items", 1, "return_quantity"], value: "4.2655" },
    ]);
  });
  it("preserves partial returns when editing shipping details or the return quantity itself", () => {
    expect(selectionReturnUpdates({ tracking_number: "TRACK" }, items)).toEqual([]);
    expect(selectionReturnUpdates({ items: [{ return_quantity: "0.5" }] }, items)).toEqual([]);
  });
  it("clears stale returns while retention is empty or invalid", () => {
    for (const retained of [null, "", "3", "-1"]) {
      expect(selectionReturnUpdates({ items: [{ retained }] }, items)[0].value).toBeUndefined();
    }
  });
});
