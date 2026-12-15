import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import InquiryDraftReview from "./InquiryDraftReview";
import type { InquiryOrder } from "./Inquiry";

const order = {
  title: "Original title",
  number: "TEST-DRAFT-1",
  source_reference: "PO-1",
  data: { demand_room: "LF", customer: "Header customer", style: "Style-1", comment: "Header note" },
  inquiry: { query_rooms: ["PY"] },
  lines: [
    {
      id: "l1",
      category: "GEMSTONE",
      stone_type: "Original stone",
      description: "<script>unsafe</script>",
      quantity: "10",
      unit: "CT",
      data: {
        shape: "Round",
        size: "3mm",
        grade: "A",
        specification: "Specification",
        customer: "Line customer",
        query_rooms: ["HK"],
        request_note: "Excel note",
        order_date: "2026-11-03",
        due_date: "2026-11-10",
      },
    },
  ],
} as unknown as InquiryOrder;

describe("saved draft review", () => {
  it("shows the submitted factory price with its own pricing unit to commercial readers", () => {
    const packets = [
      {
        id: "p",
        data: {
          choices: { l1: { factory_price: "94.12", factory_currency: "USD", factory_unit: "PCS" } },
        },
      },
    ];
    for (const allowed of [true, false]) {
      const priced = {
        ...order,
        inquiry: { ...order.inquiry, quotation: { can_view_prices: allowed, packets } },
      } as unknown as InquiryOrder;
      expect(
        renderToStaticMarkup(<InquiryDraftReview order={priced} draft={false} />).includes(
          "94.12 USD／PCS",
        ),
      ).toBe(allowed);
    }
  });
  it("retains a read-only preview after submission without draft actions or wording", () => {
    const html = renderToStaticMarkup(
      <InquiryDraftReview order={{ ...order, status: "INQUIRY" }} draft={false} />,
    );
    expect(html).toContain("工单内容预览");
    expect(html).toContain("Original stone");
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain("草稿");
    expect(html).not.toContain("inquiry-draft-actions");
    for (const element of ["<input", "<textarea", "<select", "<form"])
      expect(html).not.toContain(element);
  });
  it("starts submitted previews expanded with the complete stone summary", () => {
    const html = renderToStaticMarkup(<InquiryDraftReview order={order} draft={false} />);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("Original stone · Round · 3mm · A · 10.00 · CT");
    expect(html).toContain("查看工单内容");
  });
  it("shows saved header and line values, including overrides, without editable controls", () => {
    const html = renderToStaticMarkup(<InquiryDraftReview order={order} actions={null} />);
    for (const value of [
      "Original title",
      "TEST-DRAFT-1",
      "PO-1",
      "Header customer",
      "Line customer",
      "Header note",
      "10",
      "CT",
      "Specification",
      "Excel note",
      "2026/11/10",
    ])
      expect(html).toContain(value);
    for (const element of ["<input", "<textarea", "<select", "<form"])
      expect(html).not.toContain(element);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>unsafe");
  });
  it("uses header values and dispatch rooms when line overrides are blank", () => {
    const draft = { ...order, lines: [{ ...order.lines[0], data: {} }] };
    const html = renderToStaticMarkup(
      <InquiryDraftReview order={draft} actions={<button>Return to editing</button>} />,
    );
    expect(html.match(/Header customer/g)?.length).toBe(2);
    expect(html).toContain("Return to editing");
    expect(html).not.toContain("Line customer");
  });
});
