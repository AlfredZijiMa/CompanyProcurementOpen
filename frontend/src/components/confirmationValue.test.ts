import { describe, expect, it } from "vitest";
import { confirmationValue } from "./confirmationValue";

describe("confirmation review values", () => {
  it("preserves zero-use and zero-price values", () => {
    expect(confirmationValue(0)).toBe("0");
    expect(confirmationValue("0.0000")).toBe("0.0000");
  });
  it("shows absent optional values explicitly", () => {
    for (const value of [null, undefined, ""]) expect(confirmationValue(value)).toBe("—");
  });
  it("shows selected site/evidence names rather than database IDs", () => {
    expect(confirmationValue("12", [{ value: 12, label: "最終簽署訂購單.txt" }])).toBe(
      "最終簽署訂購單.txt",
    );
  });
  it("preserves leading zero references and explanations", () => {
    expect(confirmationValue("000123")).toBe("000123");
    expect(confirmationValue("Correct production reference")).toBe("Correct production reference");
  });
  it("does not hide negative stock findings", () => {
    expect(confirmationValue(false)).toBe("否");
    expect(confirmationValue("no", [{ value: "no", label: "否" }])).toBe("否");
  });
});
