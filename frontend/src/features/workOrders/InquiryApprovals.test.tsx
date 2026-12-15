import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import InquiryApprovals, {
  ApprovalDocumentPaper,
  ApprovalPaper,
  approvalStep,
  canHandleApproval,
} from "./InquiryApprovals";
import type { ApprovalDocument, ApprovalPacket, ApprovalState } from "./InquiryApprovals";
import type { InquiryOrder } from "./Inquiry";
import { taskSection } from "./documentNavigation";

const document = {
  id: "a",
  kind: "INQUIRY_APPROVAL",
  status: "APPROVED",
  is_current: true,
  can_start: false,
  can_decide: false,
  can_remind: false,
  data: {
    stage: "A",
    revision: 1,
    document_title: "工單申請表｜老闆預審",
    document_number: "TEST-R1-A",
    submitted_name: "采购甲",
    submitted_at: "2026-10-27T01:00:00Z",
    reference: "Email A",
    approver_name: "老闆",
    decision_name: "老闆",
    decision_at: "2026-10-27T02:00:00Z",
    decision_remarks: "全部核對",
    decision_reference: "Reply A",
    snapshot: {
      lines: [
        {
          item: {
            id: "1",
            stone_type: "藍寶石",
            description: "<script>alert(1)</script>",
            unit: "粒",
            data: { customer: "Customer", order_reference: "001", style: "S1", size: "3mm" },
          },
          quantity: "10",
          choice: {
            quote_snapshot: { data: { supplier_name: "Supplier", price: "85", currency: "HKD" } },
            sales_snapshot: { data: { price: "150", currency: "HKD" } },
            factory_price: "100.00",
            factory_currency: "HKD",
            quality_assessment: "符合品質",
          },
        },
      ],
    },
  },
} as ApprovalDocument;
const packet = {
  id: "p",
  revision: 1,
  assignee: "采购甲",
  status: "A_PENDING",
  documents: [document],
  can_submit_a: false,
  can_submit_b: false,
  can_revise: false,
} as ApprovalPacket;

describe("Step 5 documents and personal actions", () => {
  it("keeps a saved preliminary submission editable beside the direct submit action", () => {
    const order = {
      inquiry: {
        approval: { packets: [{ ...packet, status: "A_READY", can_submit_a: true, documents: [] }] },
        submission_reviews: { "approval-submit::p::A": { values: { remarks: "Saved note" } } },
      },
    } as unknown as InquiryOrder;
    const router = createMemoryRouter([
      { path: "/", element: <InquiryApprovals order={order} reload={async () => {}} /> },
    ]);
    const html = renderToStaticMarkup(<RouterProvider router={router} />);
    for (const value of ["确认说明（选填）", "Saved note", "提交审批主管预审"])
      expect(html).toContain(value);
    expect(html).toMatch(/保\s*存/);
    expect(html).not.toContain("保存并预览");
  });
  it("offers a highlighted recall after the submit form only for the matching authorized quotation", () => {
    function render(quotationId: string, allowed: boolean) {
      const order = {
        inquiry: {
          approval: { packets: [{ ...packet, status: "A_READY", can_submit_a: true, documents: [] }] },
          quotation: { packets: [{ id: quotationId, can_recall_return: allowed }] },
        },
      } as unknown as InquiryOrder;
      const router = createMemoryRouter([
        { path: "/", element: <InquiryApprovals order={order} reload={async () => {}} /> },
      ]);
      return renderToStaticMarkup(<RouterProvider router={router} />);
    }
    const html = render("p", true);
    expect(html.indexOf("work-recall-actions")).toBeGreaterThan(html.indexOf("提交审批主管预审"));
    expect(html).toContain("撤回原因");
    for (const other of [render("other", true), render("p", false)])
      expect(other).not.toContain("撤回原因");
  });
  it("routes both approvals and buyer submissions to the processing section", () => {
    for (const action of [
      "approval_a",
      "approval_b",
      "approval_submit_a",
      "approval_submit_b",
      "approval_revise",
      "approval-recall",
    ])
      expect(taskSection(action)).toBe("approval");
  });
  it("shows ordered A then B progress and return at the correct node", () => {
    for (const [status, step] of Object.entries({
      A_READY: 0,
      A_PENDING: 1,
      B_READY: 2,
      B_PENDING: 2,
      APPROVED: 3,
    }))
      expect(approvalStep({ ...packet, status })).toBe(step);
    expect(approvalStep({ ...packet, status: "RETURNED" })).toBe(1);
    expect(
      approvalStep({
        ...packet,
        status: "RETURNED",
        documents: [{ ...document, data: { ...document.data, stage: "B" } }],
      }),
    ).toBe(2);
  });
  it("reading a completed or other-person document does not allow processing", () => {
    const state = {
      packets: [packet],
      can_view_documents: true,
      purchase_authorized: false,
    } as ApprovalState;
    expect(canHandleApproval(state)).toBe(false);
    expect(canHandleApproval({ ...state, packets: [{ ...packet, can_submit_b: true }] })).toBe(true);
    expect(
      canHandleApproval({
        ...state,
        packets: [{ ...packet, documents: [{ ...document, can_start: true }] }],
      }),
    ).toBe(true);
  });
  it("prints immutable data, actual name/time/email and no interactive controls", () => {
    const html = renderToStaticMarkup(<ApprovalDocumentPaper document={document} />);
    for (const value of [
      "老闆",
      "采购甲",
      "整张批准",
      "Email A",
      "Reply A",
      "Supplier",
      "100.00",
      "3mm",
      "001",
      "HKT",
    ])
      expect(html).toContain(value);
    expect(html).not.toMatch(/<button|<input|<textarea|<form|<script/);
    expect(html).toContain("&lt;script&gt;");
  });
  it("hides prices/references from room-only paper readers and labels old decisions", () => {
    const html = renderToStaticMarkup(
      <ApprovalDocumentPaper document={{ ...document, is_current: false }} prices={false} />,
    );
    expect(html).not.toContain("Supplier");
    expect(html).not.toContain("Email A");
    expect(html).toContain("历史版本");
    expect(html).toContain("老闆");
  });
  it("distinguishes authorized purchases from actual purchasing and preserves history", () => {
    const order = {
      inquiry: {
        approval: {
          packets: [{ ...packet, documents: [document, { ...document, id: "old", is_current: false }] }],
          can_view_documents: true,
          purchase_authorized: true,
        },
      },
    } as InquiryOrder;
    const html = renderToStaticMarkup(<ApprovalPaper order={order} />);
    expect(html).toContain("取得采购授权");
    expect(html).toContain("购买及交收记录见第六部分");
    expect(html).toContain("历史版本");
  });
});
