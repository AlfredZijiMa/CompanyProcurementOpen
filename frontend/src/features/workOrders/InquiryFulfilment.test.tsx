import { describe, it, expect } from "vitest";
import { batchProgressGroup, buyerReceiptConfirmation, duplicatePaper } from "./InquiryFulfilment";
import { translateUiText } from "../../i18n/LocalizedText";
it("shows actual retained and returned quantities grouped by receipt unit", () => {
  const stone = (received: string, retained: string, unit = "CT") => ({
    line_id: "l",
    stone_type: "藍寶",
    description: "",
    unit,
    sent: "10",
    received,
    retained,
  });
  expect(buyerReceiptConfirmation([stone("1", "0")], translateUiText)).toBe(
    translateUiText("已核對本批留用 0 CT，並確認供應商已收回 1 CT"),
  );
  expect(buyerReceiptConfirmation([stone("1.25", "1.25")], translateUiText)).toBe(
    translateUiText("已與供應商核對本批全數留用 1.25 CT"),
  );
  expect(
    buyerReceiptConfirmation(
      [stone("0.3", "0.1"), stone("0.2", "0.2"), stone("3", "2", "PCS")],
      translateUiText,
    ),
  ).toBe(translateUiText("已核對本批留用 0.3 CT / 2 PCS，並確認供應商已收回 0.2 CT / 1 PCS"));
});
it("counts each delivery batch in its current acceptance stage", () => {
  expect(
    ["SETTLED", "SETTLED", "IN_TRANSIT", "BUYER_BATCH_REVIEW", "WITHDRAWN"].map(batchProgressGroup),
  ).toEqual(["已完成", "已完成", "待石房驗收", "待買手核對", "其他進度"]);
});
import { renderToStaticMarkup } from "react-dom/server";
import {
  FulfilPaper,
  ReturnHistory,
  fulfilmentQueue,
  fulfilStep,
  canHandleFulfilment,
  nonRetainedQuantity,
  receiptAllocation,
  receiptValues,
  receiptShortfall,
} from "./InquiryFulfilment";
import type { FulfilRecord, FulfilState } from "./InquiryFulfilment";
import type { InquiryOrder } from "./Inquiry";
import { taskSection } from "./documentNavigation";
import { statusTone } from "./Status";

const batch = {
  id: "b",
  kind: "INQUIRY_BATCH",
  status: "SETTLED",
  label: "本批交收核對完成",
  can_start: false,
  can_edit: false,
  selection_days: 31,
  data: {
    supplier: "Supplier",
    room: "LF",
    delivery_number: "DEL-01",
    stone_number: "G-01",
    warehouse_number: "WH-01",
    return_number: "LF-RET-01",
    received_date: "2026-09-26",
    items: [
      {
        line_id: "l",
        stone_type: "藍寶石",
        description: "<script>bad</script>",
        unit: "粒",
        sent: "10",
        received: "9",
        weight: "3",
        retained: "7",
        rejected: "1",
        unused: "1",
      },
    ],
    history: [
      {
        action: "return-confirm",
        name: "申请员",
        at: "2026-10-27T02:00:00Z",
        values: { supplier_return_reference: "供應商已收妥退石" },
      },
      {
        action: "settle",
        name: "石房同事",
        at: "2026-10-27T03:00:00Z",
        values: { settled_remarks: "實收9－退石2＝留用7" },
      },
    ],
  },
} as unknown as FulfilRecord;
it("flags matching paper numbers on other registered batches only", () => {
  for (const name of ["delivery_number", "stone_number", "warehouse_number"]) {
    const number = String(batch.data[name]);
    expect(duplicatePaper([batch], "new", name, " " + number.toLowerCase())).toBe(true);
    expect(duplicatePaper([batch], batch.id, name, number)).toBe(false);
    expect(duplicatePaper([{ ...batch, status: "WITHDRAWN" }], "new", name, number)).toBe(false);
    expect(duplicatePaper([batch], "new", name, "")).toBe(false);
  }
});
it("orders a multi-role account by its actionable batch stages, ahead of supplemental deliveries", () => {
  const record = (id: string, action: string, n: number, can_edit = true) => ({
    ...batch,
    id,
    action,
    can_edit,
    data: { delivery_number: "1", batch_number: n },
  });
  const rows = [
    record("review", "confirm-batch", 1),
    record("ship", "confirm-transport", 2),
    record("room", "receive", 3),
    record("waiting", "confirm-transport", 4, false),
    { ...record("extra", "dispatch", 0), kind: "INQUIRY_PURCHASE" },
  ];
  expect(fulfilmentQueue(rows).map((x) => [x.record.id, x.stage, x.batch])).toEqual([
    ["ship", 1, 2],
    ["room", 2, 3],
    ["review", 3, 1],
    ["extra", 4, 0],
    ["waiting", 5, 4],
  ]);
  expect(fulfilmentQueue([rows[4]])[0].stage).toBe(0);
});
it.each(["0", "2", "22"])("accepts a 22 CT delivery with %s CT returned exactly once", (quantity) => {
  const item = { line_id: "l", stone_type: "藍寶", description: "", unit: "CT", sent: "22" };
  const values = receiptValues(
    { warehouse_date: "2026-11-24", received_date: "2026-11-23", receipt_returns: { l: { quantity } } },
    [item],
  );
  expect(values).toEqual({
    received_date: "2026-11-23",
    items: [{ line_id: "l", received: "22", weight: "22" }],
    receipt_returns: { l: { quantity } },
  });
  expect(Number(nonRetainedQuantity(item.sent, quantity))).toBe(22 - Number(quantity));
});
it("balances either input and restores retention from the saved return quantity", () => {
  const split = receiptAllocation("22", "18.1234", "retained");
  expect(split).toEqual({ retained: "18.1234", returned: "3.8766" });
  expect(receiptAllocation("22", split.returned, "returned")).toEqual(split);
  expect(receiptAllocation("22", "5", "returned")).toEqual({ retained: "17", returned: "5" });
  expect(receiptAllocation("2", "5", "returned")).toEqual({ retained: "0", returned: "2" });
  expect(receiptAllocation("22", null, "returned")).toEqual({ retained: "22", returned: "0" });
});
it("counts production retention from each batch once and excludes returned stones", () => {
  const retained = nonRetainedQuantity("20", "3");
  expect(retained).toBe("17");
  expect(receiptShortfall("30", 4, retained)).toBe(9);
  expect(receiptShortfall("30", 16, retained)).toBe(0);
  expect(receiptShortfall("30", 4, nonRetainedQuantity("20", "21"))).toBeNull();
});
describe("Step 6 operation routing and immutable paper", () => {
  it("prints every partial return with item quantities and personal confirmation", () => {
    const record = {
      ...batch,
      data: {
        ...batch.data,
        return_rounds: [1, 2].map((n) => ({
          round: n,
          return_number: `RET-${n}`,
          return_tracking: `TRACK-${n}`,
          return_date: "2026-10-28",
          sent_name: "申请员",
          supplier_return_date: "2026-10-28",
          supplier_return_reference: `Receipt-${n}`,
          confirmed_name: "验收员",
          items: [{ line_id: "l", quantity: "0.5" }],
        })),
      },
    };
    const html = renderToStaticMarkup(<ReturnHistory record={record} />);
    for (const value of [
      "RET-1",
      "RET-2",
      "TRACK-1",
      "TRACK-2",
      "Receipt-1",
      "Receipt-2",
      "藍寶石：0.50 粒",
      "申请员",
      "验收员",
    ])
      expect(html).toContain(value);
    expect(html).not.toMatch(/<button|<input|<form/);
  });
  it("routes all batch tasks to fulfilment", () => {
    for (const a of [
      "fulfil_purchase",
      "fulfil_receive",
      "fulfil_warehouse",
      "fulfil_return_confirm",
      "fulfil-settle",
    ])
      expect(taskSection(a)).toBe("fulfilment");
  });
  it("only offers work for a permitted current-stage actor", () => {
    const s = { records: [batch], complete: true, purchaser: "申请员" } as FulfilState;
    expect(canHandleFulfilment(s)).toBe(false);
    expect(canHandleFulfilment({ ...s, records: [{ ...batch, can_start: true }] })).toBe(true);
    expect(canHandleFulfilment({ ...s, can_initialize: true })).toBe(true);
    expect(canHandleFulfilment({ ...s, records: [{ ...batch, can_recall_stage: true }] })).toBe(true);
  });
  it("groups receiving and warehouse while retaining actual supplier receipt", () => {
    expect(fulfilStep("DIFFERENCE")).toBe(0);
    expect(fulfilStep("WAREHOUSE")).toBe(0);
    expect(fulfilStep("SELECTING")).toBe(1);
    expect(fulfilStep("RETURN_SENT")).toBe(2);
    expect(fulfilStep("SETTLE")).toBe(2);
    expect(fulfilStep("SETTLED")).toBe(3);
    expect(statusTone("STEP6_COMPLETE")).toBe("ready");
    expect(statusTone("GOODS_PROCESSING")).toBe("purchase");
  });
  it("prints quantities, references, named decisions and HK timestamps without controls", () => {
    const order = {
      inquiry: { fulfilment: { records: [batch], complete: true, purchaser: "申请员" } },
    } as InquiryOrder;
    const html = renderToStaticMarkup(<FulfilPaper order={order} />);
    for (const s of [
      "申请员",
      "石房同事",
      "HKT",
      "G-01",
      "WH-01",
      "LF-RET-01",
      "供應商已收妥退石",
      "實收9－退石2＝留用7",
      "待后续开票",
    ])
      expect(html).toContain(s);
    expect(html).not.toMatch(/<button|<form|<input|<textarea|<script/);
    expect(html).toContain("&lt;script&gt;");
  });
});

it("calculates non-retained quantity without asking users to classify it", () => {
  expect(nonRetainedQuantity("2", "0")).toBe("2");
  expect(nonRetainedQuantity("2", "2")).toBe("0");
  expect(nonRetainedQuantity("0.3", "0.1")).toBe("0.2");
  for (const value of ["", null, "3", "-1"]) expect(nonRetainedQuantity("2", value)).toBe("—");
});
