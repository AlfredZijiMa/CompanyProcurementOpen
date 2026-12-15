import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import ExternalApplication from "./ExternalApplication";
import InternalSourcing from "./InternalSourcing";
import InquiryApprovals from "./InquiryApprovals";
import InquiryFulfilment, { FulfilHistory } from "./InquiryFulfilment";
import { LanguageProvider } from "../../i18n/LanguageProvider";
import type { InquiryOrder } from "./Inquiry";

vi.mock("../../hooks/useUnsavedChanges", () => ({ useUnsavedChanges: () => () => {} }));
const reload = async () => {};
const base = {
  id: "o",
  status: "INQUIRY",
  version: 2,
  data: { demand_room: "LF" },
  lines: [],
  inquiry: { coverage: [] },
};
const render = (element: React.ReactNode) =>
  renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>);

describe("recalled submissions reopen with editable previous values", () => {
  it("prefills external request text", () => {
    const order = {
      ...base,
      inquiry: {
        ...base.inquiry,
        external: {
          can_start: true,
          signatures: [],
          application: null,
          request_draft: { remarks: "Original request text" },
        },
      },
    } as unknown as InquiryOrder;
    expect(render(<ExternalApplication order={order} reload={reload} />)).toMatch(
      /<textarea[^>]*>Original request text<\/textarea>/,
    );
  });
  it("prefills named assignment text", () => {
    const order = {
      ...base,
      inquiry: {
        internal: {
          can_start: true,
          started: false,
          cases: [],
          purchase_requests: [],
          start_draft: { remarks: "Original assignment text" },
        },
      },
    } as unknown as InquiryOrder;
    expect(render(<InternalSourcing order={order} reload={reload} />)).toMatch(
      /<textarea[^>]*>Original assignment text<\/textarea>/,
    );
  });
  it("prefills the matching approval stage without restoring any decision", () => {
    const order = {
      ...base,
      inquiry: {
        approval: {
          packets: [
            {
              id: "p",
              revision: 1,
              status: "A_READY",
              documents: [],
              can_submit_a: true,
              submit_drafts: {
                A: { reference: "Original email ref", remarks: "Original submission text" },
              },
            },
          ],
        },
      },
    } as unknown as InquiryOrder;
    const html = render(<InquiryApprovals order={order} reload={reload} />);
    expect(html).toContain('value="Original email ref"');
    expect(html).toMatch(/<textarea[^>]*>Original submission text<\/textarea>/);
  });
  it("opens recalled batch data in the dispatch form", () => {
    const order = {
      ...base,
      inquiry: {
        fulfilment: {
          records: [
            {
              id: "b",
              kind: "INQUIRY_BATCH",
              status: "WITHDRAWN",
              label: "Withdrawn",
              action: "dispatch",
              can_edit: true,
              lines: [],
              remaining: {},
              selection_days: null,
              data: {
                items: [],
                history: [],
                claim: { token: "t" },
                draft: {
                  delivery_number: "Original delivery",
                  tracking_number: "Original tracking",
                  remarks: "Original dispatch text",
                  items: [],
                  room: "LF",
                  route: "CUSTOMS",
                },
              },
            },
          ],
        },
      },
    } as unknown as InquiryOrder;
    const html = render(<InquiryFulfilment order={order} reload={reload} />);
    expect(html).toContain('value="Original delivery"');
    expect(html).toContain('value="Original tracking"');
    expect(html).toMatch(/<textarea[^>]*>Original dispatch text<\/textarea>/);
  });
});

describe("combined stone-room forms", () => {
  const batch = (action: string, draft: Record<string, unknown>) =>
    ({
      ...base,
      inquiry: {
        fulfilment: {
          records: [
            {
              id: "b",
              kind: "INQUIRY_BATCH",
              status: action === "receive" ? "IN_TRANSIT" : "SELECTING",
              label: "Batch",
              action,
              can_edit: true,
              lines: [],
              remaining: {},
              selection_days: null,
              data: {
                room: "PY",
                route: "CUSTOMS",
                items: [
                  {
                    line_id: "l",
                    stone_type: "Diamond",
                    description: "A",
                    sent: "2",
                    received: "2",
                    unit: "粒",
                  },
                ],
                history: [],
                claim: { token: "t" },
                draft,
              },
            },
          ],
        },
      },
    }) as unknown as InquiryOrder;
  it("restores the buyer shipment draft inside the compact card", () => {
    const order = batch("confirm-transport", {
      items: [{ line_id: "l", sent: "3.25" }],
      stone_number: "G-123",
      memo_number: "M-456",
      remarks: "Ready to ship",
    });
    const html = render(<InquiryFulfilment order={order} reload={reload} />);
    const card = html.match(
      /<section class="stone-entry-card buyer-shipment-card">([\s\S]*?)<\/section>/,
    )?.[1];
    for (const value of ["3.2500", "M-456", "Ready to ship"]) expect(card).toContain(value);
    expect(card).not.toContain("stone_number");
    expect(html).toContain('type="submit"');
  });
  it("merges the previous supplier reference and warns on a short delivery", () => {
    const order = batch("confirm-batch", { reference: "Memo 019", remarks: "Supplier contacted" });
    order.inquiry.fulfilment!.records[0].data.items = [
      { line_id: "l", stone_type: "Diamond", unit: "CT", sent: "22", received: "21", retained: "21" },
    ];
    const html = render(<InquiryFulfilment order={order} reload={reload} />);
    expect(html).toMatch(/<textarea[^>]*>Supplier contacted\nMemo 019<\/textarea>/);
    expect(html).not.toContain('id="fulfil-confirm-batch-b_reference"');
    expect(html).toMatch(/發貨與實收數量不符|发货与实收数量不符/);
  });
  it("shows receiving quantities, stone number and warehouse in one form", () => {
    const html = render(
      <InquiryFulfilment
        order={batch("receive", {
          items: [{ line_id: "l", received: "2", weight: "1" }],
          received_date: "2026-11-05",
          stone_number: "D-SAVED",
          warehouse_number: "WH-SAVED",
          warehouse_date: "2026-11-05",
        })}
        reload={reload}
      />,
    );
    expect((html.match(/<form /g) || []).length).toBe(1);
    expect(html).toContain('value="D-SAVED"');
    expect(html).toContain('value="WH-SAVED"');
    expect(html).toContain("warehouse_date");
    expect(html).toContain("received_date");
  });
  it.each(["zh-CN", "en-SG"])(
    "localizes the acceptance step and saved handover history in %s",
    (language) => {
      vi.stubGlobal("localStorage", { getItem: () => language });
      try {
        const order = batch("receive", {});
        const record = order.inquiry.fulfilment!.records[0];
        record.data.transport_confirmed_by = "買手";
        record.data.history = [
          {
            action: "confirm-transport",
            name: "采购甲",
            at: "2026-11-20",
            values: { stone_number: "G0023", memo_number: "001" },
          },
          { action: "draft", name: "验收员", at: "2026-11-20", values: { remarks: "暫存本節點草稿" } },
          {
            action: "dispatch",
            name: "采购丙",
            at: "2026-11-19",
            values: { delivery_number: "001", remarks: "原始備註" },
          },
        ];
        const html = render(
          <LanguageProvider>
            <InquiryFulfilment order={order} reload={reload} />
            <FulfilHistory record={record} />
          </LanguageProvider>,
        );
        for (const value of language === "en-SG"
          ? [
              "Buyer confirms customs clearance and transport",
              "Confirm customs clearance and transport completion",
              "Memo number",
              "Draft saved for this step",
              "Register delivery and notify stone room",
            ]
          : [
              "买手确认报关／运送",
              "确认报关／运送完成",
              "Memo 号",
              "暂存本节点草稿",
              "登记送货并通知石房",
            ])
          expect(html).toContain(value);
        for (const value of ["原始備註", "G0023", "采购甲"]) expect(html).toContain(value);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
  it("restores partial-return quantity alongside selection and dispatch fields", () => {
    const html = render(
      <InquiryFulfilment
        order={batch("select", {
          items: [{ line_id: "l", retained: "0" }],
          return_items: [{ line_id: "l", quantity: "1" }],
          return_number: "RET-SAVED",
          tracking_number: "TRACK-SAVED",
          date: "2026-11-05",
        })}
        reload={reload}
      />,
    );
    expect((html.match(/<form /g) || []).length).toBe(1);
    // The simplified UI removed mandatory internal return serials; keep the actual courier and quantity.
    expect(html).not.toContain('name="return_number"');
    expect(html).toContain('value="TRACK-SAVED"');
    expect(html).toContain("return_quantity");
    expect(html).not.toContain('name="reference"');
  });
  it("asks for supplier notification instead of dispatch details when all are retained", () => {
    const html = render(
      <InquiryFulfilment
        order={batch("select", {
          items: [{ line_id: "l", retained: "2" }],
          reference: "KEEP-SAVED",
          date: "2026-11-05",
        })}
        reload={reload}
      />,
    );
    expect(html).toContain('value="2026/11/05"');
    expect(html).not.toContain('name="reference"');
    expect(html).not.toContain('name="return_number"');
  });
});

it("gates delivery fields on buyer communication while keeping the buyer notification available", () => {
  for (const confirmed of [false, true]) {
    const record = {
      id: "p",
      kind: "INQUIRY_PURCHASE",
      status: "READY",
      label: "Ready",
      action: "purchase",
      can_edit: true,
      remaining: {},
      lines: [],
      selection_days: null,
      data: {
        is_requester: true,
        buyer_dispatch_required: false,
        draft: { purchase_confirmed: confirmed },
        history: [],
      },
    };
    const order = { ...base, inquiry: { fulfilment: { records: [record] } } } as unknown as InquiryOrder;
    const html = render(<InquiryFulfilment order={order} reload={reload} />);
    expect(html.includes("确认购买已开始，登记供应商来货")).toBe(!confirmed);
    expect(html.includes("已确认线下购买开始")).toBe(confirmed);
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*aria-describedby="buyer-reminder-p"/);
    expect(html).toContain("再次通知买手");
    expect(/<div hidden=""><form\b/.test(html)).toBe(!confirmed);
    const delivery = html.match(/<input[^>]*id="fulfil-dispatch-p_delivery_number"[^>]*>/)?.[0];
    expect(delivery).toBeDefined();
    expect(delivery!.includes("disabled")).toBe(!confirmed);
    expect(html).toContain("purchase_date");
  }
});
