import { it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { App } from "antd";
import ExternalApplication from "./ExternalApplication";
import DiamondOfflineEntry from "./DiamondOfflineEntry";
import type { InquiryOrder } from "./Inquiry";
vi.mock("../../hooks/useUnsavedChanges", () => ({ useUnsavedChanges: () => () => {} }));
function render(direct: boolean, signatures: unknown[]) {
  const order = {
    id: "case",
    version: 12,
    status: "QUOTATION_READY",
    lines: [],
    inquiry: {
      coverage: [],
      external: {
        direct_diamond: direct,
        signatures,
        application: { id: "app", status: "SUBMITTED", data: { number: "PO001" } },
        can_recall_submission: true,
      },
    },
  } as unknown as InquiryOrder;
  return renderToStaticMarkup(
    <MemoryRouter>
      <App>
        <ExternalApplication order={order} reload={async () => {}} />
      </App>
    </MemoryRouter>,
  );
}
it("hides empty signoff controls and explains reused diamond stock checks", () => {
  const html = render(true, []);
  expect(html).not.toContain("全部展开");
  expect(html).not.toContain("全部收合");
  expect(html).not.toContain("external-signoff-groups");
  expect(html).not.toContain("本轮确认最终外购缺口");
  expect(html).toContain("无需再次签回");
  expect(html).toContain("撤回外购提交");
});
it("renders signoff records as a static table without expansion controls", () => {
  const html = render(false, [
    {
      id: "s1",
      status: "CONFIRMED",
      data: { room: "LF", item: { id: "d1", stone_type: "DD", gap: "1", unit: "CT", data: {} } },
    },
  ]);
  expect(html).toContain("签回状态</th>");
  expect(html).not.toContain("全部展开");
  expect(html).not.toContain("全部收合");
});
it("labels offline approval as a conditional route that requires prior approval", () => {
  const html = renderToStaticMarkup(<DiamondOfflineEntry onOpen={() => {}} />);
  expect(html).toContain("前往登记老板线下批准");
  expect(html).toContain("请先与老板确认");
  expect(html).toContain("尚未取得批准，请继续询价");
});
it("shows actual signers, Hong Kong times and pending handlers in the initial summary", () => {
  const item = { id: "d1", stone_type: "Sapphire", gap: "30", unit: "CT", data: {} };
  const html = render(false, [
    {
      id: "s1",
      status: "CONFIRMED",
      signer: "Signer A",
      data: { room: "LF", item, signed_at: "2026-11-18T07:30:00Z" },
    },
    { id: "s2", status: "PENDING", handlers: ["Handler B"], data: { room: "PY", item } },
  ]);
  for (const value of ["Signer A", "2026/11/18 15:30:00 HKT", "Handler B", "Sapphire"])
    expect(html).toContain(value);
});

it("shows one demand summary above its direct and rework candidates before requesting purchase", () => {
  const order = {
    id: "case",
    version: 39,
    status: "EXTERNAL_READY",
    lines: [{ id: "l1", stone_type: "藍寶", quantity: "30", unit: "CT", data: { grade: "3061F" } }],
    inquiry: {
      coverage: [{ line_id: "l1", confirmed_quantity: "18", gap: "12" }],
      external: { can_start: true, signatures: [] },
      internal: {
        cases: [
          {
            id: "c1",
            status: "RECEIVED",
            assignee: "buyer_one",
            data: {},
            checks: [
              {
                id: "r1",
                line_id: "l1",
                status: "CONFIRMED",
                data: {
                  result: "MIXED",
                  offers: [
                    { kind: "AVAILABLE", quantity: "10", unit: "CT", source_reference: "direct-lot" },
                    {
                      kind: "REWORK",
                      quantity: "8",
                      unit: "CT",
                      input_quantity: "11",
                      input_unit: "CT",
                      source_reference: "rework-lot",
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    },
  } as unknown as InquiryOrder;
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <App>
        <ExternalApplication order={order} reload={async () => {}} />
      </App>
    </MemoryRouter>,
  );
  expect(html.match(/3061F/g)).toHaveLength(1);
  expect(html.indexOf("3061F")).toBeLessThan(html.indexOf("direct-lot"));
  for (const value of [
    "buyer_one",
    "direct-lot",
    "rework-lot",
    "可直接用",
    "可改造",
    "11.00",
    "发起外购申请",
  ])
    expect(html).toContain(value);
  expect(html).not.toContain("必要签回石房");
  expect(html.match(/role="alert"/g)).toHaveLength(1);
});
