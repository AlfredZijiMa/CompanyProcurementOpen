import { expect, it } from "vitest";
import { remainingSplitWeight } from "./autoSplit";
it("calculates retained weight and the last split exactly", () => {
  expect(remainingSplitWeight("25.01", ".35", [])).toBe("24.66");
  expect(remainingSplitWeight("25.01", "0.35", [])).toBe("24.66");
  expect(remainingSplitWeight("20.65", "0.46", ["1.5"])).toBe("18.69");
  expect(remainingSplitWeight("0.3", "0", ["0.1"])).toBe("0.2");
  expect(remainingSplitWeight("10.000", "0.000", [])).toBe("10");
  expect(remainingSplitWeight("1", "1", [])).toBe("0");
  expect(remainingSplitWeight("1", "2", [])).toBeUndefined();
  expect(remainingSplitWeight("2", "0", ["3"])).toBeUndefined();
  expect(remainingSplitWeight("2", "0", [undefined])).toBeUndefined();
  expect(remainingSplitWeight("", "0", [])).toBeUndefined();
});
