import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "./LanguageProvider";
import { LocalizedTag, useTranslation } from "./LocalizedText";

afterEach(() => vi.unstubAllGlobals());
function Heading() {
  const t = useTranslation();
  return (
    <h2>{t("发票／关单 {number} · {status}", { number: "INV-<script>", status: t("工廠已核對") })}</h2>
  );
}
describe("server status labels and parameterised titles", () => {
  it.each([
    ["zh-CN", "已关单", "工厂已核对"],
    ["en-SG", "Closed", "Verified by factory"],
  ])("renders unchanged server values in %s", (language, closed, verified) => {
    vi.stubGlobal("localStorage", { getItem: () => language });
    const html = renderToStaticMarkup(
      <LanguageProvider>
        <LocalizedTag color="green">已關單</LocalizedTag>
        <LocalizedTag>工廠已核對</LocalizedTag>
        <Heading />
      </LanguageProvider>,
    );
    expect(html).toContain(closed);
    expect(html).toContain(verified);
    expect(html).not.toContain("已關單");
    expect(html).not.toContain("工廠已核對");
    expect(html).toContain("INV-&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("ant-tag-green");
  });
});
