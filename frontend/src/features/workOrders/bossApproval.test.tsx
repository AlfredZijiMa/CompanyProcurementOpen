import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import {
  bossDocuments,
  isBossApprover,
  isQuickApprover,
  approvalDocuments,
  approvalOutcome,
} from "./bossApproval";
import { BossSummary } from "./BossApprovals";
import type { InquiryOrder } from "./Inquiry";
import type { Metadata } from "./domain";

describe("boss approval preview", () => {
  it("only offers the current assigned boss document, excluding completed and final approval", () => {
    const order = {
      inquiry: {
        approval: {
          packets: [
            {
              id: "p",
              documents: [
                { id: "current", is_current: true, can_start: true, data: { stage: "A" } },
                { id: "old", is_current: false, can_start: true, data: { stage: "A" } },
                {
                  id: "done",
                  is_current: true,
                  can_start: false,
                  can_decide: false,
                  data: { stage: "A" },
                },
                { id: "final", is_current: true, can_start: true, data: { stage: "B" } },
              ],
            },
          ],
        },
      },
    } as unknown as InquiryOrder;
    expect(bossDocuments(order).map((e) => e.document.id)).toEqual(["current"]);
    expect(approvalDocuments(order, "B").map((e) => e.document.id)).toEqual(["final"]);
    expect(
      isQuickApprover({ is_admin: false, bindings: [{ role: "FINAL_APPROVER" }] } as Metadata),
    ).toBe(true);
    expect(isBossApprover({ is_admin: true, bindings: [{ role: "BOSS_APPROVER" }] } as Metadata)).toBe(
      false,
    );
  });
  it("distinguishes one final approval from whole-order purchase authorization", () => {
    const order = {
      inquiry: {
        approval: {
          purchase_authorized: false,
          packets: [{ status: "APPROVED" }, { status: "B_PENDING" }],
        },
      },
    } as InquiryOrder;
    expect(approvalOutcome(order, "B", "APPROVED")).toContain("尚有 1 張");
    expect(approvalOutcome(order, "B", "RETURNED")).toContain("重新通過審批主管預審");
    order.inquiry.approval!.purchase_authorized = true;
    expect(approvalOutcome(order, "B", "APPROVED")).toContain("已授權購買");
  });
  it("opens supplemental tasks in the same preview and keeps the previous quote outside the selectable list", () => {
    const item = { id: "stone", stone_type: "Ruby", quantity: "3", unit: "CT", data: {} };
    const quote = {
      id: "candidate",
      data: { supplier_name: "Current offer", currency: "USD", price: "50", unit: "CT" },
    };
    const line = {
      item,
      quantity: "3",
      choice: { quote_snapshot: quote, quote_id: quote.id },
      quotes: [quote],
    };
    const entry = {
      id: "supplement",
      status: "REVIEW",
      can_review: true,
      review_snapshot: { simple_quotation: true, lines: [line] },
      previous_quote: { supplier_name: "Previous supplier", price: "60", currency: "USD", unit: "CT" },
    };
    const order = {
      id: "order",
      data: {},
      inquiry: {
        approval: { packets: [{ id: "packet", documents: [] }] },
        fulfilment: {
          records: [
            {
              id: "purchase",
              packet_id: "packet",
              data: { supplier_supplements: { entries: [entry] } },
            },
          ],
        },
      },
    } as unknown as InquiryOrder;
    const [preview] = approvalDocuments(order, "A");
    expect(preview.document.can_start).toBe(true);
    expect(preview.document.data.supplement_resource).toBe("purchase");
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <BossSummary preview={{ order, ...preview }} onSelect={() => {}} />
      </MemoryRouter>,
    );
    expect(html).toContain("Previous supplier");
    expect(html).toContain("Current offer");
    expect(html.match(/aria-pressed=/g)).toHaveLength(1);
    expect(approvalDocuments(order, "B")).toEqual([]);
  });
  it("shows frozen submitted prices, exceptions and totals separated by currency", () => {
    const line = (id: string, currency: string) => ({
      item: { id, stone_type: id, unit: "粒", data: {} },
      quantity: "4",
      choice: {
        quote_snapshot: { data: { currency, price: "85", supplier_name: "Supplier B" } },
        sales_snapshot: { data: { currency, price: "150" } },
        factory_price: "100",
        factory_currency: currency,
        selection_reason: "品質優於最低價",
      },
    });
    const order = { id: "o", number: "DEMO", title: "需求", data: {} } as InquiryOrder;
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <BossSummary
          preview={{
            order,
            packet: { id: "p", revision: 2, assignee: "Buyer" } as never,
            document: {
              data: { snapshot: { lines: [line("鑽石", "HKD"), line("晶石", "USD")] } },
            } as never,
          }}
        />
      </MemoryRouter>,
    );
    for (const text of ["HKD 340.00", "USD 340.00", "鑽石", "晶石", "品質優於最低價", "Supplier B"])
      expect(html).toContain(text);
  });
});
