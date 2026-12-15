import { describe, it, expect } from "vitest";
import { categories, statuses } from "./domain";
describe("internal terminology", () => {
  it("labels every supported stone category in Traditional Chinese", () => {
    expect(categories).toEqual({
      CRYSTAL: "晶石",
      DIAMOND: "鑽石",
      GEMSTONE: "寶石",
      OTHER: "其他",
    });
  });
  it("displays drafts without suggesting approval", () => {
    expect(statuses.DRAFT).toBe("草稿");
  });
});
