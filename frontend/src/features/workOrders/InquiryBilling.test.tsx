import { describe, it, expect, vi } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { LanguageProvider } from "../../i18n/LanguageProvider";
import { renderToStaticMarkup } from "react-dom/server";
import InquiryBilling, { BillingHistory, BillingPaper, canHandleBilling } from "./InquiryBilling";
import type { BillingRecord, BillingState } from "./InquiryBilling";
import type { InquiryOrder } from "./Inquiry";
import { taskSection } from "./documentNavigation";

const invoice = {
  id: "inv",
  kind: "INQUIRY_INVOICE",
  status: "VERIFIED",
  label: "工廠已核對",
  can_start: false,
  can_edit: false,
  data: {
    number: "INV-01",
    supplier: "Supplier",
    invoice_date: "2026-10-28",
    amount: "100",
    currency: "HKD",
    term_days: 180,
    due_date: "2027-04-26",
    items: [
      {
        batch_id: "b",
        line_id: "l",
        stone_number: "STONE-01",
        warehouse_number: "WH-01",
        stone_type: "鑽石",
        quantity: "2",
        unit: "粒",
        unit_price: "50",
        currency: "HKD",
      },
    ],
    history: [
      {
        action: "transfer",
        name: "核票员",
        at: "2026-10-28T02:00:00Z",
        values: { transfer_reference: "HANDOFF-01" },
      },
      {
        action: "verify",
        name: "工廠核對人",
        at: "2026-10-28T03:00:00Z",
        values: { remarks: "<script>unsafe</script>" },
      },
    ],
  },
} as unknown as BillingRecord;
describe("Invoice and HK closure paper", () => {
  it("renders the buyer invoice form and its handover history in English", () => {
    const record = {
      ...invoice,
      kind: "BUYER_SETTLEMENT",
      status: "BUYER_INVOICE",
      action: "submit-invoice",
      can_edit: true,
      data: {
        batch_ids: ["one", "two", "three"],
        history: [
          { action: "claim", name: "測試買手", values: { remarks: "確認開始處理" } },
          { action: "submit-invoice", values: { remarks: "手寫備註" } },
        ],
      },
    };
    const balances = ["one", "two"].map((id) => ({
      batch_id: id,
      delivery_number: "DN-" + id,
      line_id: "stone",
      stone_type: "Diamond",
      supplier_key: id,
      supplier: "Supplier " + id,
      currency: "USD",
      remaining: "1",
      retained: "1",
      unit_price: "10",
      unit: "CT",
    }));
    balances.push(
      { ...balances[0], batch_id: "three", delivery_number: "DN-three" },
      { ...balances[0], line_id: "another" },
    );
    const order = {
      id: "test",
      inquiry: { billing: { workflow: "BUYER_OFFLINE", balances, records: [record] } },
    } as unknown as InquiryOrder;
    vi.stubGlobal("localStorage", { getItem: () => "en-SG" });
    try {
      const router = createMemoryRouter([
        { path: "/", element: <InquiryBilling order={order} reload={async () => {}} /> },
      ]);
      const html = renderToStaticMarkup(
        <LanguageProvider>
          <RouterProvider router={router} />
          <BillingHistory r={record} />
        </LanguageProvider>,
      );
      expect(html.match(/type="submit"/g)).toHaveLength(2);
      expect(html.match(/>Delivery note DN-one<\/th>/g)).toHaveLength(1);
      expect(html).toContain("Subtotal");
      expect(html).toContain("Calculated total");
      expect(html).toContain("Actual invoice amount");
      expect(html).toContain("Delivery note DN-three");
      for (const source of balances) expect(html).toContain(source.supplier + " · USD");
      for (const text of [
        "Invoice notes (optional)",
        "Before submitting",
        "I have checked the invoice number",
        "Confirm this invoice",
        "The buyer checks the paper documents",
        "Confirmation notes / return reason",
        "Confirm start of processing",
        "測試買手",
        "手寫備註",
      ])
        expect(html).toContain(text);
      expect(html).not.toMatch(/確認開始處理|提交前核對|確認發票並提交驗收/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("keeps a verified invoice ahead of the next supplier with the submitted amount and notes", () => {
    const source = {
      batch_id: "a",
      line_id: "l",
      supplier_key: "first",
      supplier: "First",
      stone_type: "Diamond",
      unit: "CT",
      currency: "USD",
      unit_price: "75",
      retained: "2",
      remaining: "0",
      delivery_number: "10003",
    };
    const pending = {
      ...source,
      batch_id: "b",
      supplier_key: "second",
      supplier: "Second",
      remaining: "2",
    };
    const verified = {
      ...invoice,
      packet_id: "p",
      data: {
        number: "14556",
        supplier: "First",
        amount: "140",
        currency: "USD",
        calculated_invoice_amount: "150.00",
        registration_remarks: "Paper adjustment",
        receipt_number: "00223",
        items: [{ ...source, quantity: "2", remaining: "2" }],
      },
    };
    const buyer = {
      id: "buyer",
      label: "待核对发票",
      kind: "BUYER_SETTLEMENT",
      packet_id: "p",
      status: "BUYER_INVOICE",
      action: "submit-invoice",
      can_edit: true,
      data: { batch_ids: ["a", "b"] },
    };
    const order = {
      id: "test",
      inquiry: {
        billing: { workflow: "BUYER_OFFLINE", balances: [source, pending], records: [buyer, verified] },
      },
    } as unknown as InquiryOrder;
    const router = createMemoryRouter([
      { path: "/", element: <InquiryBilling order={order} reload={async () => {}} /> },
    ]);
    const html = renderToStaticMarkup(
      <LanguageProvider>
        <RouterProvider router={router} />
      </LanguageProvider>,
    );
    expect(html).toContain("First · 14556 · USD · 140");
    expect(html.indexOf("First · 14556")).toBeLessThan(html.indexOf("Second · USD"));
    expect(html.match(/id="billing-resource-inv"/g)).toHaveLength(1);
    for (const value of ["00223", "Paper adjustment", "150.00", "75/CT"]) expect(html).toContain(value);
    expect(html.match(/type="submit"/g)).toHaveLength(1);
  });
  it("shows the requester the settlement print action before acknowledging closure", () => {
    const root = {
      ...invoice,
      id: "root",
      kind: "INQUIRY_BILLING",
      status: "CLOSED",
      data: { history: [] },
    };
    const order = {
      id: "closed",
      inquiry: {
        billing: {
          workflow: "BUYER_OFFLINE",
          balances: [],
          records: [root],
          complete: true,
          can_acknowledge: true,
        },
      },
    } as unknown as InquiryOrder;
    const router = createMemoryRouter([
      { path: "/", element: <InquiryBilling order={order} reload={async () => {}} /> },
    ]);
    const html = renderToStaticMarkup(
      <LanguageProvider>
        <RouterProvider router={router} />
      </LanguageProvider>,
    );
    expect(html).toContain("我已知悉买手完成结单");
    expect(html).toContain("重新打印结算汇总");
    expect(html).not.toContain('type="submit"');
  });
  it("routes all billing tasks to the work section", () => {
    for (const a of [
      "billing_request_invoice",
      "billing_buyer_notify",
      "billing_submit_invoice",
      "billing_finish_check",
      "billing_receive",
      "billing_transfer",
      "billing_register",
      "billing_verify",
      "billing_hk_review",
      "billing_correct_hk",
      "billing_close",
    ])
      expect(taskSection(a)).toBe("billing");
  });
  it("only opens operations for a currently authorized actor", () => {
    const state = {
      records: [invoice],
      complete: true,
      balances: [],
      can_initialize: false,
    } as BillingState;
    expect(canHandleBilling(state)).toBe(false);
    expect(canHandleBilling({ ...state, records: [{ ...invoice, can_start: true }] })).toBe(true);
  });
  it("prints invoice allocation, named custody and dates without interactive controls", () => {
    const order = { inquiry: { billing: { records: [invoice] } } } as InquiryOrder;
    const html = renderToStaticMarkup(<BillingPaper order={order} />);
    for (const s of [
      "INV-01",
      "WH-01",
      "STONE-01",
      "180",
      "2027/04/26",
      "核票员",
      "HANDOFF-01",
      "工廠核對人",
      "HKT",
    ])
      expect(html).toContain(s);
    expect(html).not.toMatch(/<button|<form|<input|<script/);
    expect(html).toContain("&lt;script&gt;");
  });
});
