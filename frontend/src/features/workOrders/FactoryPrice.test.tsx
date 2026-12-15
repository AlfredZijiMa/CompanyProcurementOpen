import { it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FactoryPriceSummary } from "./FactoryPrice";
it.each([
  ["85", "100.00"],
  ["90", "105.88"],
  ["87", "102.35"],
])("uses the selected quote %s and ignores previous manual prices", (price, expected) => {
  const html = renderToStaticMarkup(
    <FactoryPriceSummary
      choice={{
        factory_price: "94.12",
        quote_snapshot: {
          data: { price, currency: "USD", unit: "CT", calculated_factory_price: "94.12" },
        },
      }}
    />,
  );
  expect(html).toContain(expected + " USD／CT");
  expect(html).toContain(price + " ÷ 0.85");
  expect(html).not.toMatch(/94\.12|<input/);
});
