import { DetailsCollapse, DetailsSummary } from "../../components/DetailsDisclosure";
import { type SupplementState } from "./SupplierSupplements";
import OperationDateInput, { OperationDateHint } from "../../components/OperationDateInput";
import BuyerPurchaseNotice from "./BuyerPurchaseNotice";
import RecallActions from "./RecallActions";
import { supplierDisplay } from "./supplierDisplay";
import { stoneSummary } from "./stoneSummary";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "./quantity";
import { formatDate } from "../../utils/dateFormat";
import Input from "../../components/DateInput";
import SubmissionError from "../../components/SubmissionError";
import StoneQuantity from "./StoneQuantity";
import DispatchStoneList from "./DispatchStoneList";
import { Checkbox } from "antd";
import { stoneQuantityPrecision } from "./quantity";
import { SubmissionReview, useSubmissionReview } from "./SubmissionReview";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";

import { useRef as useSubmissionRef } from "react";
import { needsActionReview, fulfilHandoff } from "./taskWorkspace";
import { useSearchParams } from "react-router-dom";

import { Button, actionConfirmation, workflowIntent } from "../../components/ActionButton";
import { useState } from "react";
import { Alert, App, Card, Form, InputNumber, Select, Space, Steps, Table } from "antd";
import { BellOutlined, CheckCircleFilled, DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { api, errorMessage } from "../../api/client";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { newKey } from "./domain";
import type { Dict, Row } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import { claimTime } from "./InquiryRoomTask";

export interface FulfilRecord extends Row {
  handlers?: string[];
  label: string;
  action?: string;
  can_start: boolean;
  can_edit: boolean;
  can_remind: boolean;
  can_recall: boolean;
  can_delete_withdrawn?: boolean;
  can_recall_stage?: boolean;
  remaining: Record<string, string>;
  lines: {
    id: string;
    stone_type: string;
    unit: string;
    supplier: string;
    supplier_key?: string;
    supplier_round?: number;
  }[];
  selection_days: number | null;
}
import SupplementHistory, {
  type SupplementHistoryItem,
  type SupplementOperation,
} from "./SupplementHistory";
export interface FulfilState {
  records: FulfilRecord[];
  complete: boolean;
  purchaser: string;
  can_initialize?: boolean;
  supplement_history?: SupplementHistoryItem[];
  confirmed_supplier_count?: number;
  supplement_operations?: SupplementOperation[];
}
export function nonRetainedQuantity(received: unknown, retained: unknown): string {
  if (received == null || retained == null || String(retained).trim() === "") return "—";
  const total = Number(received),
    keep = Number(retained);
  if (!Number.isFinite(total) || !Number.isFinite(keep) || keep < 0 || keep > total) return "—";
  return String(Number((total - keep).toFixed(4)));
}

export function receiptAllocation(received: unknown, entered: unknown, field: "retained" | "returned") {
  const total = Math.max(0, Number(received) || 0);
  const amount = String(Math.min(total, Math.max(0, Number(entered) || 0)));
  const remainder = nonRetainedQuantity(total, amount);
  return field === "retained"
    ? { retained: amount, returned: remainder }
    : { retained: remainder, returned: amount };
}

// Only a changed retention field resets this round's quantity. Editing shipping
// details or another stone must preserve an explicitly entered partial return.
export function selectionReturnUpdates(changed: Dict, items: { received?: string }[]) {
  const rows = (changed.items || []) as { retained?: string | null }[];
  return Object.entries(rows).flatMap(([key, row]) => {
    const index = Number(key);
    if (!row || !Object.prototype.hasOwnProperty.call(row, "retained") || !items[index]) return [];
    const quantity = nonRetainedQuantity(items[index].received, row.retained);
    return [
      { name: ["items", index, "return_quantity"], value: quantity === "—" ? undefined : quantity },
    ];
  });
}

type BatchItem = {
  category?: string;
  reference_quantity?: string;
  reference_unit?: string;
  line_id: string;
  stone_type: string;
  description: string;
  unit: string;
  pricing_unit?: string;
  retained_pricing_quantity?: string;
  sent: string;
  received?: string;
  weight?: string;
  retained?: string;
  rejected?: string;
  unused?: string;
};
type History = { action: string; name: string; at: string; values: Dict; steps?: History[] };
type ReturnRound = {
  round: number;
  return_number: string;
  return_tracking: string;
  return_date: string;
  sent_name: string;
  supplier_return_date?: string;
  supplier_return_reference?: string;
  confirmed_name?: string;
  items: { line_id: string; quantity: string }[];
};
export function ReturnHistory({ record: r }: { record: FulfilRecord }) {
  const rounds = (r.data.return_rounds || []) as ReturnRound[];
  return rounds.length ? (
    <div>
      <h4>
        <LocalizedText text={"分次退石记录（同一上石号／石房入仓号）"} />
      </h4>
      {rounds.map((x) => (
        <div key={x.round}>
          <strong>
            <LocalizedText text={"第 "} />
            {x.round}
            <LocalizedText text={" 轮 · "} />
            {x.return_number}
          </strong>
          <p>
            <LocalizedText text={"退货日期："} />
            {formatDate(x.return_date)}
            <LocalizedText text={" · 物流："} />
            {x.return_tracking}
            <LocalizedText text={" · 经办："} />
            {x.sent_name}
          </p>
          <p>
            {x.items
              .map((i) => {
                const line = itemsOf(r).find((l) => l.line_id === i.line_id);
                return `${line?.stone_type || "石料"}：${formatStoneQuantity(i.quantity)} ${line?.unit || ""}`;
              })
              .join("；")}
          </p>
          <p>
            {x.supplier_return_date
              ? translateUiText("供應商收退：{value0} · {value1} · 確認人：{value2}", {
                  value0: formatDate(x.supplier_return_date),
                  value1: x.supplier_return_reference,
                  value2: x.confirmed_name,
                })
              : translateUiText("待供應商確認收退")}
          </p>
        </div>
      ))}
    </div>
  ) : null;
}
export const fulfilActions: Record<string, string> = {
  "confirm-batch": "核對石房回執並確認供應商跟進結果",
  "confirm-transport": "確認報關／運送完成",
  "recall-stage": "撤回本次提交",
  purchase: "確認已正式購買",
  dispatch: "登記送貨並通知石房",
  receive: "確認本批實收",
  reconcile: "確認差異，以實收量入倉",
  identify: "保存上石號",
  warehouse: "確認入倉單",
  select: "提交本批選石結果",
  return: "確認本輪退石已寄出",
  "return-confirm": "確認供應商已收到本輪退石",
  "no-return": "確認已通知供應商全數留用",
  settle: "確認本批實際留用量",
  draft: "暫存草稿",
  release: "保存並釋放",
  recall: "撤回送貨登記",
  claim: "確認開始處理",
};
export function fulfilStep(status: string) {
  return (
    (
      {
        READY: 0,
        PURCHASED: 0,
        IN_TRANSIT: 0,
        DIFFERENCE: 0,
        IDENTIFY: 0,
        WAREHOUSE: 0,
        SELECTING: 1,
        RETURN_PENDING: 1,
        RETURN_SENT: 2,
        NO_RETURN: 1,
        SETTLE: 2,
        SETTLED: 3,
      } as Record<string, number>
    )[status] || 0
  );
}
export function canHandleFulfilment(s?: FulfilState) {
  return (
    !!s?.can_initialize ||
    !!s?.records.some(
      (r) =>
        (r.data.supplier_supplements as SupplementState | undefined)?.entries.some(
          (e) => e.can_review,
        ) ||
        r.can_start ||
        r.can_edit ||
        r.data.can_close_deliveries ||
        r.can_recall_stage ||
        r.can_recall,
    )
  );
}
const show = (x: unknown) => (x === undefined || x === null || x === "" ? "—" : formatDate(x));
const itemsOf = (r: FulfilRecord) => (r.data.items || []) as BatchItem[];

const warehouseNumberHint = "纸本名称：收退货单号（收退货记录单号）或入库分单号，例如 1000001。";
const paperLabels: Record<string, string> = {
  delivery_number: "送貨單號",
  stone_number: "上石號",
  warehouse_number: "石房入仓号",
};
export function duplicatePaper(records: FulfilRecord[], id: string, name: string, value: unknown) {
  const number = String(value ?? "")
    .trim()
    .toUpperCase();
  return (
    !!number &&
    records.some(
      (other) =>
        other.kind === "INQUIRY_BATCH" &&
        other.id !== id &&
        other.status !== "WITHDRAWN" &&
        String(other.data[name] ?? "")
          .trim()
          .toUpperCase() === number,
    )
  );
}

export function buyerReceiptConfirmation(items: BatchItem[], t: ReturnType<typeof useTranslation>) {
  const totals = new Map<string, { kept: number; returned: number }>();
  for (const item of items) {
    const total = totals.get(item.unit) ?? { kept: 0, returned: 0 };
    // Batch quantities support four decimal places. Sum in whole increments.
    const kept = Math.round(Number(item.retained) * 10000);
    const received = Math.round(Number(item.received) * 10000);
    total.kept += kept;
    total.returned += received - kept;
    totals.set(item.unit, total);
  }
  const kept: string[] = [],
    returned: string[] = [];
  for (const [unit, total] of totals) {
    kept.push(`${total.kept / 10000} ${t(unit)}`);
    if (total.returned > 0) returned.push(`${total.returned / 10000} ${t(unit)}`);
  }
  return returned.length
    ? t("已核對本批留用 {kept}，並確認供應商已收回 {returned}", {
        kept: kept.join(" / "),
        returned: returned.join(" / "),
      })
    : t("已與供應商核對本批全數留用 {kept}", { kept: kept.join(" / ") });
}

export function receiptShortfall(required: unknown, otherRetained: number, currentRetained: string) {
  if (required == null || currentRetained === "—") return null;
  return Math.max(0, Number((Number(required) - otherRetained - Number(currentRetained)).toFixed(4)));
}

export function receiptValues(values: Dict, items: BatchItem[]) {
  const entries = (values.items || []) as Dict[];
  const returns = (values.receipt_returns || {}) as Record<string, Dict>;
  return {
    received_date: values.received_date,
    items: items.map((item) => {
      const entry = entries.find((row) => row?.line_id === item.line_id);
      const received = entry?.received ?? item.sent;
      return {
        line_id: item.line_id,
        received,
        weight: entry?.weight ?? (item.unit.toUpperCase() === "CT" ? received : undefined),
      };
    }),
    receipt_returns: Object.fromEntries(
      items.map((item) => {
        const row = returns[item.line_id];
        return [item.line_id, { ...row, quantity: row?.quantity ?? "0" }];
      }),
    ),
  };
}

function BatchSteps({ record: r }: { record: FulfilRecord }) {
  const transport = r.status === "BUYER_TRANSPORT" || !!r.data.transport_confirmed_by;
  const joint =
    Boolean(r.data.batch_number || r.data.joint_receipt) ||
    ["IN_TRANSIT", "BUYER_TRANSPORT"].includes(r.status);
  const titles = [
    ...(transport ? ["買手確認報關／運送"] : []),
    ...(joint
      ? ["石房點收及生產留用", "收退確認及留用核銷"]
      : ["驗收及入倉", "選石及退貨安排", "收退確認及留用核銷"]),
  ];
  const current = joint
    ? r.status === "SETTLED"
      ? 2
      : r.status === "BUYER_BATCH_REVIEW" || r.status === "RETURN_SENT" || r.status === "SETTLE"
        ? 1
        : 0
    : fulfilStep(r.status);
  return (
    <Steps
      className="section-card status-flow-steps"
      size="small"
      current={current + (r.data.transport_confirmed_by ? 1 : 0)}
      items={titles.map((title) => ({ title: <LocalizedText text={title} /> }))}
    />
  );
}
export function BatchDetails({ record: r }: { record: FulfilRecord }) {
  const translateUi = useTranslation();

  return (
    <>
      <p>
        <LocalizedText text={"供应商："} />
        {show(supplierDisplay(r.data.supplier))}
        <LocalizedText text={" · 收货石房："} />
        {r.data.room === "LF"
          ? translateUiText("嵐楓")
          : r.data.room === "PY"
            ? translateUiText("璞雲")
            : "—"}
        <LocalizedText text={" · 送货单："} />
        {show(r.data.delivery_number)}
      </p>
      <p>
        <LocalizedText text={"上石号："} />
        {show(r.data.stone_number)}
        <LocalizedText text={" · 石房入仓号："} />
        {show(r.data.warehouse_number)}
        <LocalizedText text={" · 退石单："} />
        {show(r.data.return_number)}
      </p>
      {!!r.data.received_date && (
        <p>
          <LocalizedText text={"实收日期："} />
          {show(r.data.received_date)}
          {r.selection_days != null && r.selection_days >= 0 && (
            <>
              <LocalizedText text={" · 已收货 "} />
              {r.selection_days}
              <LocalizedText text={" 天"} />
            </>
          )}{" "}
          · <LocalizedText text={"选石参考期约 30–60 天"} />
        </p>
      )}
      {r.data.purchase_date && (
        <p>
          {translateUi("實際購買日期")}：{String(r.data.purchase_date)}
        </p>
      )}
      <OperationDateHint
        label="實際送貨日期"
        value={r.data.dispatched_date}
        references={[{ label: "購買日期", date: r.data.purchase_date }]}
      />
      <OperationDateHint
        label="石房收貨日期"
        value={r.data.received_date}
        references={[{ label: "送貨日期", date: r.data.dispatched_date || r.data.dispatched_at }]}
      />
      <OperationDateHint
        label="入倉日期"
        value={r.data.warehouse_date}
        references={[{ label: "石房收貨日期", date: r.data.received_date }]}
      />
      <OperationDateHint
        label="退貨日期"
        value={r.data.return_date}
        references={[{ label: "石房收貨日期", date: r.data.received_date }]}
      />
      <OperationDateHint
        label="供應商確認日期"
        value={r.data.supplier_return_date || r.data.supplier_keep_date}
        references={[
          { label: "石房收貨日期", date: r.data.received_date },
          ...(r.data.return_date && r.data.supplier_return_date
            ? [{ label: "退貨日期", date: r.data.return_date }]
            : []),
        ]}
      />
      {Boolean(r.data.receipt_confirmed_at) && (
        <p>
          <strong>{translateUi("石房收貨回執")}</strong> · {String(r.data.receipt_confirmed_by)} ·{" "}
          {claimTime(String(r.data.receipt_confirmed_at))}
        </p>
      )}
      <Table
        size="small"
        rowKey="line_id"
        pagination={false}
        scroll={{ x: 740 }}
        dataSource={itemsOf(r)}
        columns={[
          {
            title: translateUi("石料／品质要求"),
            render: (_, i) => (
              <>
                {stoneSummary({ ...i, quantity: i.sent })}
                <br />
                {i.description}
              </>
            ),
          },
          {
            title: translateUi("买手发货量"),
            render: (_, i) => <StoneQuantity value={i.sent} unit={i.unit} />,
          },
          {
            title: translateUi("石房实收量"),
            render: (_, i) => <StoneQuantity value={i.received} unit={i.unit} />,
          },
          { title: translateUi("实收重量（CT）"), dataIndex: "weight", render: show },
          {
            title: translateUi("生产留用量"),
            dataIndex: "retained",
            render: (_, i) => <StoneQuantity value={i.retained} unit={i.unit} />,
          },
          {
            title: translateUi("不留用（退货量）"),
            render: (_, i) => (
              <StoneQuantity value={nonRetainedQuantity(i.received, i.retained)} unit={i.unit} />
            ),
          },
          {
            title: translateUi("送貨參考（不作收貨或計價依據）"),
            render: (_, i) =>
              i.reference_quantity ? `${i.reference_quantity} ${i.reference_unit}` : "—",
          },
        ]}
      />
      <ReturnHistory record={r} />
    </>
  );
}

const referenceLabels: Record<string, string> = {
  memo_number: "Memo 號",
  reference: "購買／確認參考",
  purchase_date: "購買日期",
  delivery_number: "送貨單號",
  route_reason: "直送原因",
  tracking_number: "物流單號",
  received_date: "實收日期",
  stone_number: "上石號",
  warehouse_number: "石房入仓号",
  warehouse_date: "入倉日期",
  difference_reference: "差異確認參考",
  difference_resolution: "差異處理說明",
  selection_reason: "選石／退石原因",
  return_number: "退石單號",
  return_tracking: "退貨物流單號",
  return_date: "退貨日期",
  supplier_return_reference: "供應商收退確認參考",
  supplier_return_date: "供應商收退日期",
  supplier_keep_reference: "全數留用通知參考",
  supplier_keep_date: "通知日期",
  settled_remarks: "留用核對說明",
  remarks: "說明",
};
export function FulfilHistory({ record: r }: { record: FulfilRecord }) {
  const t = useTranslation();
  return (
    <ol>
      {((r.data.history || []) as History[])
        .flatMap((h) => h.steps || [h])
        .map((h, i) => (
          <li key={i}>
            <strong>{t(fulfilActions[h.action] || "處理記錄")}</strong> ·{" "}
            {h.action === "purchase" && t("填報人") + "："}
            {h.name} · {h.action === "purchase" && t("提交時間") + "："}
            {claimTime(h.at)}
            {Object.entries(referenceLabels)
              .filter(([key]) => h.values[key])
              .map(([key, label]) => (
                <p key={key}>
                  {t(label)}：
                  {key === "remarks" && h.action === "draft" && h.values[key] === "暫存本節點草稿"
                    ? t("暫存本節點草稿")
                    : show(h.values[key])}
                </p>
              ))}
          </li>
        ))}
    </ol>
  );
}
export function FulfilPaper({ order }: { order: InquiryOrder }) {
  const s = order.inquiry.fulfilment;
  if (!s?.records.length) return null;
  return (
    <section className="fulfilment-paper">
      <h2 className="purchase-paper-section">
        <LocalizedText text={"六、正式购买、上石、入仓、选石及退货"} />
      </h2>
      <p>
        <LocalizedText text={"采购人／原发起人："} />
        {s.purchaser} ·{" "}
        {s.complete
          ? order.inquiry.billing?.records.length
            ? translateUiText("交收已核對，發票與關單記錄見下方")
            : translateUiText("交收已核對，待後續開票")
          : translateUiText("交收處理中")}
      </p>
      {s.records.map((r) => (
        <section className="paper-internal-case" key={r.id}>
          <h3>
            {r.kind === "INQUIRY_PURCHASE"
              ? translateUiText("購買記錄")
              : translateUiText("送貨批次 {value0}", { value0: show(r.data.delivery_number) })}{" "}
            · {r.label}
          </h3>
          {r.kind === "INQUIRY_BATCH" && <BatchDetails record={r} />}
          <FulfilHistory record={r} />
        </section>
      ))}
    </section>
  );
}

function WorkForm({
  order,
  record: r,
  reload,
}: {
  order: InquiryOrder;
  record: FulfilRecord;
  reload: () => Promise<void>;
}) {
  const translateUi = useTranslation();

  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const { modal, message } = App.useApp();
  useUnsavedChanges(dirty);
  const purchaseForm =
    r.kind === "INQUIRY_PURCHASE" && ["purchase", "dispatch"].includes(r.action || "");
  const action = purchaseForm ? "dispatch" : r.action || "";
  const priorDeliveries =
    action === "dispatch" && r.packet_id
      ? (order.inquiry.fulfilment?.records.filter(
          (batch) =>
            batch.kind === "INQUIRY_BATCH" &&
            batch.status !== "WITHDRAWN" &&
            batch.packet_id === r.packet_id,
        ) ?? [])
      : [];
  const savedDraft = r.data.draft ? { ...(r.data.draft as Dict) } : undefined;
  if (action === "confirm-transport" && savedDraft) delete savedDraft.stone_number;
  const roomIssuesNumber = Boolean(r.data.transport_confirmed_by);
  const papers = order.inquiry.fulfilment?.records ?? [];
  const receivedDate = Form.useWatch("received_date", form);
  const purchaseDate = Form.useWatch("purchase_date", form);
  const rounds = (r.data.return_rounds || []) as ReturnRound[];
  const lastRound = rounds[rounds.length - 1];
  const previousReturn = {
    label: "上一輪收退確認日期",
    date: lastRound?.supplier_return_date || lastRound?.return_date,
  };
  const receiptDate = { label: "石房收貨日期", date: r.data.received_date };
  const dateReferences =
    action === "return-confirm"
      ? [{ label: "退貨日期", date: r.data.return_date }]
      : action === "return"
        ? [receiptDate, previousReturn]
        : action === "purchase"
          ? []
          : [receiptDate];
  const paperValues: Dict = {
    stone_number: Form.useWatch("stone_number", form),
    warehouse_number: Form.useWatch("warehouse_number", form),
    delivery_number: Form.useWatch("delivery_number", form),
  };
  const paperHint = (name: string) =>
    duplicatePaper(papers, r.id, name, paperValues[name]) ? (
      <Tag color="orange">{translateUi("號碼重複，可繼續提交")}</Tag>
    ) : undefined;
  const stoneNumberField = roomIssuesNumber ? (
    <Form.Item
      name="stone_number"
      extra={paperHint("stone_number")}
      initialValue={r.data.stone_number}
      label={translateUi(
        itemsOf(r).every(
          (i) => (i.category ?? order.lines.find((l) => l.id === i.line_id)?.category) === "DIAMOND",
        )
          ? "紙本上石號（D 號）"
          : "紙本上石號（G 號）",
      )}
      rules={[{ required: true, whitespace: true }]}
    >
      <Input maxLength={200} />
    </Form.Item>
  ) : null;
  const returnDraft = savedDraft?.return_items as { line_id: string; quantity: string }[] | undefined;
  const draft: Dict | undefined =
    action === "select" && savedDraft?.items
      ? {
          ...savedDraft,
          items: (
            savedDraft.items as { line_id: string; retained?: string; return_quantity?: string | null }[]
          ).map((item) => {
            const returned = returnDraft?.find((x) => x.line_id === item.line_id);
            const calculated = nonRetainedQuantity(
              itemsOf(r).find((x) => x.line_id === item.line_id)?.received,
              item.retained,
            );
            return {
              ...item,
              return_quantity:
                returned?.quantity ??
                item.return_quantity ??
                (calculated === "—" ? undefined : calculated),
            };
          }),
        }
      : action === "confirm-batch" && savedDraft?.reference
        ? (() => {
            const { reference, ...fields } = savedDraft;
            return { ...fields, remarks: [fields.remarks, reference].filter(Boolean).join("\n") };
          })()
        : savedDraft;
  const claim = r.data.claim as Dict | undefined;
  const review = useSubmissionReview(
    order,
    "fulfil-dispatch",
    { resource_id: r.id },
    reload,
    claim?.token,
  );
  const recorded = r.data.purchase_confirmed === true;
  const [confirmed, setConfirmed] = useState(
    recorded || draft?.purchase_confirmed === true || review.values?.purchase_confirmed === true,
  );
  const [batchOpen, setBatchOpen] = useState(false);
  const [pickedSupplier, setPickedSupplier] = useState<string>();
  const dispatchLines = purchaseForm ? (r.lines ?? []) : [];
  const supplierKey = (line: FulfilRecord["lines"][number]) => line.supplier_key ?? line.supplier;
  const suppliers = [...new Set(dispatchLines.map(supplierKey).filter(Boolean))];
  const draftItems = (review.values?.items ?? draft?.items ?? []) as { line_id?: string }[];
  const draftSuppliers = new Set(
    dispatchLines
      .filter((line) => draftItems.some((item) => item?.line_id === line.id))
      .map(supplierKey),
  );
  const defaultSupplier =
    suppliers.length === 1
      ? suppliers[0]
      : draftSuppliers.size === 1
        ? [...draftSuppliers][0]
        : undefined;
  const batchSupplier = pickedSupplier === undefined ? defaultSupplier : pickedSupplier;
  const batchLines = dispatchLines.filter((line) => supplierKey(line) === batchSupplier);
  const formItems = Form.useWatch("items", form) as { line_id?: string }[] | undefined;
  function supplierBadges(lines: typeof dispatchLines) {
    const name = supplierDisplay(lines[0]?.supplier);
    return [...new Set(lines.map((line) => line.supplier_round))].map((round) => (
      <strong
        key={round ?? "unknown"}
        className={"batch-supplier-label" + (round === 0 ? " initial" : "")}
      >
        {round === 0
          ? translateUi("初始供应商（0 次新增）")
          : round
            ? translateUi("第 {round} 次新增供应商", { round })
            : translateUi("供应商")}{" "}
        · {name}
      </strong>
    ));
  }
  const selectedLines = batchOpen
    ? batchLines.filter((line) => formItems?.some((item) => item?.line_id === line.id))
    : [];
  const supplierLabel = batchLines.length
    ? supplierBadges(selectedLines.length ? selectedLines : batchLines)
    : translateUi("請選擇供應商");
  async function discardBatch() {
    if (Object.keys(draft ?? {}).length || review.values) {
      await send("draft", { draft: {} });
    }
    form.resetFields();
    form.setFieldsValue({
      purchase_date: r.data.purchase_date,
      room: order.data.demand_room,
      items: [],
      delivery_number: undefined,
      dispatched_date: undefined,
      tracking_number: undefined,
      memo_number: undefined,
      route: undefined,
      route_reason: undefined,
      remarks: undefined,
    });
    setConfirmed(recorded);
    setError("");
    setDirty(false);
    setBatchOpen(false);
    setPickedSupplier(undefined);
  }
  const [notifying, setNotifying] = useState(false);
  const directDispatch = purchaseForm && r.data.can_dispatch_direct === true;
  const surplusDispatch = directDispatch && r.data.can_add_surplus_batch === true;
  const canEditForm =
    surplusDispatch ||
    (r.can_edit && (!purchaseForm || directDispatch || r.data.buyer_dispatch_required === false));
  const showReview =
    canEditForm &&
    !directDispatch &&
    review.visible &&
    (!purchaseForm || review.values?.purchase_confirmed === true);
  const purchaseValues = (values: Dict) => ({
    ...values,
    batch_register: true,
    ...(purchaseForm ? { purchase_confirmed: confirmed } : {}),
  });
  const balances = (r.data.delivery_balance || {}) as Record<
    string,
    {
      required: string;
      received: string;
      sent: string;
      retained: string;
      in_transit: string;
      gap: string;
    }
  >;
  const receiptBalances = order.inquiry.fulfilment?.records.find(
    (record) => record.kind === "INQUIRY_PURCHASE" && record.packet_id === r.packet_id,
  )?.data.delivery_balance as typeof balances | undefined;
  const otherRetained = new Map<string, number>();
  if (action === "receive")
    for (const batch of order.inquiry.fulfilment?.records || []) {
      if (
        batch.id === r.id ||
        batch.kind !== "INQUIRY_BATCH" ||
        batch.packet_id !== r.packet_id ||
        batch.status === "WITHDRAWN"
      )
        continue;
      for (const line of itemsOf(batch))
        otherRetained.set(
          line.line_id,
          (otherRetained.get(line.line_id) || 0) + Number(line.retained || 0),
        );
    }
  const mismatch =
    r.data.delivery_mismatch !== undefined
      ? Boolean(r.data.delivery_mismatch)
      : !!r.data.batch_difference ||
        Object.values(balances).some(
          (b) =>
            Number(b.required) !== Number(b.received) ||
            Number(b.sent) !== Number(b.received) ||
            (Boolean(r.data.review_net_quantity) && Number(b.required) !== Number(b.retained)),
        );
  const exceptional = r.data.delivery_outcome
    ? ["SHORTFALL", "EXCEPTION"].includes(String(r.data.delivery_outcome))
    : mismatch;
  const reasonField = (
    <Form.Item
      name="reason"
      label={translateUi(r.data.delivery_outcome === "SURPLUS" ? "超額留用說明" : "差異原因")}
      rules={[{ required: true, whitespace: true, message: translateUi("請填寫差異原因") }]}
    >
      <Input.TextArea maxLength={4000} />
    </Form.Item>
  );
  async function notifyBuyer() {
    setNotifying(true);
    try {
      await api.post(
        "/work-inquiries/" + order.id + "/fulfil-notify-buyer",
        { resource_id: r.id, expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      void message.success(translateUi("已通知買手"));
      window.dispatchEvent(new Event("notifications-updated"));
    } catch (e) {
      const response = (
        e as {
          response?: {
            headers?: Record<string, string>;
            data?: { error?: { code: string; message: string } };
          };
        }
      ).response;
      if (response?.data?.error?.code === "REMINDER_COOLDOWN") {
        const seconds = Number(response.headers?.["retry-after"]);
        void message.info(
          Number.isFinite(seconds)
            ? translateUiText("已發送過通知，請{minutes}分{seconds}秒後再試", {
                minutes: Math.floor(seconds / 60),
                seconds: seconds % 60,
              })
            : response.data.error.message,
        );
      } else void message.error(errorMessage(e));
    } finally {
      setNotifying(false);
    }
  }
  const merged = ["receive", "identify", "warehouse", "select", "return-confirm", "no-return"].includes(
    action,
  );
  const reception = ["receive", "identify", "warehouse"].includes(action);
  const differences =
    action === "confirm-batch" ? itemsOf(r).filter((i) => Number(i.received) !== Number(i.sent)) : [];
  const remarksRequired = action === "reconcile" || differences.length > 0;
  const dateField = ["purchase", "warehouse", "return", "return-confirm", "no-return"].includes(action);
  const amountKeys = action === "select" ? ["retained"] : action === "return" ? ["quantity"] : [];
  const pricingEdited = useSubmissionRef(new Set<number>());
  const submitting = useSubmissionRef(false);
  const submitLabel =
    action === "confirm-transport"
      ? "確認發往石房"
      : action === "receive"
        ? "確認本批實收、留用及退貨"
        : reception
          ? "保存驗收及入倉，進入選石"
          : action === "select"
            ? "提交選石及退貨安排"
            : action === "return-confirm"
              ? "確認收退及核對留用量"
              : action === "no-return"
                ? "確認全數留用並完成本批"
                : fulfilActions[action];
  const finish = (values: Dict) => {
    if (directDispatch) {
      const rows = values.items as { line_id: string; quantity: string }[];
      if (!rows?.length) {
        setError(translateUi("請至少填寫一項送貨石料"));
        return;
      }
      if (!batchSupplier || rows.some((row) => !batchLines.some((line) => line.id === row.line_id))) {
        setError(translateUi("本批石料必須屬於所選供應商"));
        return;
      }
      setError("");
      const payload = { ...purchaseValues(values), confirm_dispatch: true };
      modal.confirm(
        actionConfirmation(
          {
            centered: true,
            title: translateUi("確認發往石房"),
            content: (
              <>
                {supplierBadges(
                  batchLines.filter((line) => rows.some((row) => row.line_id === line.id)),
                )}
                <p>
                  {translateUi("供應商送貨單號")}：{String(values.delivery_number)}
                </p>
                <p>
                  {translateUi("收貨石房")}：{translateUi(values.room === "LF" ? "嵐楓" : "璞雲")}
                </p>
                <ul>
                  {rows.map((row) => {
                    const line = r.lines.find((item) => item.id === row.line_id);
                    return (
                      <li key={row.line_id}>
                        {line?.stone_type} · {row.quantity} {line?.unit}
                      </li>
                    );
                  })}
                </ul>
              </>
            ),
            okText: translateUi("確認發往石房"),
            cancelText: translateUi("返回檢查"),
            onOk: () => send("dispatch", payload),
          },
          "submit",
        ),
      );
      return;
    }
    if (action === "dispatch") {
      void review.save(purchaseValues(values)).then((ok) => {
        if (ok) setDirty(false);
      });
      return;
    }
    const payload: Dict = { ...values, ...(merged ? { combined: true } : {}) };
    if (action === "receive") {
      const stones = itemsOf(r);
      const receipt = receiptValues(values, stones);
      modal.confirm(
        actionConfirmation(
          {
            centered: true,
            title: translateUi(submitLabel),
            content: (
              <>
                <p>
                  {translateUi("供應商送貨單號")}：{String(r.data.delivery_number)}
                </p>
                <ul>
                  {receipt.items.map(({ line_id, received }, index) => {
                    const stone = stones[index];
                    const returned = receipt.receipt_returns[line_id].quantity;
                    return (
                      <li key={line_id}>
                        <strong>{translateUi(stone.stone_type)}</strong>
                        <div>
                          {translateUi("石房實收量")} {String(received)} {stone.unit} ·{" "}
                          {translateUi("生產留用量")} {nonRetainedQuantity(received, returned)}{" "}
                          {stone.unit} · {translateUi("不留用（退貨量）")} {String(returned)}{" "}
                          {stone.unit}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            ),
            okText: translateUi("確認提交本批驗收"),
            cancelText: translateUi("返回修改"),
            onOk: () => send(action, { ...payload, ...receipt }),
          },
          "submit",
        ),
      );
      return;
    }
    if (action === "select") {
      const rows = values.items as {
        line_id: string;
        retained: string;
        retained_pricing_quantity?: string;
        return_quantity?: string;
      }[];
      payload.items = rows.map((i) => ({
        line_id: i.line_id,
        retained: i.retained,
        ...(i.retained_pricing_quantity !== undefined
          ? { retained_pricing_quantity: i.retained_pricing_quantity }
          : {}),
      }));
      delete payload.return_items;
      if (
        rows.some(
          (i) =>
            i.return_quantity !== undefined && i.return_quantity !== null && i.return_quantity !== "",
        )
      )
        payload.return_items = rows.map((i) => ({
          line_id: i.line_id,
          quantity:
            i.return_quantity == null || i.return_quantity === ""
              ? nonRetainedQuantity(
                  itemsOf(r).find((x) => x.line_id === i.line_id)?.received,
                  i.retained,
                )
              : i.return_quantity,
        }));
    }
    submit(action, payload);
  };
  const send = async (operation: string, values: Dict = {}) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await api.post(
        `/work-inquiries/${order.id}/fulfil-${operation}`,
        { ...values, resource_id: r.id, claim_token: claim?.token, expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      if (operation === "dispatch") {
        setBatchOpen(false);
        setPickedSupplier(undefined);
        form.setFieldsValue({
          dispatched_date: undefined,
          delivery_number: undefined,
          memo_number: undefined,
          tracking_number: undefined,
          route: undefined,
          route_reason: undefined,
          remarks: undefined,
          items: [],
          room: order.data.demand_room,
        });
      }
      await reload();
      window.dispatchEvent(new Event("notifications-updated"));
      void message.success(translateUi("已保存，工單進度及待辦已更新。"));
    } catch (e) {
      setError(errorMessage(e));
      throw e;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  const submit = (operation: string, values: Dict = {}) => {
    if (!needsActionReview(workflowIntent(operation), operation)) {
      void send(operation, values).catch(() => undefined);
      return;
    }
    const dialog = modal.confirm(
      actionConfirmation(
        {
          centered: true,
          title: translateUi(
            operation === "confirm-transport" ? "確認發往石房" : fulfilActions[operation] || "確認操作",
          ),
          content:
            operation === "recall"
              ? "僅收貨方尚未開始驗收可撤回登記；不會取消線下物流。"
              : operation === "return-confirm"
                ? "請確認供應商已收到本輪所列退石；尚有待退量時會返回安排下一輪。"
                : "請核對本批資料。提交後更新待辦及進度，並保存本人確認記錄。",
          okText: translateUi("确认提交"),
          cancelText: translateUi("返回检查"),
          onOk: () =>
            send(operation, values).catch((e) => {
              dialog.update({ content: <Alert type="error" message={errorMessage(e)} /> });
              throw e;
            }),
        },
        workflowIntent(operation),
      ),
    );
  };
  const remarksField = (
    <Form.Item
      name="remarks"
      label={translateValue(
        action === "confirm-batch"
          ? differences.length
            ? "數量差異說明"
            : "備註／交接參考（選填）"
          : ["select", "receive", "return"].includes(action)
            ? "本批收退備註（選填）"
            : !remarksRequired
              ? "确认说明（选填）"
              : "確認說明",
        translateUi,
      )}
      rules={[
        {
          required: remarksRequired,
          whitespace: remarksRequired,
          message: translateUi("请填写确认说明"),
        },
      ]}
    >
      <Input.TextArea
        autoSize={action === "confirm-transport" ? { minRows: 1, maxRows: 4 } : undefined}
        rows={2}
        maxLength={4000}
      />
    </Form.Item>
  );
  const field = (name: string, label: string, required = true, extra?: string) => {
    const hint = paperLabels[name] && paperHint(name);
    return (
      <Form.Item
        name={name}
        label={translateValue(label, translateUi)}
        extra={
          hint ? (
            <>
              {hint} {extra}
            </>
          ) : (
            extra
          )
        }
        rules={
          required
            ? [
                {
                  required: true,
                  whitespace: true,
                  message: translateUiText("請填寫{value0}", { value0: label }),
                },
              ]
            : []
        }
      >
        <Input maxLength={500} />
      </Form.Item>
    );
  };
  const planB = !!r.data.review_net_quantity;
  const shortage = r.data.shortfall_request as { reason: string } | undefined;
  const buyerClose =
    purchaseForm && planB && (r.data.can_close_deliveries || r.data.can_request_shortfall) ? (
      <Form
        layout="vertical"
        key={JSON.stringify(balances) + JSON.stringify(shortage)}
        onFinish={(v) =>
          void send(r.data.can_request_shortfall ? "request-shortfall" : "close-deliveries", v).catch(
            () => undefined,
          )
        }
      >
        {r.data.can_request_shortfall ? (
          reasonField
        ) : (
          <>
            {exceptional && (
              <p>
                {translateUi("買手說明")} · {shortage?.reason}
              </p>
            )}
            <Form.Item
              name="confirmed"
              valuePropName="checked"
              rules={[
                {
                  validator: (_, v) =>
                    v ? Promise.resolve() : Promise.reject(new Error(translateUi("請確認數量"))),
                },
              ]}
            >
              <Checkbox>
                {translateUi(exceptional ? "我接受以上缺口" : "我已核對淨留用量及超額數量")}
              </Checkbox>
            </Form.Item>
            <p>{translateUi("進入核票後不可補充供應商或新增送貨批次。")}</p>
          </>
        )}
        <Button type="primary" htmlType="submit" loading={busy}>
          {translateUi(
            r.data.can_request_shortfall
              ? "提交缺口給發起人"
              : exceptional
                ? "接受缺口並進入核票"
                : "完成送貨，進入核票",
          )}
        </Button>
      </Form>
    ) : null;
  const closeForm = planB
    ? buyerClose
    : purchaseForm &&
      Boolean(r.data.can_close_deliveries) && (
        <Form
          key={JSON.stringify(balances)}
          layout="vertical"
          onFinish={(v) => void send("close-deliveries", v).catch(() => undefined)}
        >
          <p>{translateUi("提交後結束本單送貨登記。各批核對完成後進入核票。")}</p>
          {exceptional && (
            <>
              <Form.Item
                name="confirmed"
                valuePropName="checked"
                rules={[
                  {
                    validator: (_, v) =>
                      v === true ? Promise.resolve() : Promise.reject(translateUi("請確認送貨差異")),
                  },
                ]}
              >
                <Checkbox aria-required="true">
                  {translateUi(
                    Object.values(balances).some((b) => Number(b.gap) > 0)
                      ? "仍有需求缺口，我確認結束送貨"
                      : "我已核對差異，確認結束送貨",
                  )}
                </Checkbox>
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(before, after) => before.confirmed !== after.confirmed}>
                {({ getFieldValue }) => getFieldValue("confirmed") && reasonField}
              </Form.Item>
            </>
          )}
          {!exceptional && mismatch && reasonField}
          <Form.Item noStyle shouldUpdate>
            {({ getFieldValue }) => (
              <Button
                disabled={
                  showReview ||
                  dirty ||
                  (exceptional && getFieldValue("confirmed") !== true) ||
                  (mismatch && !String(getFieldValue("reason") ?? "").trim())
                }
                loading={busy}
                type="primary"
                htmlType="submit"
              >
                {translateUi(exceptional ? "確認差異並結束送貨" : "提交整張送貨單")}
              </Button>
            )}
          </Form.Item>
        </Form>
      );
  return (
    <>
      {(r.can_start || canEditForm) && (
        <p className="task-submit-note">
          <strong>
            <LocalizedText text={"提交后："} />
          </strong>
          {translateUi(
            directDispatch
              ? fulfilHandoff.dispatch
              : action === "dispatch" && r.data.is_requester !== undefined
                ? "登記來貨後由買手核對實際數量並確認發運。"
                : action === "confirm-batch"
                  ? "本批核對完成後按淨留用量核票。"
                  : action === "receive"
                    ? "核對實收量後，填寫留用量或不留用量，另一欄會自動更新。"
                    : reception
                      ? "一次保存驗收、上石號及入倉；有收貨差異時先交發起人核對。"
                      : action === "select"
                        ? "有退貨時確認本輪已寄出；全數留用時同時確認通知並完成本批。"
                        : action === "return-confirm"
                          ? "尚有待退量時繼續下一輪；全部收妥後一併完成留用核銷。"
                          : fulfilHandoff[action] || "保存本人確認並更新待辦。",
          )}
        </p>
      )}
      {error && (
        <SubmissionError
          showIcon
          type="error"
          role="alert"
          message={translateValue(error, translateUi)}
        />
      )}
      {r.can_start && (
        <Button
          intent="save"
          type="primary"
          loading={busy}
          onClick={() => void send("claim").catch(() => undefined)}
        >
          <LocalizedText text={action === "receive" ? "開始本批驗收" : "确认开始处理"} />
        </Button>
      )}
      {claim?.name && (
        <Alert
          className="section-card"
          type={r.can_edit ? "success" : "info"}
          showIcon
          message={translateValue(
            translateUiText("處理人：{value0}", { value0: show(claim.name) }),
            translateUi,
          )}
          description={translateValue(
            translateUiText("處理資格至 {value0}；逾時可重新認領。", {
              value0: claimTime(String(claim.expires_at)),
            }),
            translateUi,
          )}
        />
      )}
      {review.error && <SubmissionError type="error" showIcon message={translateUi(review.error)} />}
      {r.can_edit && action === "dispatch" && showReview && review.values && (
        <SubmissionReview
          order={order}
          values={review.values}
          title={translateUi("登記供應商來貨")}
          busy={busy}
          onEdit={() => {
            form.setFieldsValue(review.values);
            review.edit();
          }}
          onSubmit={() => void send("dispatch", review.values!).catch(() => undefined)}
        />
      )}
      {directDispatch && canEditForm && !batchOpen && (
        <div className="batch-supplier-entry">
          {suppliers.length > 1 && (
            <Select
              aria-label={translateUi("請選擇供應商")}
              placeholder={translateUi("請選擇供應商")}
              value={batchSupplier}
              onChange={setPickedSupplier}
              options={suppliers.map((value) => ({
                value,
                label: supplierBadges(dispatchLines.filter((line) => supplierKey(line) === value)),
              }))}
            />
          )}
          <Button
            block
            type="dashed"
            disabled={!batchSupplier || !suppliers.includes(batchSupplier)}
            onClick={() => {
              setPickedSupplier(batchSupplier);
              setBatchOpen(true);
              if (!form.getFieldValue("items")?.length) form.setFieldValue("items", [{}]);
            }}
          >
            {supplierLabel}
            <span>
              {translateUi(
                draft && Object.keys(draft).length
                  ? "繼續填寫送貨批次"
                  : surplusDispatch
                    ? "＋ 新增供應商冗餘供貨"
                    : "＋ 新增送貨批次",
              )}
            </span>
          </Button>
        </div>
      )}
      <div
        hidden={directDispatch && !batchOpen}
        className={directDispatch ? "buyer-batch-editor" : undefined}
      >
        {directDispatch && canEditForm && batchOpen && (
          <div className="buyer-batch-heading">
            <h4>
              {supplierLabel} {translateUi("本次送貨明細")}
            </h4>
            <Button
              intent="delete"
              type="text"
              icon={<DeleteOutlined />}
              disabled={busy}
              aria-label={translateUi("刪除此送貨草稿")}
              title={translateUi("刪除此送貨草稿")}
              onClick={() =>
                modal.confirm(
                  actionConfirmation(
                    {
                      title: translateUi("刪除此送貨草稿？"),
                      content: translateUi("本次填寫的送貨資料將被清除。"),
                      okText: translateUi("刪除"),
                      cancelText: translateUi("取消"),
                      onOk: discardBatch,
                    },
                    "delete",
                  ),
                )
              }
            />
          </div>
        )}
        {surplusDispatch && batchOpen && (
          <p className="muted">{translateUi("本單基本需求已全部滿足，本批登記為供應商冗餘供貨。")}</p>
        )}
        {purchaseForm && canEditForm && !showReview && (
          <div className="purchase-dispatch-confirm">
            <div>
              {confirmed ? (
                <strong role="status">
                  <CheckCircleFilled /> {translateUi("已確認線下購買開始")}
                </strong>
              ) : (
                <>
                  <p>{translateUi("確認已開始線下購買後，按供應商實際來貨登記。")}</p>
                  <Button
                    type="primary"
                    onClick={() => {
                      setConfirmed(true);
                      setDirty(true);
                      requestAnimationFrame(() => form.getFieldInstance("purchase_date")?.focus?.());
                    }}
                  >
                    {translateUi("確認購買已開始，登記供應商來貨")}
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
        {purchaseForm && r.data.is_requester === true && !r.data.delivery_closed && (
          <div className="buyer-reminder">
            <Button
              icon={<BellOutlined />}
              loading={notifying}
              aria-describedby={"buyer-reminder-" + r.id}
              onClick={() => void notifyBuyer()}
            >
              {translateUi("再次通知買手")}
            </Button>
            <small id={"buyer-reminder-" + r.id}>
              {translateUi("點擊會再次提醒買手進行線下購買，每 5 分鐘可發送一次。")}
            </small>
          </div>
        )}
        <div hidden={(action === "dispatch" && showReview) || (purchaseForm && !confirmed)}>
          {canEditForm && (
            <Form
              form={form}
              name={`fulfil-${action}-${r.id}`}
              layout="vertical"
              disabled={busy || review.busy || (purchaseForm && !confirmed)}
              initialValues={{
                ...(["receive", "select", "return"].includes(action)
                  ? {
                      items: itemsOf(r).map((i) => ({
                        line_id: i.line_id,
                        ...(action === "return"
                          ? { quantity: (r.data.return_remaining as Record<string, string>)[i.line_id] }
                          : {}),
                      })),
                    }
                  : {}),
                ...(action === "dispatch"
                  ? {
                      items: [],
                      room: order.data.demand_room,
                      ...(purchaseForm ? { purchase_date: r.data.purchase_date || draft?.date } : {}),
                    }
                  : {}),
                ...(action === "confirm-transport"
                  ? { tracking_number: r.data.tracking_number, memo_number: r.data.memo_number }
                  : {}),
                ...draft,
                ...(action === "dispatch" ? review.values : {}),
              }}
              onValuesChange={(changed) => {
                setDirty(true);
                if (action === "receive") {
                  (changed.items as Dict[] | undefined)?.forEach((row, index) => {
                    if (row?.received == null) return;
                    const path = ["receipt_returns", itemsOf(r)[index].line_id, "quantity"];
                    const returned = form.getFieldValue(path);
                    if (Number(returned) > Number(row.received))
                      form.setFieldValue(
                        path,
                        receiptAllocation(row.received, returned, "returned").returned,
                      );
                  });
                }
                if (action === "select") {
                  form.setFields(selectionReturnUpdates(changed, itemsOf(r)));
                  const edits = changed.items as Dict[] | undefined;
                  edits?.forEach((v, index) => {
                    const item = itemsOf(r)[index];
                    if (
                      v &&
                      v.retained !== undefined &&
                      !pricingEdited.current.has(index) &&
                      item?.pricing_unit &&
                      item.pricing_unit !== item.unit
                    ) {
                      const amount = Number(v.retained);
                      form.setFieldValue(
                        ["items", index, "retained_pricing_quantity"],
                        amount === 0
                          ? "0"
                          : amount === Number(item.received) && item.pricing_unit === "CT"
                            ? item.weight
                            : null,
                      );
                    }
                  });
                }
              }}
              scrollToFirstError={{ focus: true }}
              onFinishFailed={({ errorFields }) => {
                if (action === "receive")
                  for (const { name } of errorFields) {
                    const index =
                      name[0] === "items"
                        ? Number(name[1])
                        : name[0] === "receipt_returns"
                          ? itemsOf(r).findIndex((item) => item.line_id === name[1])
                          : -1;
                    const card = document.getElementById(`receipt-stone-${r.id}-${index}`);
                    if (card instanceof HTMLDetailsElement) card.open = true;
                  }
                if (action === "dispatch")
                  for (const { name } of errorFields) {
                    if (name[0] === "items") {
                      const row = document.getElementById(`dispatch-stone-${r.id}-${name[1]}`);
                      if (row instanceof HTMLDetailsElement) row.open = true;
                    }
                  }
              }}
              onFinish={finish}
            >
              {dateField && (
                <Form.Item
                  name="date"
                  label={translateUi("实际作业日期")}
                  rules={[{ required: true, message: translateUi("请填写日期") }]}
                >
                  <OperationDateInput references={dateReferences} />
                </Form.Item>
              )}
              {action === "dispatch" && (
                <>
                  <div className="dispatch-delivery-fields">
                    {(purchaseForm || r.status === "WITHDRAWN") && (
                      <Form.Item
                        name="purchase_date"
                        label={translateUi("實際購買日期")}
                        rules={[{ required: true, message: translateUi("请填写日期") }]}
                      >
                        <OperationDateInput
                          references={[{ label: "开单日期", date: order.data.document_date }]}
                        />
                      </Form.Item>
                    )}
                    {field(
                      "delivery_number",
                      "供應商送貨單號",
                      true,
                      translateUi("填供應商送貨單或 Memo 的單據編號，例如 10003。"),
                    )}
                    <Form.Item name="dispatched_date" label={translateUi("實際送貨日期")}>
                      <OperationDateInput
                        references={[{ label: "購買日期", date: purchaseDate || r.data.purchase_date }]}
                      />
                    </Form.Item>
                    {field("tracking_number", "物流／快遞單號", false)}
                    {directDispatch && field("memo_number", "Memo 號（選填）", false)}
                    <Form.Item name="room" label={translateUi("收货石房")} rules={[{ required: true }]}>
                      <Select
                        options={[
                          { value: "LF", label: translateUi("岚枫") },
                          { value: "PY", label: translateUi("璞雲") },
                        ]}
                      />
                    </Form.Item>
                    <Form.Item name="route" label={translateUi("到厂方式")} rules={[{ required: true }]}>
                      <Select
                        options={[
                          { value: "CUSTOMS", label: translateUi("常规报关上厂") },
                          { value: "DIRECT", label: translateUi("供应商安排直送厂") },
                          { value: "MAINLAND", label: translateUi("大陆晶石采购送货") },
                        ]}
                      />
                    </Form.Item>
                    {field("route_reason", "直送原因（選填）", false)}
                  </div>
                  <Alert
                    className="dispatch-material-note"
                    type="info"
                    showIcon
                    message={
                      <>
                        {translateUi(
                          "同一送货单限同一供应商。各类石料均按实际送货量登记，可多送或少送。",
                        )}{" "}
                        <strong>
                          {translateUi("參考數量及單位不自動換算，實收及計價由收貨人確認。")}
                        </strong>
                      </>
                    }
                  />
                  <DispatchStoneList
                    record={r}
                    supplier={directDispatch ? batchSupplier : undefined}
                    disabled={busy || review.busy || (purchaseForm && !confirmed)}
                  />
                </>
              )}
              {action === "receive" && (
                <>
                  <div className="dispatch-delivery-fields receipt-document-fields">
                    {stoneNumberField}
                    <Form.Item
                      name="warehouse_number"
                      extra={
                        <>
                          {paperHint("warehouse_number")}
                          {translateUi(warehouseNumberHint)}
                        </>
                      }
                      label={translateUi("石房入仓号")}
                      rules={[
                        {
                          required: true,
                          whitespace: true,
                          message: translateUiText("請填寫{value0}", {
                            value0: translateUi("石房入仓号"),
                          }),
                        },
                      ]}
                    >
                      <Input maxLength={500} placeholder={translateUi("例如 1000001")} />
                    </Form.Item>
                    <Form.Item
                      name="warehouse_date"
                      label={translateUi("入倉日期")}
                      rules={[{ required: true }]}
                    >
                      <OperationDateInput
                        references={[
                          { label: "石房收貨日期", date: receivedDate || r.data.received_date },
                        ]}
                      />
                    </Form.Item>
                    <Form.Item
                      name="received_date"
                      label={translateUi("石房实际收货日期（选石起算日）")}
                      rules={[{ required: true }]}
                    >
                      <OperationDateInput
                        references={[
                          { label: "送貨日期", date: r.data.dispatched_date || r.data.dispatched_at },
                        ]}
                      />
                    </Form.Item>
                  </div>
                  {itemsOf(r).map((item, index) => (
                    <details
                      open
                      key={item.line_id}
                      className="receipt-stone stone-entry-card"
                      id={`receipt-stone-${r.id}-${index}`}
                    >
                      <DetailsSummary>
                        <strong>{translateUi("石料 {value0}", { value0: index + 1 })}</strong> ·{" "}
                        {stoneSummary({
                          ...order.lines.find((l) => l.id === item.line_id),
                          ...item,
                          quantity: item.sent,
                        })}
                      </DetailsSummary>
                      <div className="receipt-checks">
                        <section className="receipt-check">
                          <h4>{translateUi("核對到貨")}</h4>
                          <div className="receipt-stone-fields">
                            <span>
                              {translateUi("买手发货量")}{" "}
                              <strong>
                                {item.sent} {item.unit}
                              </strong>
                            </span>
                            <Form.Item name={["items", index, "line_id"]} hidden>
                              <Input />
                            </Form.Item>
                            <Form.Item
                              name={["items", index, "received"]}
                              initialValue={item.sent}
                              label={translateUi("石房实收量") + " · " + item.unit}
                              rules={[{ required: true }]}
                            >
                              <InputNumber stringMode min={0} precision={4} />
                            </Form.Item>
                            {item.unit.toUpperCase() !== "CT" && (
                              <Form.Item
                                name={["items", index, "weight"]}
                                label={translateUi("實收重量（CT）")}
                                rules={[{ required: true }]}
                              >
                                <InputNumber stringMode min={0} precision={4} />
                              </Form.Item>
                            )}
                            <Form.Item noStyle shouldUpdate>
                              {({ getFieldValue }) => {
                                const received = getFieldValue(["items", index, "received"]);
                                if (received == null || received === "") return null;
                                const diff = Number((Number(received) - Number(item.sent)).toFixed(4));
                                return (
                                  <span role="status" className={diff ? "receipt-attention" : "muted"}>
                                    {diff
                                      ? translateUi(
                                          diff < 0 ? "本批少到 {n} {unit}" : "本批多到 {n} {unit}",
                                          { n: Math.abs(diff), unit: item.unit },
                                        )
                                      : translateUi("與發貨量一致")}
                                  </span>
                                );
                              }}
                            </Form.Item>
                          </div>
                        </section>
                        <section className="receipt-check">
                          <h4>{translateUi("確認生產留用及退貨")}</h4>
                          <div className="receipt-stone-fields">
                            <Form.Item noStyle shouldUpdate>
                              {({ getFieldValue }) => {
                                const received = getFieldValue(["items", index, "received"]);
                                const path = ["receipt_returns", item.line_id, "quantity"];
                                const split = receiptAllocation(
                                  received,
                                  getFieldValue(path),
                                  "returned",
                                );
                                const retainedId = "retained-" + r.id + "-" + item.line_id;
                                return (
                                  <>
                                    <Form.Item
                                      htmlFor={retainedId}
                                      label={translateUi("留用量") + " · " + item.unit}
                                    >
                                      <InputNumber
                                        id={retainedId}
                                        stringMode
                                        min="0"
                                        max={String(Number(received) || 0)}
                                        precision={4}
                                        value={received == null ? null : split.retained}
                                        onChange={(value) => {
                                          form.setFieldValue(
                                            path,
                                            receiptAllocation(received, value, "retained").returned,
                                          );
                                          setDirty(true);
                                        }}
                                      />
                                    </Form.Item>
                                    <Form.Item
                                      name={["receipt_returns", item.line_id, "quantity"]}
                                      initialValue="0"
                                      normalize={(value) =>
                                        receiptAllocation(received, value, "returned").returned
                                      }
                                      label={translateUi("不留用（退货量）") + " · " + item.unit}
                                      dependencies={[["items", index, "received"]]}
                                      rules={[
                                        ({ getFieldValue }) => ({
                                          validator: (_, v) =>
                                            Number(v ?? 0) >= 0 &&
                                            Number(v ?? 0) <=
                                              Number(getFieldValue(["items", index, "received"]))
                                              ? Promise.resolve()
                                              : Promise.reject(translateUi("退货量不可超过到货量")),
                                        }),
                                      ]}
                                    >
                                      <InputNumber
                                        stringMode
                                        min={0}
                                        max={Number(received) || 0}
                                        precision={4}
                                      />
                                    </Form.Item>
                                  </>
                                );
                              }}
                            </Form.Item>
                            <Form.Item noStyle shouldUpdate>
                              {({ getFieldValue }) => {
                                const returned =
                                  getFieldValue(["receipt_returns", item.line_id, "quantity"]) ?? 0;
                                const retained = nonRetainedQuantity(
                                  getFieldValue(["items", index, "received"]),
                                  returned,
                                );
                                const balance = receiptBalances?.[item.line_id];
                                const gap = receiptShortfall(
                                  balance?.required,
                                  otherRetained.get(item.line_id) || 0,
                                  retained,
                                );
                                return (
                                  <div className="receipt-results" role="status">
                                    {Number(returned) > 0 && (
                                      <strong className="receipt-attention">
                                        {translateUi("本批退貨量")} · {returned} {item.unit}
                                      </strong>
                                    )}
                                    {gap !== null && (
                                      <strong className={gap ? "receipt-attention" : "muted"}>
                                        {translateUi("驗收後需求缺口")} · {gap} {item.unit}
                                      </strong>
                                    )}
                                  </div>
                                );
                              }}
                            </Form.Item>
                            {item.pricing_unit && item.pricing_unit !== item.unit && (
                              <Form.Item
                                name={["receipt_returns", item.line_id, "pricing_quantity"]}
                                label={translateUi("實際留用計價數量") + " · " + item.pricing_unit}
                                rules={[{ required: true }]}
                              >
                                <InputNumber stringMode min={0} precision={4} />
                              </Form.Item>
                            )}
                          </div>
                        </section>
                      </div>
                    </details>
                  ))}
                </>
              )}
              {!!amountKeys.length &&
                itemsOf(r).map((item, index) => (
                  <Card
                    key={item.line_id}
                    size="small"
                    className="section-card"
                    title={translateValue(
                      translateUiText("{value0} · 送貨 {value1} {value2}{value3}", {
                        value0: stoneSummary({
                          ...order.lines.find((l) => l.id === item.line_id),
                          ...item,
                          quantity: item.sent,
                        }),
                        value1: item.sent,
                        value2: item.unit,
                        value3:
                          item.received !== undefined
                            ? ` · 實收 ${formatStoneQuantity(item.received)} ${item.unit}`
                            : "",
                      }),
                      translateUi,
                    )}
                  >
                    {action === "return" && (
                      <p>
                        <LocalizedText text={"剩余待退："} />
                        {show((r.data.return_remaining as Dict)[item.line_id])} {item.unit}
                        <LocalizedText text={"；可分次退回，本次不退请填 0。"} />
                      </p>
                    )}
                    {action === "select" && item.pricing_unit && item.pricing_unit !== item.unit && (
                      <div className="billing-quantity-confirmation">
                        <Alert
                          type="info"
                          showIcon
                          message={translateUi("請先按批准報價單位確認實際留用計價數量")}
                          description={translateUi(
                            "此數量將帶入發票。其他單位用於收退核對，不按粒數比例換算重量。",
                          )}
                        />
                        <Form.Item
                          name={["items", index, "retained_pricing_quantity"]}
                          label={`${translateUi("實際留用計價數量")} (${item.pricing_unit})`}
                          rules={[{ required: true, message: translateUi("請填寫實際計價數量") }]}
                        >
                          <InputNumber
                            stringMode
                            precision={4}
                            min={0}
                            max={item.pricing_unit === "CT" ? Number(item.weight) : undefined}
                            onChange={() => pricingEdited.current.add(index)}
                          />
                        </Form.Item>
                        <p className="muted">
                          {translateUi("收退核對數量")} ({item.unit})
                        </p>
                      </div>
                    )}
                    <Form.Item name={["items", index, "line_id"]} hidden>
                      <Input />
                    </Form.Item>
                    <Space wrap align="start">
                      {amountKeys.map((k) => (
                        <Form.Item
                          key={k}
                          name={["items", index, k]}
                          label={`${translateUi({ quantity: "本次退石量", received: "實收量", weight: "實收重量（CT）", retained: "留用量", rejected: "不合格量", unused: "未選用量" }[k] || k)}${k === "weight" ? "" : ` (${item.unit})`}`}
                          rules={[{ required: true, message: translateUi("请填写数量，没有请填 0") }]}
                        >
                          <InputNumber
                            min={0}
                            precision={stoneQuantityPrecision(k === "weight" ? "CT" : item.unit)}
                            max={
                              action === "return"
                                ? Number((r.data.return_remaining as Dict)[item.line_id])
                                : action === "select"
                                  ? Number(item.received)
                                  : undefined
                            }
                            stringMode
                          />
                        </Form.Item>
                      ))}
                    </Space>
                    {action === "select" && (
                      <Form.Item noStyle shouldUpdate>
                        {({ getFieldValue }) => (
                          <p role="status">
                            <LocalizedText text="不留用（自动计算）" />：
                            <strong>
                              {nonRetainedQuantity(
                                item.received,
                                getFieldValue(["items", index, "retained"]),
                              )}{" "}
                              {item.unit}
                            </strong>
                            <span className="muted">
                              {" "}
                              · <LocalizedText text="实收量减去留用量，作为后续退石数量。" />
                            </span>
                          </p>
                        )}
                      </Form.Item>
                    )}
                  </Card>
                ))}
              {action === "confirm-batch" && (
                <>
                  <Form.Item
                    name="date"
                    initialValue={new Intl.DateTimeFormat("en-CA", {
                      timeZone: "Asia/Hong_Kong",
                      year: "numeric",
                      month: "2-digit",
                      day: "2-digit",
                    }).format(new Date())}
                    label={translateUi("供應商確認日期")}
                    rules={[{ required: true }]}
                  >
                    <OperationDateInput references={[receiptDate]} />
                  </Form.Item>
                  {differences.length > 0 && (
                    <Alert
                      type="warning"
                      showIcon
                      message={translateUi("發貨與實收數量不符，請在備註說明原因。")}
                      description={differences.map((i) => (
                        <div key={i.line_id}>
                          {i.stone_type} · {translateUi("买手发货量")} {i.sent} {i.unit} ·{" "}
                          {translateUi("石房实收量")} {i.received} {i.unit}
                        </div>
                      ))}
                    />
                  )}
                  <Form.Item
                    name="verified"
                    required
                    valuePropName="checked"
                    rules={[
                      {
                        validator: (_, v) =>
                          v === true
                            ? Promise.resolve()
                            : Promise.reject(translateUi("請確認已與供應商核對本批收退數量")),
                      },
                    ]}
                  >
                    <Checkbox aria-required="true">
                      <span
                        aria-hidden="true"
                        style={{ color: "var(--color-danger)", marginInlineEnd: 4 }}
                      >
                        *
                      </span>
                      {buyerReceiptConfirmation(itemsOf(r), translateUi)}
                    </Checkbox>
                  </Form.Item>
                </>
              )}
              {action === "confirm-transport" && (
                <section className="stone-entry-card buyer-shipment-card">
                  <h4>
                    {translateUi(
                      r.data.route === "CUSTOMS"
                        ? "確認已完成報關，按實際發貨數量放行。"
                        : "確認已安排運送，按實際發貨數量放行。",
                    )}
                  </h4>
                  <div className="buyer-shipment-fields">
                    {itemsOf(r).map((item, index) => (
                      <div key={item.line_id}>
                        <Form.Item hidden name={["items", index, "line_id"]} initialValue={item.line_id}>
                          <Input />
                        </Form.Item>
                        <Form.Item
                          name={["items", index, "sent"]}
                          initialValue={item.sent}
                          label={
                            item.stone_type + " · " + translateUi("實際發貨數量") + " · " + item.unit
                          }
                          rules={[{ required: true }]}
                        >
                          <InputNumber stringMode min={0.0001} precision={4} />
                        </Form.Item>
                      </div>
                    ))}
                    {field("tracking_number", "物流／快遞單號", false)}
                    {field("memo_number", "Memo 號（選填）", false)}
                    <div className="buyer-shipment-remarks">{remarksField}</div>
                  </div>
                </section>
              )}
              {action === "identify" && stoneNumberField}
              {["receive", "identify"].includes(action) &&
                !roomIssuesNumber &&
                field(
                  "stone_number",
                  r.data.route === "MAINLAND"
                    ? "識別號（留空使用供應商＋送貨單號）"
                    : "香港上石號（選填，不限開頭字母）",
                  false,
                )}
              {reception &&
                action !== "receive" &&
                field("warehouse_number", "石房入仓号", true, translateUi(warehouseNumberHint))}
              {action === "identify" && (
                <Form.Item
                  name="warehouse_date"
                  label={translateUi("入倉日期")}
                  rules={[{ required: true, message: translateUiText("請填寫入倉日期") }]}
                >
                  <OperationDateInput
                    references={[{ label: "石房收貨日期", date: receivedDate || r.data.received_date }]}
                  />
                </Form.Item>
              )}
              {action === "select" && (
                <Form.Item noStyle shouldUpdate>
                  {({ getFieldValue }) => {
                    const rows = (getFieldValue("items") || []) as { retained?: string }[];
                    const hasReturn = itemsOf(r).some(
                      (item, i) => Number(nonRetainedQuantity(item.received, rows[i]?.retained)) > 0,
                    );
                    if (
                      itemsOf(r).some(
                        (item, i) => nonRetainedQuantity(item.received, rows[i]?.retained) === "—",
                      )
                    )
                      return (
                        <p>
                          <LocalizedText text="請先填寫各項留用量，再填寫退貨或全數留用通知。" />
                        </p>
                      );
                    return (
                      <Card
                        size="small"
                        className="section-card"
                        title={translateUi(hasReturn ? "本輪退貨安排" : "全數留用通知")}
                      >
                        {hasReturn ? (
                          <>
                            <p>
                              <LocalizedText text="修改留用量時，本次退石量會同步更新為全部不留用量；如需分批寄退，可再調小本次退石量。尚未寄出請暫存草稿，實際寄出後再提交。" />
                            </p>
                            {}
                            {field("tracking_number", "退貨速遞編號（選填）", false)}
                            {itemsOf(r).map((item, i) => (
                              <Form.Item
                                key={item.line_id}
                                name={["items", i, "return_quantity"]}
                                label={`${item.stone_type} · ${translateUi("本次退石量（留空退回全部不留用量）")}`}
                              >
                                <InputNumber
                                  min={0}
                                  precision={stoneQuantityPrecision(item.unit)}
                                  max={
                                    Number(nonRetainedQuantity(item.received, rows[i]?.retained)) || 0
                                  }
                                  stringMode
                                />
                              </Form.Item>
                            ))}
                          </>
                        ) : (
                          <p>
                            <LocalizedText text={"確認本批石料全數留用。"} />
                          </p>
                        )}
                        <Form.Item
                          name="date"
                          label={translateUi(hasReturn ? "實際寄退日期" : "通知供應商日期")}
                          rules={[{ required: true, message: translateUiText("請填寫日期") }]}
                        >
                          <OperationDateInput
                            references={[receiptDate, ...(hasReturn ? [previousReturn] : [])]}
                          />
                        </Form.Item>
                      </Card>
                    );
                  }}
                </Form.Item>
              )}
              {action === "return-confirm" && (
                <Alert
                  type="info"
                  className="section-card"
                  message={translateUi(
                    "請核對供應商實際收退及上方留用量；全部退回確認後，本次提交會一併完成留用核銷。尚有待退量則繼續下一輪。",
                  )}
                />
              )}
              {action === "return" && (
                <>
                  {}
                  {field("tracking_number", "退貨速遞編號（選填）", false)}
                </>
              )}
              {action !== "confirm-transport" && remarksField}
              <Space wrap>
                <Button
                  intent={action === "dispatch" ? "save" : workflowIntent(action)}
                  type="primary"
                  htmlType="submit"
                  loading={busy || review.busy}
                >
                  {directDispatch
                    ? translateUi("確認發往石房")
                    : action === "dispatch"
                      ? translateUi("保存并预览")
                      : translateUi(submitLabel)}
                </Button>
                <Button
                  onClick={() =>
                    void send("draft", {
                      draft:
                        action === "dispatch"
                          ? purchaseValues(form.getFieldsValue())
                          : form.getFieldsValue(true),
                    }).catch(() => {})
                  }
                  loading={busy}
                >
                  <LocalizedText text={"暂存草稿"} />
                </Button>
              </Space>
            </Form>
          )}
        </div>
      </div>
      {Boolean(r.data.delivery_closed) && (
        <Alert
          type={r.data.delivery_outcome === "SHORTFALL" ? "warning" : "success"}
          message={translateUi(
            r.data.delivery_outcome === "SHORTFALL" ? "需求未滿足，已提前結束送貨" : "整張送貨單已提交",
          )}
          description={String(r.data.reason || "")}
        />
      )}
      {(r.can_edit ||
        Boolean(r.data.is_requester) ||
        Boolean(r.data.can_close_deliveries) ||
        Boolean(r.data.awaiting_delivery_close && r.data.can_dispatch_direct)) &&
        purchaseForm &&
        priorDeliveries.length > 0 && (
          <Card size="small" title={translateUi("整張送貨單核對")}>
            <Table
              size="small"
              pagination={false}
              rowKey="id"
              scroll={{ x: 660 }}
              dataSource={r.lines.filter((line) => balances[line.id])}
              columns={[
                { title: translateUi("石料"), render: (_, line) => line.stone_type + " · " + line.unit },
                ...(
                  [
                    ["required", "需求量"],
                    ["sent", "送貨量"],
                    ["received", "實收量"],
                    ["retained", "淨留用量"],
                    ["in_transit", "在途量"],
                    ["gap", "需求缺口"],
                  ] as const
                ).map(([key, label]) => ({
                  title: translateUi(label),
                  align: "right" as const,
                  render: (_: unknown, line: FulfilRecord["lines"][number]) => {
                    const value = balances[line.id][key];
                    return key === "gap" && Number(value) > 0 ? (
                      <strong className="receipt-attention">{formatStoneQuantity(value)}</strong>
                    ) : (
                      formatStoneQuantity(value)
                    );
                  },
                })),
              ]}
            />
            {!exceptional && closeForm}
            {!r.data.delivery_closed &&
              !r.data.can_close_deliveries &&
              (r.data.awaiting_delivery_close || r.data.is_requester !== false) && (
                <p>
                  {translateUi(
                    r.data.awaiting_delivery_close
                      ? "待指定買手確認進入核票。"
                      : mismatch && !exceptional
                        ? "請先完成各批買手核對"
                        : "等待各批次登記實收後即可提交整張送貨單。",
                  )}
                </p>
              )}
          </Card>
        )}
      {r.can_delete_withdrawn && (
        <Button
          intent="delete"
          icon={<DeleteOutlined />}
          loading={busy}
          onClick={() =>
            modal.confirm(
              actionConfirmation(
                {
                  title: translateUi("刪除已撤回的送貨批次？"),
                  content: translateUi(
                    "刪除後，同一採購子單的批次將重新編號。你可以點選「新增送貨批次」重新填寫。",
                  ),
                  okText: translateUi("刪除"),
                  cancelText: translateUi("取消"),
                  onOk: () => send("delete-withdrawn"),
                },
                "delete",
              ),
            )
          }
        >
          {translateUi("刪除已撤回批次")}
        </Button>
      )}
      {(r.can_recall_stage || r.can_recall) && (
        <RecallActions>
          {r.can_recall_stage && (
            <Space
              direction={r.status === "BUYER_BATCH_REVIEW" ? "horizontal" : "vertical"}
              wrap
              className="section-card"
            >
              <Button
                intent="recall"
                loading={busy}
                onClick={() =>
                  void send("recall-stage", {
                    combined: true,
                    ...(r.can_edit ? { draft: form.getFieldsValue(true) } : {}),
                  }).catch(() => undefined)
                }
              >
                {translateUi(
                  r.status === "BUYER_BATCH_REVIEW" ? "撤回本批驗收並修改" : "返回上一步修改",
                )}
              </Button>
              <span className="muted">
                {translateUi(
                  r.status === "BUYER_BATCH_REVIEW"
                    ? "送貨記錄保留，重新提交後交買手核對"
                    : "按合并步骤返回修改，带回原有资料；保留历史确认，无需填写原因。采购差异处理及开票后的权限限制仍适用。",
                )}
              </span>
            </Space>
          )}
          {r.can_recall && (
            <Button intent="recall" onClick={() => submit("recall", { remarks: fulfilActions.recall })}>
              <LocalizedText text={"撤回送货登记"} />
            </Button>
          )}
        </RecallActions>
      )}
      <DetailsCollapse
        items={[
          {
            key: "history",
            label: translateUi("查看本批确认与交接记录"),
            children: <FulfilHistory record={r} />,
          },
        ]}
      />
      {exceptional && closeForm && (
        <fieldset className="work-recall-actions">
          <legend>
            {translateUi(
              r.data.delivery_outcome === "SHORTFALL"
                ? "需求未滿足，提前結束送貨"
                : "例外處理：有差異仍結束送貨",
            )}
          </legend>
          {!planB && (
            <p>
              {translateUi("請先確認毋須補送。提交後本單不能再登記送貨，如需補送，必須另開新工單。")}
            </p>
          )}
          {closeForm}
        </fieldset>
      )}
    </>
  );
}

export default function InquiryFulfilment({
  order,
  reload,
  onOpenSupplier,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
  onOpenSupplier?: (id: string) => void;
}) {
  const translateUi = useTranslation();

  const [params] = useSearchParams();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const s = order.inquiry.fulfilment;
  if (!s?.records.length && !s?.can_initialize) return null;
  const closedShort = s.records.some(
    (r) => r.data.delivery_closed && r.data.delivery_outcome === "SHORTFALL",
  );
  const supplierRecords = s.records.filter(
    (r) => (r.data.supplier_supplements as SupplementState | undefined)?.buyer,
  );
  async function initialize() {
    setBusy(true);
    setError("");
    try {
      await api.post(
        `/work-inquiries/${order.id}/fulfil-initialize`,
        { expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="section-card fulfilment-workspace" title={translateUi("购买与石料交收")}>
      {onOpenSupplier && supplierRecords.length > 0 && (
        <div className="supplier-supplement-entry">
          <div>
            <strong>{translateUi("補充供應商")}</strong>
            <p>
              {translateUi(
                "現有供應商無法繼續送貨時，可選擇其他供應商或新增供應商，補足本工單的剩餘需求。",
              )}
            </p>
          </div>
          <Space wrap>
            {supplierRecords.map((r) => (
              <Button
                key={r.id}
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => onOpenSupplier(r.id)}
              >
                {translateUi("新增／編輯供應商")}
                {supplierRecords.length > 1
                  ? " · " +
                    (r.data.supplier_supplements as SupplementState).lines
                      .map((l) => l.label)
                      .join(" / ")
                  : ""}
              </Button>
            ))}
          </Space>
        </div>
      )}
      <SupplementHistory items={s.supplement_history} />
      {s.records
        .filter((r) => Array.isArray(r.data.approved_purchase_lines))
        .map((r) => (
          <BuyerPurchaseNotice
            key={r.id}
            order={order}
            record={r}
            targeted={params.get("target") === r.id && params.get("action") === "fulfil_authorized"}
          />
        ))}
      {error && (
        <SubmissionError role="alert" type="error" message={translateValue(error, translateUi)} />
      )}
      {s.can_initialize && (
        <Button type="primary" loading={busy} onClick={() => void initialize()}>
          <LocalizedText text={"接收已批准工单，建立购买待办"} />
        </Button>
      )}
      <Alert
        className="section-card"
        showIcon
        type={closedShort ? "warning" : s.complete ? "success" : "info"}
        message={translateUi(
          closedShort
            ? "需求未滿足，已提前結束送貨"
            : s.complete
              ? "購買及交收核對完成，待後續開票流程"
              : "按批登記供應商來貨及石房收退",
        )}
      />
      {s.records.length > 0 && (
        <BatchWorkspace
          key={order.id + "-" + params.get("target")}
          order={order}
          records={s.records}
          target={params.get("target")}
          reload={reload}
        />
      )}
    </Card>
  );
}

const workStages = [
  "登記購買及首批來貨",
  "買手確認發貨",
  "石房驗收及收退",
  "核對回執及留用",
  "送貨登記及整單核對",
  "購買記錄",
];

export function fulfilmentQueue(records: FulfilRecord[]) {
  const batches = records
    .filter((r) => r.kind === "INQUIRY_BATCH")
    .sort((a, b) => (a.created_at || "").localeCompare(b.created_at || "") || a.id.localeCompare(b.id));
  const counts = new Map<string | undefined, number>();
  const batchNumbers = new Map(
    batches.map((r) => {
      const index = (counts.get(r.packet_id) || 0) + 1;
      counts.set(r.packet_id, index);
      return [r.id, Number(r.data.batch_number) || index] as const;
    }),
  );
  return records
    .map((record) => {
      let stage = 5;
      if (record.can_edit || record.can_start || record.data.can_close_deliveries) {
        if (record.kind === "INQUIRY_PURCHASE") stage = counts.has(record.packet_id) ? 4 : 0;
        else if (record.action === "confirm-transport" || record.action === "dispatch") stage = 1;
        else if (
          ["receive", "reconcile", "identify", "warehouse", "select", "return"].includes(
            record.action || "",
          )
        )
          stage = 2;
        else stage = 3;
      }
      return { record, stage, batch: batchNumbers.get(record.id) || 0 };
    })
    .sort((a, b) => a.stage - b.stage || a.batch - b.batch || a.record.id.localeCompare(b.record.id));
}

export function batchProgressGroup(status: string) {
  if (status === "SETTLED") return "已完成";
  if (status === "BUYER_BATCH_REVIEW") return "待買手核對";
  if (["IN_TRANSIT", "IDENTIFY", "WAREHOUSE", "SELECTING"].includes(status)) return "待石房驗收";
  return "其他進度";
}

function BatchWorkspace({
  order,
  records,
  target,
  reload,
}: {
  order: InquiryOrder;
  records: FulfilRecord[];
  target: string | null;
  reload: () => Promise<void>;
}) {
  const translateUi = useTranslation();
  const queue = fulfilmentQueue(records);
  const [choice, setChoice] = useState(() => records.find((r) => r.id === target));
  const selected =
    queue.find(({ record }) => record.id === choice?.id && record.status === choice?.status)?.record ||
    queue[0].record;
  const recommended = queue[0].stage < 5 ? queue[0].record.id : null;
  const mine = "待我驗收";
  const receiving = (r: FulfilRecord) =>
    r.kind === "INQUIRY_BATCH" && r.action === "receive" && (r.can_start || r.can_edit);
  const hasReceipts = records.some(receiving);
  const [filter, setFilter] = useState(receiving(selected) ? mine : "全部");
  const matches = (r: FulfilRecord, group: string) =>
    group === mine ? receiving(r) : group === "全部" || batchProgressGroup(r.status) === group;
  const [expanded, setExpanded] = useState<string[]>(
    selected.kind === "INQUIRY_BATCH" &&
      (target || !receiving(selected) || records.filter(receiving).length === 1)
      ? [selected.id]
      : [],
  );
  const batches = queue
    .filter((row) => row.record.kind === "INQUIRY_BATCH")
    .sort((a, b) => a.batch - b.batch || a.record.id.localeCompare(b.record.id));
  const multiplePurchases = records.filter((r) => r.kind === "INQUIRY_PURCHASE").length > 1;
  const navigationRows = queue.filter(
    ({ record, stage }) =>
      !receiving(record) && (stage < 5 || (record.kind === "INQUIRY_PURCHASE" && multiplePurchases)),
  );
  const groups = ["全部", "待石房驗收", "待買手核對", "已完成"];
  if (hasReceipts || filter === mine) groups.unshift(mine);
  if (batches.some((row) => batchProgressGroup(row.record.status) === "其他進度"))
    groups.push("其他進度");
  function selectRecord(record: FulfilRecord) {
    setChoice(record);
    setExpanded(record.kind === "INQUIRY_BATCH" ? [record.id] : []);
    setFilter("全部");
  }
  function title(r: FulfilRecord, batch: number) {
    if (r.kind === "INQUIRY_PURCHASE")
      return translateUi("购买：{stones}", {
        stones: r.lines.map((l) => translateUi(l.stone_type)).join(" / "),
      });
    const room =
      r.data.room === "LF" ? "岚枫" : r.data.room === "PY" ? "璞雲" : String(r.data.room || "");
    return [
      translateUi("送貨批次 {n}", { n: batch }),
      translateUi("送货单 {number}", { number: show(r.data.delivery_number) }),
      translateUi(room),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return (
    <>
      {queue.length > 1 && navigationRows.length > 0 && (
        <nav className="fulfilment-queue" aria-label={translateUi("本單辦理順序")}>
          <strong>{translateUi("本單辦理順序")}</strong>
          {workStages.map((label, stage) => {
            const rows = navigationRows.filter((row) => row.stage === stage);
            if (!rows.length) return null;
            const buttons = rows.map(({ record: r, batch }) => (
              <button
                key={r.id}
                type="button"
                aria-pressed={selected.id === r.id}
                onClick={() => selectRecord(r)}
              >
                {title(r, batch)} · {translateUi(r.label)}
                {r.id === recommended && (
                  <span className="work-area-status work-area-status-action">
                    {translateUi("建議先辦")}
                  </span>
                )}
              </button>
            ));
            return (
              <div className="fulfilment-queue-stage" key={label}>
                <strong>{translateUi(label)}</strong>
                <div>{buttons}</div>
              </div>
            );
          })}
        </nav>
      )}
      {batches.length > 0 && (
        <section aria-label={translateUi("批次驗收進度")} className="section-card">
          <div className="fulfilment-queue batch-progress-filters">
            <strong>
              {translateUi("批次驗收進度")} ({batches.length})
            </strong>
            {groups.map((group) => (
              <button
                type="button"
                key={group}
                aria-pressed={filter === group}
                onClick={() => setFilter(group)}
              >
                {translateUi(group)} ({batches.filter((row) => matches(row.record, group)).length})
              </button>
            ))}
          </div>
          {!batches.some(({ record }) => matches(record, filter)) && (
            <p>{translateUi("此狀態暫無批次")}</p>
          )}
          {batches.map(({ record: r, batch }) => {
            const needsMyAction =
              r.status !== "SETTLED" && r.status !== "WITHDRAWN" && (r.can_start || r.can_edit);
            let tone = "waiting";
            if (needsMyAction) tone = "action";
            if (r.status === "SETTLED") tone = "complete";
            if (r.status === "WITHDRAWN") tone = "withdrawn";
            return (
              <div key={r.id} hidden={!matches(r, filter)}>
                <DetailsCollapse
                  className={`inquiry-draft-preview delivery-progress delivery-progress-${tone}`}
                  activeKey={expanded.includes(r.id) ? [r.id] : []}
                  onChange={() => {
                    setExpanded((ids) =>
                      ids.includes(r.id) ? ids.filter((id) => id !== r.id) : [...ids, r.id],
                    );
                    setChoice(r);
                  }}
                  items={[
                    {
                      key: r.id,
                      label: (
                        <>
                          {needsMyAction && <Tag color="orange">{translateUi("待我处理")}</Tag>}
                          {[
                            title(r, batch),
                            itemsOf(r)
                              .map((i) => formatStoneQuantity(i.sent) + " " + i.unit)
                              .join(" / "),
                            translateUi(
                              receiving(r) ? (r.can_edit ? "驗收處理中" : "待開始驗收") : r.label,
                            ),
                          ].join(" · ")}{" "}
                          {duplicatePaper(records, r.id, "delivery_number", r.data.delivery_number) && (
                            <Tag color="orange">{translateUi("送貨單號重複")}</Tag>
                          )}{" "}
                          {r.data.supplier_surplus === true && (
                            <Tag>{translateUi("供應商冗餘供貨")}</Tag>
                          )}
                        </>
                      ),
                      children: (
                        <>
                          {r.status !== "WITHDRAWN" && <BatchSteps record={r} />}
                          <BatchDetails record={r} />
                          {Object.entries(paperLabels)
                            .filter(([name]) => duplicatePaper(records, r.id, name, r.data[name]))
                            .map(([name, label]) => (
                              <Tag key={name} color="orange">
                                {translateUi("{label} {number} 與本單其他批次重複", {
                                  label: translateUi(label),
                                  number: r.data[name],
                                })}
                              </Tag>
                            ))}
                          {Boolean(r.data.receipt_note) && (
                            <p>
                              {translateUi("本批收退備註（選填）")}：{String(r.data.receipt_note)}
                            </p>
                          )}
                          {r.status === "DIFFERENCE" && (
                            <Alert
                              type="warning"
                              message={translateUi(
                                "实收与送货数量不符，暂停入仓；请采购人核对并记录处理结果。",
                              )}
                            />
                          )}
                          {r.selection_days !== null &&
                            r.selection_days > 60 &&
                            r.status === "SELECTING" && (
                              <Alert
                                type="warning"
                                message={translateUi("收货已超过 60 天，请跟进本批选石。")}
                              />
                            )}
                          <WorkForm
                            key={r.status + "-" + String((r.data.claim as Dict)?.token || "")}
                            order={order}
                            record={r}
                            reload={reload}
                          />
                        </>
                      ),
                    },
                  ]}
                />
              </div>
            );
          })}
        </section>
      )}
      {queue
        .filter((row) => row.record.kind === "INQUIRY_PURCHASE")
        .map(({ record: r, batch }) => (
          <div key={r.id} hidden={filter === mine || selected.packet_id !== r.packet_id}>
            <Card
              id={`fulfil-resource-${r.id}`}
              size="small"
              className="section-card"
              title={title(r, batch)}
              extra={
                <Tag
                  color={
                    r.status === "SETTLED" ? "green" : r.status === "DIFFERENCE" ? "orange" : "blue"
                  }
                >
                  {r.label}
                </Tag>
              }
            >
              <WorkForm
                key={`${r.id}-${r.status}-${String((r.data.claim as Dict)?.token || "")}`}
                order={order}
                record={r}
                reload={reload}
              />
            </Card>
          </div>
        ))}
    </>
  );
}
