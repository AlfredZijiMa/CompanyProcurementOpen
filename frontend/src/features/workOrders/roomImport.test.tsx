import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { mergeRoomValues } from "./inquiryReply";
import RoomCheckPreview from "./RoomCheckPreview";
import type { InquiryOrder } from "./Inquiry";

describe("incremental room check imports and saved review", () => {
  it("updates matching references, appends new ones and preserves other manual changes", () => {
    const current = {
      comment: "Manual overall note",
      results: {
        a: { result: "PRESENT", offers: [{ source_reference: "A", quantity: "2" }] },
        b: { result: "NONE", offers: [], comment: "Manual item note" },
      },
    };
    const update = {
      results: {
        a: {
          result: "PRESENT",
          offers: [
            { source_reference: " A ", quantity: "3" },
            { source_reference: "B", quantity: "4" },
          ],
        },
      },
    };
    const merged = mergeRoomValues(current, update);
    expect(mergeRoomValues(merged, update)).toEqual(merged);
    expect(merged).toMatchObject({
      comment: current.comment,
      results: { a: { offers: update.results.a.offers }, b: current.results.b },
    });
    expect(current.results.a.offers[0].quantity).toBe("2");
    expect(mergeRoomValues(merged, { results: { a: { result: "NONE", offers: [] } } })).toMatchObject({
      results: { a: { offers: [] }, b: current.results.b },
    });
  });
  it("removes blank default sources and preserves partial inputs and upload order per stone", () => {
    const current = {
      comment: "Manual note",
      can_transport: false,
      results: {
        a: {
          result: "PRESENT",
          offers: [{}, { kind: "AVAILABLE", stone_type: "Crystal", unit: "pcs", input_unit: "pcs" }],
        },
        b: { result: "PRESENT", offers: [{ description: "Partially entered quality" }] },
      },
    };
    const first = mergeRoomValues(current, {
      results: { a: { result: "PRESENT", offers: [{ source_reference: "FIRST", quantity: "1" }, {}] } },
    });
    expect(first).toMatchObject({
      comment: "Manual note",
      can_transport: false,
      results: { a: { offers: [{ source_reference: "FIRST", quantity: "1" }] }, b: current.results.b },
    });
    const second = mergeRoomValues(first, {
      results: {
        a: {
          result: "PRESENT",
          offers: [
            { source_reference: "SECOND", quantity: "2" },
            { source_reference: "FIRST", quantity: "3" },
          ],
        },
        b: { result: "PRESENT", offers: [{ source_reference: "OTHER-STONE", quantity: "4" }] },
      },
    });
    expect(second).toMatchObject({
      results: {
        a: {
          offers: [
            { source_reference: "FIRST", quantity: "3" },
            { source_reference: "SECOND", quantity: "2" },
          ],
        },
        b: {
          offers: [
            { description: "Partially entered quality" },
            { source_reference: "OTHER-STONE", quantity: "4" },
          ],
        },
      },
    });
    expect(current.results.a.offers).toHaveLength(2);
    expect(mergeRoomValues(second, { comment: "Excel note", can_transport: true })).toMatchObject({
      comment: "Excel note",
      can_transport: true,
    });
  });
  it("reviews complete saved details in collapsible sections without editable fields", () => {
    const html = renderToStaticMarkup(
      <RoomCheckPreview
        lines={
          [{ id: "a", stone_type: "Sapphire", quantity: "10.0000", unit: "粒" }] as InquiryOrder["lines"]
        }
        values={{
          comment: "Overall saved note",
          results: {
            a: {
              result: "PRESENT",
              comment: "Item saved note",
              offers: [
                {
                  source_reference: "STOCK-1",
                  kind: "REWORK",
                  stone_type: "Sapphire",
                  description: "Grade A",
                  shape: "Round",
                  size: "3mm",
                  grade: "A",
                  specification: "Exact spec",
                  quantity: "4.0000",
                  unit: "粒",
                  input_quantity: "5.0000",
                  input_unit: "粒",
                  rework_plan: "Cut and polish",
                  target_specification: "3mm A",
                },
              ],
            },
          },
        }}
      />,
    );
    for (const text of [
      "STOCK-1",
      "Grade A",
      "Round",
      "Exact spec",
      "Cut and polish",
      "3mm A",
      "Item saved note",
      "Overall saved note",
    ])
      expect(html).toContain(text);
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toMatch(/<input|<textarea|<form|4\.0000/);
  });
});
