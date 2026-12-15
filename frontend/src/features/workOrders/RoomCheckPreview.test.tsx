import { it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RoomCheckDetails } from "./RoomCheckPreview";

it("uses candidate specifications and available quantity, retaining source separately", () => {
  const html = renderToStaticMarkup(
    <RoomCheckDetails
      item={{
        result: "PRESENT",
        offers: [
          {
            source_reference: "STOCK-99",
            stone_type: "Ruby",
            shape: "Oval",
            size: "3x4",
            grade: "A",
            quantity: "2.59",
            unit: "CT",
            kind: "AVAILABLE",
          },
        ],
      }}
    />,
  );
  expect(html).toContain("Ruby · Oval · 3x4 · A · 2.59 · CT");
  expect(html).toContain("STOCK-99");
});
