import { expect, it } from "vitest";
import {
  lowestQuoteIndexes,
  quotationTableRows,
  quotationSellingPrices,
  quotationTablePayload,
  SimpleQuotationSummary,
} from "./SimpleQuotation";
import type { InquiryOrder } from "./Inquiry";
import type { QuotationPacket } from "./InquiryQuotations";
import { renderToStaticMarkup } from "react-dom/server";
const order = {
  lines: [{ id: "pear", category: "DIAMOND", stone_type: "DD", unit: "PCS", data: { size: "3x4" } }],
} as unknown as InquiryOrder;
const packet = {
  id: "p",
  data: { quantities: { pear: "5" }, choices: {} },
  sales: [
    { line_id: "pear", status: "CONFIRMED", data: { price: "1000", currency: "USD", unit: "CT" } },
  ],
  quotes: [
    {
      id: "q",
      line_id: "pear",
      status: "RECORDED",
      data: {
        supplier_name: "Demo Cedar Gems",
        price: "580",
        currency: "USD",
        unit: "CT",
        reference: "Old record",
      },
    },
  ],
} as unknown as QuotationPacket;
it("carries saved prices into the table without making PCS the pricing unit", () => {
  const rows = quotationTableRows(order, packet);
  expect(rows[0]).toMatchObject({ price: "580", unit: "CT", selected: false });
  expect(quotationSellingPrices(order, packet).pear.price).toBe("1000");
  const payload = quotationTablePayload({ rows, selling_prices: quotationSellingPrices(order, packet) });
  expect(payload.rows[0]).not.toHaveProperty("reference");
  expect(payload.rows[0]).not.toHaveProperty("id");
});
it("preserves unselected alternatives and a legacy quote draft", () => {
  const p = {
    ...packet,
    data: {
      ...packet.data,
      quotation_drafts: {
        "pear:quote": {
          supplier_name: "Draft supplier",
          price: "590",
          currency: "USD",
          unit: "CT",
          supersedes_id: "q",
        },
      },
    },
  };
  expect(quotationTableRows(order, p)[0]).toMatchObject({
    supplier_name: "Draft supplier",
    price: "590",
  });
  const multi = { ...packet, quotes: [...packet.quotes, { ...packet.quotes[0], id: "q2" }] };
  expect(quotationTableRows(order, multi).every((r) => !r.selected)).toBe(true);
});
it("shows compact supplied values without the removed reference fields", () => {
  const html = renderToStaticMarkup(<SimpleQuotationSummary order={order} packet={packet} />);
  expect(html).toContain("Demo Cedar Gems");
  expect(html).toContain("580");
  expect(html).not.toContain("Old record");
});
it("shows reference prices for every supplier on a document saved before per-quote factory pricing", () => {
  const prices = ["90", "85", "80"];
  const legacy = {
    ...packet,
    data: {
      ...packet.data,
      choices: {
        pear: {
          coefficient: "0.85",
          quote_id: "2",
          factory_price: "98",
          factory_currency: "HKD",
          factory_unit: "PCS",
        },
      },
    },
    quotes: prices.map((price, i) => ({
      ...packet.quotes[0],
      id: String(i),
      data: { ...packet.quotes[0].data, price },
    })),
  };
  const html = renderToStaticMarkup(<SimpleQuotationSummary order={order} packet={legacy} />);
  for (const value of ["105.88 USD／CT", "100.00 USD／CT", "94.12 USD／CT"])
    expect(html).toContain(value);
});
it("preserves independent manual factory and selling units in reload and submission", () => {
  const p = {
    ...packet,
    data: {
      ...packet.data,
      choices: { pear: { factory_price: "700", factory_currency: "HKD", factory_unit: "PCS" } },
    },
  };
  const factory_prices = { pear: { price: "700", currency: "HKD", unit: "PCS" } };
  const data = quotationTablePayload({
    rows: quotationTableRows(order, p),
    selling_prices: { pear: { price: "900", currency: "USD", unit: "PCS" } },
    factory_prices,
  });
  expect(data).not.toHaveProperty("factory_prices");
  expect(data.selling_prices).toMatchObject({ pear: { unit: "PCS" } });
});

it("only identifies the lowest comparable quotes and keeps tied minima", () => {
  const rows = [
    { line_id: "a", price: "20", currency: "USD", unit: "CT" },
    { line_id: "a", price: "10", currency: "USD", unit: "CT" },
    { line_id: "a", price: "10", currency: "USD", unit: "CT" },
  ];
  expect(lowestQuoteIndexes(rows, "a")).toEqual([1, 2]);
  expect(lowestQuoteIndexes([{ ...rows[0], currency: "HKD" }, rows[1]], "a")).toEqual([]);
  expect(lowestQuoteIndexes([{ ...rows[0], unit: "PCS" }, rows[1]], "a")).toEqual([]);
  expect(lowestQuoteIndexes([{ ...rows[0], price: "" }], "a")).toEqual([]);
});

it("reopens all submitted supplier rows with the original recommendation and commercial values", () => {
  const quotes = ["85", "90", "87"].map((price, i) => ({
    ...packet.quotes[0],
    id: String(i),
    data: { supplier_name: "Supplier " + i, price, currency: "USD", unit: "CT" },
  }));
  const p = {
    ...packet,
    quotes,
    data: {
      ...packet.data,
      choices: {
        pear: { quote_id: "1", factory_price: "94.12", factory_currency: "USD", factory_unit: "CT" },
      },
    },
  };
  expect(quotationTableRows(order, p)).toEqual(
    quotes.map((q, i) => ({ ...q.data, line_id: "pear", selected: i === 1 })),
  );
  expect(quotationSellingPrices(order, p).pear).toEqual({ price: "1000", currency: "USD", unit: "CT" });
});
