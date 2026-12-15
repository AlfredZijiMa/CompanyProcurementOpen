import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../../i18n/LanguageProvider";
import { BrandLogo } from "../../components/BrandLogo";
import InboxSummary from "./InboxSummary";
import { OrderCards } from "./OrderCards";
import type { Metadata } from "./domain";

const wrap = (view: React.ReactNode) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={["/work-orders?scope=all"]}>
      <LanguageProvider>{view}</LanguageProvider>
    </MemoryRouter>,
  );

describe("FACET showcase", () => {
  it("uses an English wordmark on supplier-facing documents", () => {
    const mark = wrap(<BrandLogo englishOnly />);
    expect(mark).toContain("FACET");
    expect(mark).not.toMatch(/[\u3400-\u9fff]/);
    expect(wrap(<BrandLogo />)).toContain("棱光珠宝");
  });

  it("separates grouped orders, pending tasks and overdue tasks", () => {
    const totals = wrap(
      <InboxSummary
        items={[{ overdue: true }, {}, {}]}
        orderCount={2}
        busy={false}
        monitor={false}
        meta={{ can_create: true, is_admin: false } as Metadata}
      />,
    );
    expect(totals).toContain("<dd>2</dd>");
    expect(totals).toContain("<dd>3</dd>");
    expect(totals).toContain("<dd>1</dd>");
    expect(totals).toContain('href="/work-orders/new"');
  });

  it("keeps administration and business actions separate", () => {
    const totals = wrap(
      <InboxSummary
        items={[]}
        orderCount={0}
        busy={false}
        monitor={false}
        meta={{ can_create: true, is_admin: true } as Metadata}
      />,
    );
    expect(totals).not.toContain("/work-orders/new");
    expect(totals).toContain("/work-monitor");
  });

  it("links read-only cards to the document and limits selection to deletable orders", () => {
    const cards = wrap(
      <OrderCards
        items={[
          { id: "first", number: "D-001", title: "Sample", can_delete: true, status: "DRAFT" },
          { id: "second", number: "D-002", title: "Read only", read_only: true, status: "INQUIRY" },
        ]}
        selected={[]}
        selectable
        onSelect={() => {}}
        page={1}
        total={2}
        onPage={() => {}}
        archived={false}
        loading={false}
        emptyText="No orders"
      />,
    );
    expect(cards).toContain('href="/work-orders/first"');
    expect(cards).toContain('href="/work-orders/second/form"');
    expect(cards).not.toContain('href="/work-orders/second"');
    expect(cards.match(/type="checkbox"/g)).toHaveLength(1);
    expect(cards).toContain("Sample");
  });
});
