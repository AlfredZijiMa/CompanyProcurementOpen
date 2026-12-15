import { expect, it } from "vitest";
import { formatDate, formatDateTime } from "./dateFormat";
it("formats date-only values without timezone shifts", () => {
  expect(formatDate("2026-06-11")).toBe("2026/06/11");
  expect(formatDate("2024-02-29")).toBe("2024/02/29");
  expect(formatDate("PO001")).toBe("PO001");
  expect(formatDate(null)).toBe("—");
});
it("formats timestamps consistently in Hong Kong and preserves explicit UTC views", () => {
  expect(formatDateTime("2026-11-10T06:23:41.001354+00:00")).toBe("2026/11/10 14:23:41");
  expect(formatDateTime("2026-11-10T16:00:00")).toBe("2026/11/11 00:00:00");
  expect(formatDateTime("2026-11-10T16:00:00Z", "UTC")).toBe("2026/11/10 16:00:00");
  expect(formatDateTime("bad")).toBe("—");
});
