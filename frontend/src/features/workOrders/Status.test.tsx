import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import Status, { statusTone } from "./Status";
import { label } from "./domain";

describe("工單階段語意色標", () => {
  it("Step 1各階段有可區分色標，結案不與待結案混淆", () => {
    const states = [
      "DRAFT",
      "WITHDRAWN",
      "INQUIRY",
      "INQUIRY_REPLIED",
      "INQUIRY_READY_TO_CLOSE",
      "INQUIRY_TO_PURCHASE",
      "CLOSED_STOCK",
    ];
    expect(new Set(states.map(statusTone)).size).toBe(states.length);
    for (const state of states) {
      const html = renderToStaticMarkup(<Status value={state} />);
      expect(html).toContain(label(state));
      expect(html).toContain(`work-stage-${statusTone(state)}`);
    }
  });
  it("後續流程沿用活動、確認、待採購、異常及完成語意", () => {
    expect(statusTone("INVENTORY")).toBe("active");
    expect(statusTone("HK_REVIEW")).toBe("review");
    expect(statusTone("INTERNAL_REVIEW")).toBe("review");
    expect(label("INTERNAL_REVIEW")).toBe("具名找料／内调核对中");
    expect(statusTone("PROCUREMENT")).toBe("purchase");
    expect(statusTone("HK_REWORK")).toBe("exception");
    expect(statusTone("CLOSED_INTERNAL")).toBe("complete");
    expect(statusTone("CANCELLED")).toBe("withdrawn");
    expect(statusTone("UNKNOWN")).toBe("draft");
  });
  it("全部色標文字與背景對比至少4.5:1", () => {
    const css = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
    const luminance = (hex: string) => {
      const rgb = hex
        .match(/[a-f\d]{2}/gi)!
        .map((v) => parseInt(v, 16) / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    };
    for (const tone of [
      "draft",
      "withdrawn",
      "active",
      "review",
      "ready",
      "purchase",
      "complete",
      "exception",
    ]) {
      const color = (part: string) =>
        css.match(new RegExp(`--stage-${tone}-${part}:\\s*(#[a-f\\d]{6})`, "i"))![1];
      const values = [luminance(color("text")), luminance(color("bg"))].sort((a, b) => b - a);
      expect((values[0] + 0.05) / (values[1] + 0.05), tone).toBeGreaterThanOrEqual(4.5);
    }
  });
});
