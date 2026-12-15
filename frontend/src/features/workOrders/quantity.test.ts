import { describe, expect, it } from "vitest";
import { formatStoneQuantity, stoneQuantityPrecision, stoneUnitOptions } from "./quantity";

it("offers the same five canonical stone units in order", () => {
  expect(stoneUnitOptions).toEqual(
    ["粒", "CT", "PCS", "KG", "G"].map((value) => ({ value, label: value })),
  );
});

describe("stone quantity display", () => {
  it.each([
    ["10.0000", "粒", "10.00"],
    ["10.0000", "CT", "10.00"],
    ["1.2500", "粒", "1.25"],
    ["1.2500", "PCS", "1.25"],
    ["1.2560", "CT", "1.26"],
    ["1.2000", "CT", "1.20"],
    ["9.9999", "Kg", "10.00"],
    ["0.0000", "g", "0.00"],
    ["-0.0001", "CT", "0.00"],
    ["", "粒", "—"],
    [undefined, "CT", "—"],
    ["invalid", "CT", "invalid"],
  ])("formats %s %s as %s", (value, unit, result) => {
    expect(formatStoneQuantity(value, unit)).toBe(result);
  });
});

it.each(["粒", " PCS ", "piece", "CT", "Kg", "g", ""])("input precision for %s", (unit) =>
  expect(stoneQuantityPrecision(unit)).toBe(2),
);
