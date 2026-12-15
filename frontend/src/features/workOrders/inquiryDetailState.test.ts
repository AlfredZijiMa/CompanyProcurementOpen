import { describe, expect, it } from "vitest";
import { detailSnapshot } from "./inquiryDetailState";

const stone = {
  key: "ui-1",
  saved: true,
  id: "line-1",
  category: "GEMSTONE",
  stone_type: "藍寶石",
  quantity: "10",
  unit: "粒",
  description: "A級",
};
describe("stone detail save baseline", () => {
  it("ignores UI flags, field ordering and empty optional controls", () => {
    expect(detailSnapshot([stone])).toBe(
      detailSnapshot([
        {
          description: "A級",
          unit: "粒",
          quantity: "10",
          stone_type: "藍寶石",
          category: "GEMSTONE",
          id: "line-1",
          key: "new-ui-key",
          saved: false,
          size: "",
          shape: undefined,
          query_rooms: [],
        },
      ]),
    );
  });
  it("detects edits, additions, deletions, room changes and Excel replacements", () => {
    const baseline = detailSnapshot([stone]);
    for (const rows of [
      [{ ...stone, quantity: "11" }],
      [stone, { ...stone, id: undefined }],
      [],
      [{ ...stone, query_rooms: ["PY"] }],
      [{ ...stone, unit: "CT" }],
    ]) {
      expect(detailSnapshot(rows)).not.toBe(baseline);
    }
  });
  it("returns to unchanged when edits are reverted, and accepts a newly saved baseline", () => {
    const initial = detailSnapshot([stone]);
    const edited = { ...stone, quantity: "12" };
    const saved = detailSnapshot([edited]);
    expect(saved).not.toBe(initial);
    expect(detailSnapshot([{ ...edited, saved: true }])).toBe(saved);
    expect(detailSnapshot([{ ...edited, quantity: "10" }])).toBe(initial);
  });
});
