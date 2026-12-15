import { expect, it } from "vitest";
import { lotBalance } from "./LfLots";
it("distinguishes retained quantity from each split and avoids floating point residuals", () => {
  expect(lotBalance({ received: "25.01", returned: "0.35", splits: [{ weight: "24.66" }] })).toEqual({
    retained: 24.66,
    allocated: 24.66,
    remaining: 0,
  });
  expect(
    lotBalance({ received: "20.65", returned: "0.46", splits: [{ weight: "1.5" }, { weight: "18.69" }] })
      .remaining,
  ).toBe(0);
  expect(lotBalance({ received: "25.01", returned: "0", splits: [{ weight: "24.66" }] }).remaining).toBe(
    0.35,
  );
  expect(lotBalance({ received: "10", returned: "1", splits: [{ weight: "10" }] }).remaining).toBe(-1);
  expect(lotBalance({ received: "1", returned: "2" }).retained).toBe(-1);
});
