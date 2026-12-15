import { describe, it, expect } from "vitest";
import { workAreaProgress, stepReference } from "./workAreaProgress";
import type { InquiryOrder } from "./Inquiry";

const order = (inquiry: Record<string, unknown> = {}, status = "GOODS_PROCESSING") =>
  ({
    status,
    data: {},
    inquiry: {
      reply_rooms: [],
      supplement_rooms: [],
      offers: [],
      workflow_progress: {
        nodes: [
          "儲存工單",
          "正式提交",
          "石房查詢",
          "配石確認",
          "具名核查／內調交收",
          "外購申請派發",
          "必要石房簽回",
          "發起人提交外購",
          "待詢價",
          "銷售賣價確認／詢價比較",
          "經辦回交價格",
          "發起人核對／打印送審",
          "老闆預審",
          "審批主管審批",
          "同版工單兩級批准",
          "正式購買／送貨",
          "石房驗收／上石",
        ],
        current: 15,
      },
      ...inquiry,
    },
  }) as unknown as InquiryOrder;
describe("work area references and action states", () => {
  it("tracks supplemental drafts independently from the completed quotation step", () => {
    const progress = (lines: unknown[], key = "supplement") =>
      workAreaProgress(
        order({
          fulfilment: {
            records: [
              { kind: "INQUIRY_PURCHASE", data: { supplier_supplements: { buyer: true, lines } } },
            ],
          },
        }),
        key,
      );
    expect(
      progress([{ draft: null }, { draft: { candidates: [{ supplier_name: "Supplier" }] } }]).state,
    ).toBe("action");
    expect(
      progress([{ draft: { candidates: [{ supplier_name: "Supplier" }] } }], "quotation").state,
    ).toBe("complete");
    expect(progress([{ draft: null }, { draft: null }]).state).toBe("complete");
  });
  it("shows transferred shortage cases as completed, but not untransferred checks", () => {
    expect(
      workAreaProgress(
        order({
          internal: {
            cases: [
              { status: "WAITING_TRANSPORT", handoff_complete: true },
              { status: "PURCHASE_PENDING", handoff_complete: true },
            ],
          },
        }),
        "internal",
      ).state,
    ).toBe("complete");
    expect(
      workAreaProgress(
        order({ internal: { cases: [{ status: "PURCHASE_PENDING", handoff_complete: false }] } }),
        "internal",
      ).state,
    ).toBe("waiting");
  });
  it("uses actual flow positions and keeps recall-only approval completed", () => {
    const o = order({ approval: { packets: [{ documents: [{ can_recall: true }] }] } });
    expect(workAreaProgress(o, "approval")).toMatchObject({ reference: "5", state: "complete" });
    expect(workAreaProgress(o, "diamond")).toMatchObject({
      reference: "6",
      state: "waiting",
      current: 6,
    });
  });
  it("sorts workspaces latest first with matching progress drawer phase numbers", () => {
    const keys = ["adoption", "external", "approval", "internal", "fulfilment", "quotation"];
    const areas = keys
      .map((key) => ({ key, ...workAreaProgress(order(), key) }))
      .sort((a, b) => b.lastNode - a.lastNode);
    expect(areas.map((a) => [a.key, a.reference])).toEqual([
      ["fulfilment", "6"],
      ["approval", "5"],
      ["quotation", "4"],
      ["external", "3"],
      ["internal", "2"],
      ["adoption", "2"],
    ]);
  });
  it("does not treat print permission as an action", () => {
    expect(workAreaProgress(order({ diamond_case: { can_print: true } }), "diamond").state).toBe(
      "waiting",
    );
    expect(workAreaProgress(order({ diamond_case: { can_receive: true } }), "diamond").state).toBe(
      "action",
    );
  });
  it("keeps an unfinished parallel internal case waiting even after the global flow moved on", () => {
    expect(
      workAreaProgress(order({ internal: { cases: [{ status: "IN_TRANSIT" }] } }), "internal").state,
    ).toBe("waiting");
    expect(
      workAreaProgress(
        order({ internal: { cases: [{ status: "IN_TRANSIT", can_receive: true }] } }),
        "internal",
      ).state,
    ).toBe("action");
  });
  it("does not offer a room held by someone else as actionable", () => {
    expect(
      workAreaProgress(
        order({ reply_rooms: ["PY"], claims: { PY: { locked: true, is_mine: false } } }),
        "room",
      ).state,
    ).not.toBe("action");
  });
  it("marks closed orders complete even if stale permission flags remain", () => {
    expect(
      workAreaProgress(order({ diamond_case: { can_receive: true } }, "CLOSED_PURCHASE"), "diamond")
        .state,
    ).toBe("complete");
  });
  it("does not invent step numbers when the flow has not created that branch", () => {
    const o = order({ workflow_progress: { nodes: ["儲存工單"], current: 0 } });
    expect(workAreaProgress(o, "external").reference).toBe("");
    expect(stepReference([3, 5])).toBe("3、5");
  });
});

it("marks submitted quotations complete even when recall remains available", () => {
  expect(
    workAreaProgress(
      order(
        {
          quotation: { packets: [{ status: "PRICED", can_recall_return: true }] },
          workflow_progress: { nodes: ["經辦回交價格"], current: 0 },
        },
        "PRE_APPROVAL_READY",
      ),
      "quotation",
    ).state,
  ).toBe("complete");
});
