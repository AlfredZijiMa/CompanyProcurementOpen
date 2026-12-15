import { describe, it, expect } from "vitest";
import { stoneSummary } from "./stoneSummary";

describe("shared stone summary", () => {
  it("separates fields without confusing a negative size with the separator", () => {
    expect(stoneSummary({ stone_type: "DD", size: "-2", quantity: 80, unit: "CT" })).toBe(
      "DD · -2 · 80.00 · CT",
    );
  });
  it("uses the same field order for demand lines and candidate offers", () => {
    const values = { shape: "梨形", size: "2x4", grade: "3047B" };
    const base = { stone_type: "藍寶", quantity: "30", unit: "CT" };
    expect(stoneSummary({ ...base, data: values })).toBe("藍寶 · 梨形 · 2x4 · 3047B · 30.00 · CT");
    expect(stoneSummary({ ...base, ...values })).toBe(stoneSummary({ ...base, data: values }));
  });
  it("omits absent fields and unrelated customer, notes and price without dropping zero", () => {
    expect(
      stoneSummary({
        stone_type: "DD",
        quantity: 0,
        unit: "CT",
        customer: "secret",
        description: "note",
        selling_price_text: "88",
      }),
    ).toBe("DD · 0.00 · CT");
    expect(stoneSummary({ stone_type: "DD" })).toBe("DD");
    expect(stoneSummary(undefined)).toBe("");
  });
});
