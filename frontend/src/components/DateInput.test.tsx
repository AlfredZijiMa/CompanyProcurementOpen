import { OperationDateHint } from "./OperationDateInput";
import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Input from "./DateInput";
it("uses year/month/day for date and date-time strings without a native date field", () => {
  const html = renderToStaticMarkup(<Input type="date" value="2026-06-11" />);
  expect(html).toContain("2026/06/11");
  expect(html).not.toContain('type="date"');
  expect(renderToStaticMarkup(<Input type="datetime-local" value="2026-11-10T14:25" />)).toContain(
    "2026/11/10 14:25",
  );
});
it("preserves ordinary inputs and calendar accessibility labels", () => {
  expect(renderToStaticMarkup(<Input value="PO001" />)).toContain('value="PO001"');
  expect(renderToStaticMarkup(<Input type="date" aria-label="Received date" />)).toContain(
    'aria-label="Received date"',
  );
});

it("warns on future or earlier dates and accepts the same calendar day", () => {
  const reference = [{ label: "石房收貨日期", date: "2020-01-02" }];
  expect(renderToStaticMarkup(<OperationDateHint value="2020-01-02" references={reference} />)).toBe("");
  expect(
    renderToStaticMarkup(<OperationDateHint value="2020-01-01" references={reference} />),
  ).toContain("2020-01-02");
  expect(renderToStaticMarkup(<OperationDateHint value="2099-01-01" />)).toContain('role="status"');
});
