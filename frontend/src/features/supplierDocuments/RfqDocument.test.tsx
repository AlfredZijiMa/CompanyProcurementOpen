import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RfqDocument } from "./RfqDocument";
import type { Rfq } from "../../types";

const rfq: Rfq = {
  rfq_number: "RFQ-DEMO",
  date: "2026-10-06",
  supplier: "Demo Supplier",
  contact_person: "",
  required_delivery_date: "",
  items: [
    {
      stone_material: "Gemstone",
      description: "Blue stone",
      specification: "3 mm",
      quantity: "20.0000",
      unit: "pcs",
    },
  ],
};
describe("external RFQ document", () => {
  it("renders English, delivery fallback and supplier response fields", () => {
    const html = renderToStaticMarkup(<RfqDocument data={rfq} />);
    expect(html).toContain('lang="en"');
    for (const field of [
      "REQUEST FOR QUOTATION",
      "Unit Price",
      "Total Price",
      "Currency",
      "Lead Time",
      "Payment Terms",
      "Remarks",
      "To be confirmed",
    ])
      expect(html).toContain(field);
    expect(html).not.toMatch(/[\u3400-\u9fff]/);
  });
  it("escapes supplier content and excludes incidental internal data", () => {
    const enriched = {
      ...rfq,
      remarks: "CONFIDENTIAL INTERNAL NOTE",
      status: "INTERNAL_APPROVAL",
      supplier: "<script>alert(1)</script>",
    };
    const html = renderToStaticMarkup(<RfqDocument data={enriched} />);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("CONFIDENTIAL INTERNAL NOTE");
    expect(html).not.toContain("INTERNAL_APPROVAL");
  });
});
