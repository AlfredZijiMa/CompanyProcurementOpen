import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import ClaimHandoff from "./ClaimHandoff";

describe("釋放／轉派特殊操作警示", () => {
  it("獨立操作區具有警示文字、交接圖示、說明及非提交按鈕", () => {
    const html = renderToStaticMarkup(<ClaimHandoff room="PY" onRelease={() => {}} />);
    expect(html).toContain("特殊操作：交接处理权");
    expect(html).toContain("保存并释放／转派");
    expect(html).toContain('aria-describedby="claim-handoff-note-PY"');
    expect(html).toContain("本页将无法继续提交");
    expect(html).toContain("不代表已回复工单");
    expect(html).toContain("anticon-swap");
    expect(html).toContain('type="button"');
  });
  it("警示文字／底色對比至少4.5:1", () => {
    const css = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
    const color = (name: string) =>
      css.match(new RegExp(`--color-caution-${name}:\\s*(#[a-f\\d]{6})`, "i"))![1];
    const luminance = (hex: string) =>
      hex
        .match(/[a-f\d]{2}/gi)!
        .map((v) => parseInt(v, 16) / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    for (const bg of ["surface", "hover"])
      expect((luminance(color(bg)) + 0.05) / (luminance(color("text")) + 0.05)).toBeGreaterThanOrEqual(
        4.5,
      );
  });
});
