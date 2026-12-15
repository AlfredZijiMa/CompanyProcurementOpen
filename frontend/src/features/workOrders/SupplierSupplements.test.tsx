import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../../i18n/LanguageProvider";
import { taskSection } from "./documentNavigation";
import SupplierSupplements, { type SupplementState } from "./SupplierSupplements";
import SimpleQuotation from "./SimpleQuotation";
import type { InquiryOrder } from "./Inquiry";
import type { FulfilRecord } from "./InquiryFulfilment";

const quote = {
  supplier_name: "Supplier 2",
  quote_id: "q2",
  price: "24",
  currency: "HKD",
  unit: "CT",
  current: true,
};
const line = { id: "ruby", label: "Ruby", quotes: [quote] };
function render(state: SupplementState) {
  return renderToStaticMarkup(
    <LanguageProvider>
      <SupplierSupplements
        order={{ id: "order" } as InquiryOrder}
        record={{ id: "purchase" } as FulfilRecord}
        state={state}
        reload={async () => {}}
      />
    </LanguageProvider>,
  );
}
describe("supplemental purchase workspace", () => {
  it("keeps the original quotation page separate from the supplemental editor", () => {
    const state = { buyer: true, lines: [line], entries: [] };
    const order = {
      lines: [
        {
          id: "ruby",
          stone_type: "Ruby",
          unit: "CT",
          quantity: 8,
          data: { shape: "Pear", size: "3x5", grade: "3061F" },
        },
      ],
      inquiry: {
        quotation: { packets: [{ id: "packet", assignee: "Buyer" }] },
        fulfilment: {
          records: [{ id: "purchase", packet_id: "packet", data: { supplier_supplements: state } }],
        },
      },
    } as unknown as InquiryOrder;
    expect(render(state)).not.toContain("<form");
    const original = renderToStaticMarkup(<SimpleQuotation order={order} reload={async () => {}} />);
    expect(original).not.toContain("补充供应商");
    const editor = renderToStaticMarkup(
      <SupplierSupplements
        order={order}
        record={{ id: "purchase" } as FulfilRecord}
        state={state}
        reload={async () => {}}
        onPurchased={() => {}}
      />,
    );
    expect(editor).toContain("Supplier 2");
    expect(editor).toContain("24 HKD／CT");
    expect(editor).toContain("目前采用");
    expect(editor).toContain("Ruby · Pear · 3x5 · 3061F · 8.00 · CT");
    expect(editor).toContain("新增供应商");
    const saved = renderToStaticMarkup(
      <SupplierSupplements
        order={order}
        record={{ id: "purchase" } as FulfilRecord}
        state={{
          ...state,
          lines: [
            { ...line, draft: { approved_id: quote.quote_id, candidates: [], recommended_index: null } },
          ],
        }}
        reload={async () => {}}
        onPurchased={() => {}}
      />,
    );
    expect(saved).toContain("选择已保存");
    expect(saved).not.toContain('aria-label="删除暂存选择"');
    expect(saved).toContain('aria-pressed="true"');
    expect(saved).toContain("采用已批报价并返回购买");
  });
  it("routes supplemental approval tasks to the dedicated section", () => {
    for (const action of ["supplement_review", "supplement_boss"])
      expect(taskSection(action)).toBe("supplement");
  });
  it("reopens an editing draft on the quotation form", () => {
    const state: SupplementState = {
      buyer: true,
      lines: [{ ...line, draft: { step: "quote", recommended_index: null, candidates: [quote] } }],
      entries: [],
    };
    const html = renderToStaticMarkup(
      <SupplierSupplements
        order={{ id: "order" } as InquiryOrder}
        record={{ id: "purchase" } as FulfilRecord}
        state={state}
        reload={async () => {}}
        onPurchased={() => {}}
      />,
    );
    expect(html).toContain("确认报价，下一步建议采纳");
    expect(html).not.toContain("supplement-quote-cards");
  });
  it("shows the restored offer card as the only delete action after recall", () => {
    const entry = {
      id: "request",
      line_id: line.id,
      status: "RECALLED",
      quantity: null,
      reason: null,
      quote,
      can_review: false,
      can_delete: true,
    };
    const state = {
      buyer: true,
      lines: [{ ...line, draft: { source_id: entry.id, candidates: [quote], recommended_index: 0 } }],
      entries: [entry],
    };
    const html = renderToStaticMarkup(
      <SupplierSupplements
        order={{ id: "order" } as InquiryOrder}
        record={{ id: "purchase" } as FulfilRecord}
        state={state}
        reload={async () => {}}
        onPurchased={() => {}}
      />,
    );
    expect(html).toContain('aria-label="删除 供应商报价 1"');
    expect(html).not.toContain('aria-label="删除 Supplier 2');
    expect(html).not.toContain("已撤回");
    expect(html).toContain("返回修改报价");
    expect(html).not.toContain("继续编辑</span>");
    const history = render({ ...state, lines: [line] });
    expect(history).toContain("已撤回");
    expect(history).not.toContain("action-button-delete");
  });
  it("allows withdrawal only until Reviewer starts the submitted review", () => {
    const entry = {
      id: "req",
      line_id: "ruby",
      status: "REVIEW",
      quantity: null,
      reason: null,
      quote,
      can_review: false,
      can_recall: true,
    };
    function buyerView(started: boolean, status = "REVIEW") {
      return renderToStaticMarkup(
        <LanguageProvider>
          <SupplierSupplements
            order={{ id: "order" } as InquiryOrder}
            record={{ id: "purchase" } as FulfilRecord}
            state={{
              buyer: true,
              lines: [line],
              entries: [{ ...entry, status, review_started: started, can_recall: !started }],
            }}
            reload={async () => {}}
            onPurchased={() => {}}
          />
        </LanguageProvider>,
      );
    }
    expect(buyerView(false)).toContain("待审批主管审批");
    expect(buyerView(false)).toContain("撤回申请");
    expect(buyerView(false)).toContain("action-button-recall");
    expect(buyerView(false)).not.toContain("取消新增");
    expect(buyerView(true)).toContain("审批主管审批中");
    expect(buyerView(true)).not.toContain("撤回申请");
    expect(buyerView(true, "BOSS")).toContain("待老板审批");
    expect(buyerView(true)).toContain("其他石料可分别提交审批");
    vi.stubGlobal("localStorage", { getItem: () => "en-SG" });
    try {
      expect(buyerView(false)).toContain("before Reviewer starts reviewing");
      expect(buyerView(true)).toContain("Reviewer approval in progress");
      expect(buyerView(true, "BOSS")).toContain("Awaiting boss approval");
      expect(buyerView(true, "BOSS")).toContain("submit the next batch");
    } finally {
      vi.unstubAllGlobals();
    }
    const reviewerView = render({
      buyer: false,
      lines: [line],
      entries: [{ ...entry, can_review: true, can_recall: false }],
    });
    expect(reviewerView).toContain("开始审批主管审批");
    expect(reviewerView).not.toContain("批准报价");
  });
  it("shows boss quotation fields only on an actionable final review", () => {
    const entry = {
      id: "req",
      line_id: "ruby",
      status: "BOSS",
      quantity: "2",
      reason: "partial delivery",
      quote,
      can_review: true,
    };
    const state = { buyer: false, lines: [line], entries: [entry] };
    expect(render(state)).toContain('value="Supplier 2"');
    expect(render({ ...state, entries: [{ ...entry, can_review: false }] })).not.toContain("<form");
  });
});
