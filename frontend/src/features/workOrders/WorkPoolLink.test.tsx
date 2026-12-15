import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import WorkPoolLink from "./WorkPoolLink";

describe("一致的我的工單導航按鈕", () => {
  it.each([false, true])("前往／返回皆為可鍵盤操作的真實連結：back=%s", (back) => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <WorkPoolLink back={back} />
      </MemoryRouter>,
    );
    expect(html).toContain('href="/work-orders"');
    expect(html).toContain("work-action-link work-pool-link");
    expect(html).toContain(back ? "返回我的工单" : "前往我的工单");
    expect(html).toContain(back ? "anticon-arrow-left" : "anticon-arrow-right");
    expect(html).not.toContain("<button");
  });
});
