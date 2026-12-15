import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { supplierDisplay } from "./supplierDisplay";
import { poolColumns } from "./PoolColumns";

describe("Private supplier placeholder language", () => {
  it("translates selected and quoted names when language changes without changing raw values", () => {
    const getItem = vi.fn();
    vi.stubGlobal("localStorage", { getItem });
    const raw = "老闆已指定供應商";
    const row = { selected_suppliers: [raw], quoted_suppliers: [raw, "Demo Cedar Gems"] };
    try {
      for (const [language, expected] of [
        ["en-SG", "Supplier designated by the boss"],
        ["zh-CN", "老板已指定供应商"],
      ]) {
        getItem.mockReturnValue(language);
        const html = renderToStaticMarkup(<>{poolColumns((s) => s)[4].render(null, row)}</>);
        expect(html.split(expected)).toHaveLength(3);
        expect(html).not.toContain(raw);
        expect(html).toContain("Demo Cedar Gems");
        expect(row.selected_suppliers).toEqual([raw]);
        expect(supplierDisplay("老板已指定供应商")).toBe(expected);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
