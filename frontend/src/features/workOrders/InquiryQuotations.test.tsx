import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  QuotationReturnSummary,
  updateQuotationEditors,
  QuotationLine,
  QuotationPaper,
  quotationStep,
  quoteRequirements,
  QuotationComparison,
  quotationCompletion,
} from "./InquiryQuotations";
import { canProcessInquiry, taskSection } from "./documentNavigation";
import type { InquiryOrder } from "./Inquiry";
import type { Row, Dict } from "./domain";

vi.mock("../../hooks/useUnsavedChanges", () => ({ useUnsavedChanges: () => () => undefined }));

const quote = (id: string, supplier: string, price: string, currency = "HKD"): Row => ({
  id,
  status: "RECORDED",
  line_id: "line",
  data: {
    supplier_name: supplier,
    price,
    currency,
    unit: "粒",
    quotation_date: "2026-10-26",
    reference: "WeChat reference",
  },
});
function sample(): InquiryOrder {
  return {
    id: "order",
    number: "Q-001",
    title: "Price review",
    source_reference: "001",
    status: "QUOTING",
    version: 10,
    data: {},
    policy: {},
    resources: [],
    files: [],
    packets: [],
    actions: [],
    tasks: [],
    events: [],
    allocations: [],
    people: {},
    lines: [
      {
        id: "line",
        category: "GEMSTONE",
        stone_type: "藍寶石",
        description: "圓形",
        quantity: "2",
        unit: "粒",
        gap: "2",
        supplied: "0",
        buyer_id: 2,
        revision: 1,
        status: "OPEN",
        data: {},
      },
    ],
    inquiry: {
      is_owner: false,
      creator: "申请员",
      query_rooms: ["PY"],
      round: 1,
      completed_rooms: ["PY"],
      reply_rooms: [],
      supplement_rooms: [],
      progress: [],
      replies: [],
      offers: [],
      coverage: [],
      adoptions: [],
      can_close: false,
      quotation: {
        can_view_prices: true,
        can_confirm: false,
        packets: [
          {
            id: "packet",
            buyer_id: 2,
            revision: 1,
            status: "PRICED",
            snapshot: null,
            snapshot_hash: "hash",
            assignee: "采购甲",
            can_start: false,
            can_edit: false,
            can_remind: false,
            can_reopen: false,
            data: {
              quantities: { line: "2" },
              returned_at: "2026-10-26T03:00:00Z",
              returned_name: "采购甲",
              return_remarks: "全部核對完成",
              choices: {
                line: {
                  quote_snapshot: quote("q", "公司A", "85"),
                  factory_price: "100.00",
                  factory_currency: "HKD",
                  coefficient: "0.85",
                  coefficient_version: 1,
                  quality_assessment: "符合品質",
                  confirmed_name: "采购甲",
                  confirmed_at: "2026-10-26T02:00:00Z",
                  selection_reason: "品質更佳",
                },
              },
            },
            sales: [
              {
                id: "sales",
                status: "CONFIRMED",
                line_id: "line",
                data: {
                  price: "150",
                  currency: "HKD",
                  unit: "粒",
                  sales_provider: "銷售同事",
                  confirmed_name: "采购甲",
                  confirmed_at: "2026-10-26T01:00:00Z",
                  reference: "Sales WeChat",
                },
              },
            ],
            quotes: [quote("q", "公司A", "85")],
          },
        ],
      },
    },
  };
}

describe("Step 4 統一原表及價格確認", () => {
  it("回交後仍可透過處理入口撤回；舊申請人退回權限不再開啟入口", () => {
    const order = sample();
    const p = order.inquiry.quotation!.packets[0];
    p.can_recall_return = true;
    expect(canProcessInquiry(order)).toBe(true);
    p.can_recall_return = false;
    p.can_reopen = true;
    expect(canProcessInquiry(order)).toBe(false);
  });
  it("只統計本子單已保存的售價、有效報價及選商", () => {
    const p = sample().inquiry.quotation!.packets[0];
    p.data.quantities = { line: "2", second: "3" };
    expect(quotationCompletion(p)).toEqual({ total: 2, sales: 1, quoted: 1, selected: 1 });
    p.quotes[0].status = "SUPERSEDED";
    expect(quotationCompletion(p).quoted).toBe(0);
  });
  it("處理頁可比較有效報價，保留更正歷史且不跨幣種比較最低價", () => {
    const old = { ...quote("old", "歷史公司", "1"), status: "SUPERSEDED" };
    const html = renderToStaticMarkup(
      <QuotationComparison
        quotes={[
          old,
          quote("a", "公司甲", "90"),
          quote("b", "公司乙", "85"),
          quote("usd", "美金公司", "100", "USD"),
        ]}
        selectedId="a"
      />,
    );
    expect(html).toContain("历史报价（已更正）");
    expect(html).toContain("已确认选用");
    expect(html.match(/同币种最低报价/g)).toHaveLength(2);
    expect(html).toContain("不强制凑数");
    expect(html).toContain("毋须上传附件");
    expect(html).not.toContain("<input");
  });
  it("多石料子單以全部項目進度為準，不將一項完成冒充整單完成", () => {
    const p = sample().inquiry.quotation!.packets[0];
    p.status = "QUOTATION";
    p.data.quotation_started_at = "started";
    p.data.quantities = { line: "2", second: "3" };
    expect(quotationStep(p)).toBe(1);
    p.sales.push({ ...p.sales[0], id: "s2", line_id: "second" });
    expect(quotationStep(p)).toBe(2);
    p.quotes.push({ ...p.quotes[0], id: "q2", line_id: "second" });
    expect(quotationStep(p)).toBe(3);
    p.status = "PRICED";
    expect(quotationStep(p)).toBe(4);
  });
  it("顯示真實經辦／銷售提供人、買價與廠價、香港確認時間，不製造批准", () => {
    const html = renderToStaticMarkup(<QuotationPaper order={sample()} />);
    for (const value of [
      "采购甲",
      "銷售同事",
      "150",
      "100.00",
      "0.85",
      "09:00:00 HKT",
      "11:00:00 HKT",
      "均不代表老板已批准",
    ])
      expect(html).toContain(value);
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
  });
  it("無商業資料權限只呈現進度；完整查閱本身不給處理入口", () => {
    const order = sample();
    order.inquiry.quotation!.can_view_prices = false;
    order.inquiry.quotation!.packets[0].quotes = [];
    order.inquiry.quotation!.packets[0].sales = [];
    const html = renderToStaticMarkup(<QuotationPaper order={order} />);
    expect(html).toContain("价格按商业资料权限查阅");
    expect(html).not.toContain("公司A");
    expect(html).not.toContain("100.00");
    expect(canProcessInquiry(order)).toBe(false);
    order.inquiry.quotation!.packets[0].can_start = true;
    expect(canProcessInquiry(order)).toBe(true);
  });
  it("不同工單操作仍定位本人詢價頁，不當作外購簽回", () => {
    expect(taskSection("external_quote")).toBe("quotation");
    expect(taskSection("quotation_review")).toBe("quotation");
    expect(taskSection("external_signoff")).toBe("external");
  });
  it("依供應商數、同幣種最低價及混幣種決定需要的理由", () => {
    const quotes = [quote("a", "公司A", "85"), quote("b", "公司B", "80"), quote("c", "公司C", "90")];
    expect(quoteRequirements(quotes, "a")).toEqual({ few: false, mixed: false, nonLowest: true });
    expect(quoteRequirements(quotes, "b")).toEqual({ few: false, mixed: false, nonLowest: false });
    expect(quoteRequirements([quotes[0], quote("usd", "公司B", "10", "USD")], "a")).toEqual({
      few: true,
      mixed: true,
      nonLowest: false,
    });
    expect(quoteRequirements([quote("a", " SAME ", "80"), quote("b", "same", "85")], "a").few).toBe(
      true,
    );
  });
  it("新文字經React轉義，前版記錄不冒充本版確認", () => {
    const order = sample();
    order.inquiry.quotation!.packets[0].quotes[0].data.supplier_name = "<script>bad()</script>";
    order.inquiry.quotation!.packets[0].data.history = [{}];
    const html = renderToStaticMarkup(<QuotationPaper order={order} />);
    expect(html).not.toContain("<script>");
    expect(html).toContain("旧版不代表本版有效确认");
  });
});

it("報價編輯中仍可返回已保存售價，空列表禁止保存並移除還原入口", () => {
  const order = sample();
  const p = order.inquiry.quotation!.packets[0];
  p.status = "QUOTATION";
  p.can_edit = true;
  p.quotes = [];
  p.data.choices = {};
  const html = renderToStaticMarkup(
    <QuotationLine
      order={order}
      p={p}
      line={order.lines[0]}
      reload={async () => {}}
      today="2026-11-05"
      onEditing={() => {}}
      handoff={null}
      canHandoff={false}
      onHandoff={() => {}}
      isHandoff={false}
      onBack={() => {}}
    />,
  );
  const previous = html.match(/<button[^>]*>[^<]*<span>上一步<\/span><\/button>/)?.[0];
  expect(previous).toBeTruthy();
  expect(previous).not.toContain("disabled");
  expect(html).not.toContain("还原未保存修改");
  const edit = html.match(/<button[^>]*>(?:<span>)?编辑销售定价(?:<\/span>)?<\/button>/)?.[0];
  expect(edit).toBeTruthy();
  expect(edit).not.toContain("disabled");
  expect(html).toMatch(/<button[^>]*disabled[^>]*>保存报价并下一步<\/button>/);
  expect(html).toContain("150");
});

it("跨步編輯保留其他表單，全部保存後才解除回交鎖定", () => {
  const editing = updateQuotationEditors(["quotes"], null, "sales");
  expect(editing).toEqual(["quotes", "sales"]);
  expect(updateQuotationEditors(editing, null, "sales")).toEqual(editing);
  const afterSales = updateQuotationEditors(editing, "sales", "quotes");
  expect(afterSales).toEqual(["quotes"]);
  const selection = updateQuotationEditors(afterSales, "quotes", "selection");
  expect(selection).toEqual(["selection"]);
  const revisit = updateQuotationEditors(selection, null, "quotes");
  expect(revisit).toEqual(["selection", "quotes"]);
  expect(updateQuotationEditors(revisit, "selection", null)).toEqual(["quotes"]);
  expect(updateQuotationEditors(["selection"], "selection", null)).toEqual([]);
});

it("uses the in-app sales step before supplier quotation when stage Excel is disabled", () => {
  const order = sample();
  const p = order.inquiry.quotation!.packets[0];
  p.status = "QUOTATION";
  p.can_edit = true;
  p.sales = [];
  p.quotes = [];
  p.data.choices = {};
  const html = renderToStaticMarkup(
    <QuotationLine
      order={order}
      p={p}
      line={order.lines[0]}
      reload={async () => {}}
      today="2026-11-05"
      onEditing={() => {}}
      handoff={null}
      canHandoff={false}
      onHandoff={() => {}}
      isHandoff={false}
      onBack={() => {}}
    />,
  );
  expect(html).not.toContain("一并确认销售价及供应商报价");
  expect(html).not.toContain('type="file"');
  expect(html).toContain('role="tablist"');
  expect(html).toContain("1. 确认销售卖价");
  expect(html).toMatch(/aria-disabled="true"[^>]*>2. 供应商报价/);
  expect(html).toContain("确认销售定价后，继续填写供应商报价。");
});

it("return review includes every assigned stone and excludes other buyers stones", () => {
  const order = sample(),
    p = order.inquiry.quotation!.packets[0];
  order.lines.push(
    { ...order.lines[0], id: "second", stone_type: "RubyTwo" },
    { ...order.lines[0], id: "other", stone_type: "OtherBuyerStone" },
  );
  p.data.quantities = { line: "2", second: "3" };
  const original = (p.data.choices as Record<string, Dict>).line;
  p.data.choices = {
    line: { ...original, sales_snapshot: p.sales[0] },
    second: {
      ...original,
      sales_snapshot: { ...p.sales[0], data: { price: "200", currency: "HKD" } },
      factory_price: "97.50",
      calculated_factory_price: "100.00",
      factory_price_adjusted: true,
      factory_price_reason: "<script>margin</script>",
    },
  };
  const html = renderToStaticMarkup(<QuotationReturnSummary order={order} packet={p} />);
  for (const value of ["RubyTwo", "150", "200", "100.00", "85 ÷ 0.85"]) expect(html).toContain(value);
  expect(html).not.toContain("97.50");
  expect(html).not.toContain("OtherBuyerStone");
  expect(html).not.toContain("<script>margin");
});
