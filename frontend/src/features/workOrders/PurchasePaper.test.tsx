import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PurchasePaper from "./PurchasePaper";
import { canProcessInquiry } from "./documentNavigation";
import type { InquiryOrder } from "./Inquiry";

const sample = (): InquiryOrder => ({
  id: "order",
  number: "WO-REVIEW",
  title: "查閱測試",
  source_reference: "001",
  status: "INTERNAL_REVIEW",
  version: 8,
  policy: {},
  data: { demand_room: "LF" },
  people: { "2": "验收员" },
  actions: [],
  tasks: [],
  files: [],
  allocations: [],
  invoice_lines: [],
  events: [],
  resources: [],
  packets: [],
  lines: [
    {
      id: "line",
      status: "OPEN",
      category: "GEMSTONE",
      stone_type: "藍寶石",
      description: "圓形",
      quantity: "2",
      unit: "粒",
      gap: "2",
      supplied: "0",
      buyer_id: null,
      revision: 1,
      data: { size: "3mm" },
    },
  ],
  inquiry: {
    is_owner: false,
    creator: "申请员",
    round: 1,
    query_rooms: ["PY"],
    completed_rooms: ["PY"],
    reply_rooms: [],
    supplement_rooms: [],
    progress: [],
    replies: [],
    can_close: false,
    offers: [
      {
        id: "offer",
        line_id: "line",
        reply_id: "reply",
        room: "PY",
        actor_id: 2,
        kind: "AVAILABLE",
        source_reference: "庫存001",
        stone_type: "藍寶石",
        description: "圓形",
        quantity: "2",
        unit: "粒",
      },
    ],
    adoptions: [],
    coverage: [
      {
        line_id: "line",
        status: "AVAILABLE",
        offered_quantity: "2",
        confirmed_quantity: "0",
        gap: "2",
        fully_covered: false,
      },
    ],
    internal: {
      started: true,
      can_start: false,
      can_cancel: false,
      purchase_requests: [],
      cases: [
        {
          id: "case",
          status: "IN_TRANSIT",
          assignee: "采购甲",
          data: {
            line_ids: ["line"],
            gaps: { line: "2" },
            tracking_number: "TRACK-123",
            delivery_number: "DEL-1",
            shipped_at: "2026-10-26T02:00:00Z",
            transport_reference: "快遞",
            can_transport: true,
          },
          checks: [],
          can_check: false,
          can_ship: false,
          can_receive: false,
          can_request_purchase: false,
        },
      ],
    },
  },
});

describe("統一工單查閱快照", () => {
  it("展示包含石房整單備註與外購申請說明，不只顯示簽回狀態", () => {
    const order = sample();
    order.inquiry.replies = [
      {
        id: "r",
        actor_id: 2,
        line_id: "line",
        status: "CONFIRMED",
        data: {
          room: "PY",
          result: "NONE",
          order_comment: "本房整單查核備註",
          replied_at: "2026-10-26T02:00:00Z",
        },
      },
    ];
    order.inquiry.external = {
      application: {
        id: "app",
        status: "SUBMITTED",
        data: {
          number: "P-001",
          remarks: "僅申購未覆蓋部分",
          origin: "HK",
          requested_at: "2026-10-26T02:00:00Z",
          submitted_at: "2026-10-26T03:00:00Z",
        },
      },
      signatures: [],
      can_start: false,
      can_submit: false,
      can_revise: false,
      can_discard: false,
      can_recall_application: false,
      can_remind: false,
    };
    const html = renderToStaticMarkup(<PurchasePaper order={order} />);
    for (const token of [
      "本房整單查核備註",
      "僅申購未覆蓋部分",
      "P-001",
      "正式提交时间",
      "11:00:00 HKT",
    ])
      expect(html).toContain(token);
    expect(html).not.toContain("<form");
  });
  it("未開始處理也顯示完整表單、來源、人名、缺口及物流，沒有編輯表單", () => {
    const order = sample();
    const html = renderToStaticMarkup(<PurchasePaper order={order} />);
    for (const text of [
      "寶石訂購表",
      "藍寶石",
      "庫存001",
      "验收员",
      "采购甲",
      "TRACK-123",
      "DEL-1",
      "已发料，待发起人验收",
      "10:00:00 HKT",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
    expect(canProcessInquiry(order)).toBe(false);
  });
  it("最新保存版本即渲染最新採用與實收結果，不複製到另一份表單資料", () => {
    const order = sample();
    order.version = 9;
    order.inquiry.internal!.cases[0].status = "RECEIVED";
    order.inquiry.internal!.cases[0].data.receipts = [
      {
        offer_id: "offer",
        source_reference: "驗收來源",
        stone_type: "藍寶石",
        quantity: "2",
        unit: "粒",
        weight: "1.2",
        weight_unit: "CT",
      },
    ];
    const html = renderToStaticMarkup(<PurchasePaper order={order} />);
    expect(html).toContain("第 9 版");
    expect(html).toContain("内调交收已办结");
    expect(html).toContain("驗收來源");
    expect(html).toContain("1.2");
  });
  it("處理入口只根據本人能力顯示，而非有共享核查記錄就可處理", () => {
    const order = sample();
    expect(canProcessInquiry(order)).toBe(false);
    order.inquiry.internal!.cases[0].can_receive = true;
    expect(canProcessInquiry(order)).toBe(true);
    order.inquiry.internal!.cases[0].can_receive = false;
    order.inquiry.reply_rooms = ["PY"];
    expect(canProcessInquiry(order)).toBe(true);
  });
});
