import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PoolFilters from "./PoolFilters";
import { poolColumns } from "./PoolColumns";
describe("Work pool metadata", () => {
  it("renders distinct people and closure dates without inventing missing dates", () => {
    const columns = poolColumns((s) => s);
    const item = {
      creator: [{ label: "Alice" }],
      handlers: [{ label: "Bob" }],
      processors: [{ label: "Carol" }],
      state: "ACTIVE",
      created_at: "2026-11-05T16:00:00",
      closed_at: null,
    };
    const html = renderToStaticMarkup(
      <>
        {columns[0].render(null, item)}
        {columns[1].render(null, item)}
        {columns[2].render(null, item)}
      </>,
    );
    expect(html).toContain("Alice");
    expect(html).toContain("Bob");
    expect(html).toContain("Carol");
    expect(html).toContain("2026/11/06 00:00:00");
    expect(html).toContain("辦結日期");
    expect(html).toContain("—");
  });
  it("keeps business names and labels accessible", () => {
    const html = renderToStaticMarkup(
      <PoolFilters
        categories={[]}
        params={new URLSearchParams("creator=1")}
        options={{ creator: [{ value: "1", label: "Alice" }] }}
        change={() => {}}
        reset={() => {}}
      />,
    );
    expect(html).toContain("Alice");
    expect(html).toContain("pool-creator");
    expect(html).toContain("pool-processor");
    expect(html).toContain("pool-po");
  });
});
