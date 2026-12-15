import OperationDateInput from "../../components/OperationDateInput";
import { DetailsCollapse } from "../../components/DetailsDisclosure";
import RecallActions from "./RecallActions";
import { supplierDisplay } from "./supplierDisplay";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "./quantity";
import { formatDate } from "../../utils/dateFormat";
import { formatDateTime } from "../../utils/dateFormat";
import Input from "../../components/DateInput";
import SubmissionError from "../../components/SubmissionError";
import InvoiceBatch, { invoiceTotal, sourceKey } from "./InvoiceBatch";
import StoneQuantity from "./StoneQuantity";
import QuantityInput from "./QuantityInput";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import WorkRecord from "./WorkRecord";
import HistoryDisclosure from "./HistoryDisclosure";
import { useRef as useSubmissionRef } from "react";
import { needsActionReview, billingHandoff } from "./taskWorkspace";
import { useSearchParams } from "react-router-dom";
import { prioritizeTasks } from "./taskWorkspace";
import { Button, actionConfirmation, workflowIntent } from "../../components/ActionButton";
import { useState, useEffect } from "react";
import { Alert, App, Card, Checkbox, Form, InputNumber, Select, Space, Table } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { api, errorMessage } from "../../api/client";
import { newKey } from "./domain";
import type { Dict, Row } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";

export interface BillingRecord extends Row {
  handlers?: string[];
  label: string;
  action?: string;
  can_start: boolean;
  can_edit: boolean;
  can_remind: boolean;
  can_recall_receipt?: boolean;
}
export interface BillingItem extends Dict {
  batch_id: string;
  line_id: string;
  stone_type: string;
  supplier: string;
  stone_number: string;
  warehouse_number: string;
  unit: string;
  unit_price: string;
  currency: string;
  retained: string;
  remaining: string;
}
export interface PricingCandidate {
  batch_id: string;
  line_id: string;
  stone_type: string;
  delivery_number: string;
  receipt_retained: string;
  receipt_unit: string;
  unit: string;
  suggested_quantity: string | null;
  pricing_required: boolean;
  weight?: string;
  receipt_weight_unit: string;
}
export interface BillingState {
  workflow?: string;
  records: BillingRecord[];
  balances: BillingItem[];
  pricing_candidates?: PricingCandidate[];
  can_initialize: boolean;
  complete: boolean;
  can_batch_edit?: boolean;
  can_acknowledge?: boolean;
}
export const billingActions: Record<string, string> = {
  initialize: "開始開票及關單流程",
  claim: "確認開始處理",
  draft: "暫存草稿",
  release: "保存並釋放",
  remind: "催辦此節點",
  notify: "確認已通知供應商開票",
  receive: "登記發票收件",
  transfer: "確認已帶廠交接",
  register: "提交發票明細供核對",
  verify: "提交工廠核對結果",
  "hk-review": "提交香港現場核對",
  "correct-hk": "提交修正並重新核對",
  close: "確認關單",
  "hk-invoice-return": "香港退回發票重新核對",
};
export const canHandleBilling = (s?: BillingState) =>
  !!(s?.can_initialize || s?.records.some((r) => r.can_start || r.can_edit));
Object.assign(billingActions, {
  "batch-save": "暂存发票列表",
  "batch-submit": "确认并提交全部发票",
  "batch-before-edit": "修改前的发票记录",
  "batch-remove": "从列表删除发票（历史保留）",
});
Object.assign(billingActions, {
  "confirm-papers": "確認報關／運送完成",
  "submit-invoice": "提交發票核對",
  "finish-check": "核對完成並關單",
  "auto-close": "發票齊備，自動關單",
  "recall-receipt": "撤回並編輯發票",
});
Object.assign(billingActions, {
  "request-invoice": "通知買手開票",
  "buyer-notify": "確認已通知開票，交會計處理",
});
const show = (v: unknown) => (v === null || v === undefined ? "—" : formatDate(v));
const when = (v: unknown) => (v ? formatDateTime(String(v)) + " HKT" : "—");

type BillingFormProps = { order: InquiryOrder; r: BillingRecord; reload: () => Promise<void> };
const groupKey = (b: BillingItem) => JSON.stringify([b.supplier_key, b.currency]);
function deliveryNotes<T extends Dict>(items: T[]) {
  const notes = new Map<string, T[]>();
  for (const item of items) {
    const id = String(item.batch_id);
    const rows = notes.get(id);
    if (rows) rows.push(item);
    else notes.set(id, [item]);
  }
  return Array.from(notes.values());
}
function VerifiedBuyerInvoice({ invoice, order }: { invoice: BillingRecord; order: InquiryOrder }) {
  const t = useTranslation();
  const d = invoice.data;
  const currency = String(d.currency || "");
  const precision = Number(
    (order.policy?.currency_precisions as Record<string, number> | undefined)?.[currency] ??
      order.policy?.currency_precision ??
      2,
  );
  const items = (d.items || []) as BillingItem[];
  if (d.paper_numbers_only) return <BillingDetails r={invoice} byDelivery />;
  return (
    <div className="buyer-invoice-fields">
      {(
        [
          ["供应商发票号", d.number],
          ["纸本收据号（选填）", d.receipt_number],
          ["发票日期", d.invoice_date],
        ] as const
      ).map(([label, value]) => (
        <div key={label}>
          <strong>{t(label)}</strong>
          <p>{show(value)}</p>
        </div>
      ))}
      <div className="invoice-allocation-scroll">
        <table className="invoice-allocation-table">
          <caption>{t("本票送货单")}</caption>
          <thead>
            <tr>
              {["送货单", "石料", "待核数量", "单价", "本票数量", "明细小计"].map((label) => (
                <th scope="col" key={label}>
                  {t(label)}
                </th>
              ))}
            </tr>
          </thead>
          {deliveryNotes(items).map((rows) => (
            <tbody key={rows[0].batch_id}>
              {rows.map((s, index) => (
                <tr key={sourceKey(s)}>
                  {index === 0 && (
                    <th scope="rowgroup" rowSpan={rows.length}>
                      {t("送货单 {number}", { number: show(s.delivery_number) })}
                    </th>
                  )}
                  <td>{[t(s.stone_type), s.description].filter(Boolean).join(" · ")}</td>
                  <td>
                    {show(s.remaining)} {s.unit}
                  </td>
                  <td>{s.unit_price ? `${s.unit_price}/${s.unit}` : "—"}</td>
                  <td>
                    {show(s.quantity)} {s.unit}
                  </td>
                  <td className="invoice-money">
                    {s.unit_price
                      ? invoiceTotal([{ ...s, quantity: String(s.quantity) }], precision)
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot>
            {[
              ["计算合计", d.calculated_invoice_amount],
              ["实际发票金额", d.amount],
            ].map(([label, value]) => (
              <tr key={String(label)}>
                <th scope="row" colSpan={5}>
                  {t(String(label))} · {currency}
                </th>
                <td className="invoice-money">{show(value)}</td>
              </tr>
            ))}
          </tfoot>
        </table>
      </div>
      <div>
        <strong>{t("发票备注（选填）")}</strong>
        <p>{show(d.registration_remarks)}</p>
      </div>
      <div>
        <strong>{t("提交前核对")}</strong>
        <p>
          {show(d.verified_by)} · {when(d.verified_at)}
        </p>
      </div>
    </div>
  );
}
function BillingForm(props: BillingFormProps) {
  const { order, r } = props;
  const t = useTranslation();
  const billing = order.inquiry.billing!;
  if (r.kind !== "BUYER_SETTLEMENT") return <BillingEntry {...props} />;
  const submitted = billing.records.filter(
    (i) => i.packet_id === r.packet_id && i.kind === "INQUIRY_INVOICE" && i.status === "VERIFIED",
  );
  const editing = r.action === "submit-invoice" && r.can_edit;
  if (!editing && !submitted.length) return <BillingEntry {...props} />;
  const batchIds = (r.data.batch_ids || []) as string[];
  const sources = billing.balances.filter((s) => batchIds.includes(s.batch_id));
  const groups = new Map<string, { pending?: BillingItem; submitted: BillingRecord[] }>();
  for (const source of sources) {
    const matching = submitted.filter((i) =>
      ((i.data.items as Dict[]) || []).some(
        (item) => item.batch_id === source.batch_id && item.line_id === source.line_id,
      ),
    );
    const key = JSON.stringify([
      source.supplier_key,
      source.currency || matching[0]?.data.currency || "",
    ]);
    const group = groups.get(key) || { submitted: [] as BillingRecord[] };
    for (const invoice of matching)
      if (!group.submitted.includes(invoice)) group.submitted.push(invoice);
    if (editing && source.currency && Number(source.remaining) > 0) group.pending = source;
    groups.set(key, group);
  }
  const displayed = new Set(Array.from(groups.values()).flatMap((g) => g.submitted));
  for (const invoice of submitted)
    if (!displayed.has(invoice)) groups.set(invoice.id, { submitted: [invoice] });
  return (
    <section aria-label={t("待核对发票")}>
      {editing ? (
        <p>{t("買手按批次核對線下單據；全部完成後，由指定買手正式結單。")}</p>
      ) : (
        <BillingEntry {...props} />
      )}
      {Array.from(groups, ([key, group], index) => {
        const rows: (BillingRecord | undefined)[] = submitted.filter((i) => group.submitted.includes(i));
        if (group.pending) rows.push(undefined);
        return rows.map((invoice, n) => {
          const slot = key + "-" + n;
          const title = invoice
            ? [
                supplierDisplay(invoice.data.supplier),
                invoice.data.number,
                invoice.data.currency,
                invoice.data.amount,
              ]
                .filter(Boolean)
                .join(" · ")
            : group.pending!.supplier + " · " + group.pending!.currency;
          return (
            <DetailsCollapse
              key={slot}
              className={
                "inquiry-draft-preview delivery-progress delivery-progress-" +
                (invoice ? "complete" : "action")
              }
              defaultActiveKey={index === 0 && n === 0 ? [slot] : []}
              items={[
                {
                  key: slot,
                  forceRender: true,
                  label: (
                    <>
                      <Tag color={invoice ? "green" : "orange"}>
                        {t(invoice ? "已核对发票" : "待核对发票")}
                      </Tag>
                      {title}
                    </>
                  ),
                  children: invoice ? (
                    <div id={`billing-resource-${invoice.id}`}>
                      <VerifiedBuyerInvoice invoice={invoice} order={order} />
                      <HistoryDisclosure>
                        <BillingHistory r={invoice} />
                      </HistoryDisclosure>
                    </div>
                  ) : (
                    <BillingEntry {...props} currentGroup={group.pending} />
                  ),
                },
              ]}
            />
          );
        });
      })}
    </section>
  );
}
function BillingEntry({
  order,
  r,
  reload,
  currentGroup,
}: BillingFormProps & { currentGroup?: BillingItem }) {
  const translateUi = useTranslation();
  const [newReceipt, setNewReceipt] = useState(false);

  const [form] = Form.useForm();
  const { modal, message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty);
  const decision = Form.useWatch("decision", form);
  const a = r.action || "",
    claim = r.data.claim as Dict | undefined;
  const simple = order.inquiry.billing?.workflow === "TWO_PERSON";
  const case01 =
    order.inquiry.billing?.workflow !== "BUYER_OFFLINE" &&
    !simple &&
    order.inquiry.external?.application?.data.reuse_room_checks === true;
  const offline = order.inquiry.billing?.workflow === "BUYER_OFFLINE";
  const actionLabel = (action: string) =>
    translateUi(
      offline && action === "finish-check"
        ? "買手正式結單並歸檔"
        : offline && action === "submit-invoice"
          ? "確認並提交本張發票"
          : simple && action === "verify"
            ? "提交核對結果"
            : case01 && action === "verify"
              ? "確認發票核對結果"
              : case01 && action === "close"
                ? "確認驗收結單"
                : billingActions[action],
    );
  const batchIds = r.data.batch_ids as string[] | undefined;
  const balances = order.inquiry.billing!.balances.filter(
    (x) => !batchIds || batchIds.includes(x.batch_id),
  );
  const field = (name: string, label: string, required = true, extra?: string) => (
    <Form.Item
      name={name}
      label={translateValue(label, translateUi)}
      extra={extra}
      rules={[{ required, whitespace: true }]}
    >
      <Input maxLength={500} />
    </Form.Item>
  );
  const invoiceDate = Form.useWatch("invoice_date", form);
  const invoiceItems = Form.useWatch("items", form) as Dict[] | undefined;
  const allocations = Form.useWatch("allocations", form) as Dict | undefined;
  function day(name: string, label: string) {
    const references = [];
    if (name === "invoice_date") {
      for (const source of balances) {
        const key = source.batch_id + ":" + source.line_id;
        if (Number(allocations?.[key]) > 0 || invoiceItems?.some((item) => item?.source_key === key)) {
          references.push({ label: "收退确认日期", date: source.earliest_date });
        }
      }
    } else if (a === "transfer") {
      references.push({ label: "收件日期", date: r.data.received_date });
    } else if (a === "receive" || a === "submit-invoice") {
      references.push({ label: "发票日期", date: invoiceDate });
    }
    return (
      <Form.Item name={name} label={translateValue(label, translateUi)} rules={[{ required: true }]}>
        <OperationDateInput references={references} />
      </Form.Item>
    );
  }
  const buyerInvoice = offline && a === "submit-invoice";
  const legacyDraft = (r.data.draft || {}) as Dict;
  const drafts = (r.data.buyer_invoice_drafts || []) as Dict[];
  const draft = currentGroup
    ? [...drafts, legacyDraft].find(
        (d) => d.supplier === currentGroup.supplier_key && d.currency === currentGroup.currency,
      ) || {}
    : legacyDraft;
  const amount = Form.useWatch("amount", form);
  const groupSources = currentGroup
    ? balances.filter((s) => groupKey(s) === groupKey(currentGroup) && Number(s.remaining) > 0)
    : [];
  const precision = Number(
    (order.policy?.currency_precisions as Record<string, number> | undefined)?.[
      String(currentGroup?.currency)
    ] ??
      order.policy?.currency_precision ??
      2,
  );
  const expected = invoiceTotal(
    groupSources.map((s) => ({ ...s, quantity: String(allocations?.[sourceKey(s)] || 0) })),
    precision,
  );
  const showAdjustment =
    amount != null &&
    groupSources.some((s) => Number(allocations?.[sourceKey(s)]) > 0) &&
    Number(amount) !== Number(expected);
  const submitting = useSubmissionRef(false);
  async function send(action: string, values: Dict = {}) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      if (buyerInvoice && action === "draft") {
        const d = values.draft as Dict;
        const { source_group, ...fields } = d;
        values = {
          draft: { ...fields, supplier: currentGroup?.supplier_key, currency: currentGroup?.currency },
        };
      }
      await api.post(
        `/work-inquiries/${order.id}/billing-${action}`,
        { expected_version: order.version, resource_id: r.id, claim_token: claim?.token, ...values },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      if (currentGroup && action === "submit-invoice") {
        form.setFieldsValue({
          number: undefined,
          receipt_number: undefined,
          invoice_date: undefined,
          amount: undefined,
          remarks: undefined,
          verified: false,
        });
        form.setFieldValue("allocations", {});
      } else if (action === "receive" || action === "submit-invoice") {
        form.resetFields();
        setNewReceipt(false);
      }
      await reload();
      window.dispatchEvent(new Event("notifications-updated"));
      void message.success(translateUi("已保存並更新工單進度。"));
    } catch (e) {
      setError(errorMessage(e));
      throw e;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  const submit = (action: string, values: Dict = {}) =>
    needsActionReview(workflowIntent(action, values.decision), action)
      ? modal.confirm(
          actionConfirmation(
            {
              centered: true,
              title: actionLabel(action),
              content: translateUi(
                action === "close"
                  ? "確認後整張工單唯讀；由發起人另行歸檔，後續交財務仍在線下處理。"
                  : "請核對後確認，系統會記錄操作人及時間。",
              ),
              okText: translateUi("确认"),
              cancelText: translateUi("返回检查"),
              onOk: () => send(action, values),
            },
            workflowIntent(action, values.decision),
          ),
        )
      : void send(action, values).catch(() => undefined);
  const selectedSupplier = Form.useWatch("supplier", form);
  const sources = balances.filter(
    (x) =>
      (a === "submit-invoice" && selectedSupplier
        ? x.supplier_key === selectedSupplier
        : r.data.supplier_key
          ? x.supplier_key === r.data.supplier_key
          : x.supplier === r.data.supplier) && Number(x.remaining) > 0,
  );
  const oldItems = (r.data.items as Dict[] | undefined)?.map((i) => ({
    ...i,
    source_key: `${i.batch_id}:${i.line_id}`,
  }));
  const currencies = [...new Set(sources.map((s) => s.currency))];
  const papers = (r.data.papers || []) as Dict[];
  const initial =
    a === "confirm-papers"
      ? {
          papers: papers.map((p) => ({
            batch_id: p.batch_id,
            stone_number: String(p.stone_number || "")
              .toUpperCase()
              .startsWith(String(p.prefix))
              ? p.stone_number
              : "",
          })),
        }
      : a === "submit-invoice"
        ? {
            supplier: r.data.supplier_key,
            number: r.data.number,
            invoice_date: r.data.invoice_date,
            date: r.data.received_date,
            currency: r.data.currency,
            amount: r.data.amount,
            term_days: r.data.term_days,
            items: oldItems || [],
            reference: r.data.document_reference,
            remarks: r.data.registration_remarks,
          }
        : r.status === "RECEIPT_EDIT"
          ? {
              supplier: r.data.supplier_key,
              number: r.data.number,
              invoice_date: r.data.invoice_date,
              date: r.data.received_date,
            }
          : a === "register"
            ? {
                number: r.data.number,
                invoice_date: r.data.invoice_date,
                currency:
                  r.data.currency || (case01 && currencies.length === 1 ? currencies[0] : undefined),
                amount: r.data.amount,
                term_days: r.data.term_days,
                items: oldItems || [],
                reference: r.data.document_reference,
              }
            : {};
  const submitted = order.inquiry.billing!.records.filter(
    (x) => x.kind === "INQUIRY_INVOICE" && x.status !== "VOID",
  );
  if (offline && ["OWNER_REVIEW", "BUYER_FINAL"].includes(r.status) && (r.can_edit || r.can_start))
    return (
      <Form
        form={form}
        layout="vertical"
        disabled={busy}
        initialValues={{ remarks: draft.remarks, verified: false }}
        onValuesChange={() => setDirty(true)}
        onFinish={(values) => void send("finish-check", values).catch(() => undefined)}
      >
        <Form.Item
          name="verified"
          valuePropName="checked"
          rules={[
            {
              validator: (_, v) =>
                v === true
                  ? Promise.resolve()
                  : Promise.reject(new Error(translateUi("請確認文件齊備"))),
            },
          ]}
        >
          <Checkbox>{translateUi("已覆核整張工單、實收退貨及發票，買手正式結單並歸檔")}</Checkbox>
        </Form.Item>
        <Form.Item name="remarks" label={translateUi("確認說明（選填）")}>
          <Input.TextArea rows={2} maxLength={4000} />
        </Form.Item>
        {error && (
          <SubmissionError
            role="alert"
            type="error"
            showIcon
            message={translateValue(error, translateUi)}
          />
        )}
        <Button type="primary" htmlType="submit" loading={busy}>
          {translateUi("買手正式結單並歸檔")}
        </Button>
      </Form>
    );
  if (
    r.kind === "INQUIRY_BILLING" &&
    (a === "receive" || a === "submit-invoice") &&
    submitted.length &&
    !newReceipt
  )
    return (
      <>
        <Alert
          type={submitted.some((x) => x.status === "RECEIPT_EDIT") ? "info" : "success"}
          showIcon
          message={translateUi(
            submitted.some((x) => x.status === "RECEIPT_EDIT") ? "收件已撤回，待修改" : "發票收件已提交",
          )}
          description={translateUi(
            "已提交資料如下；如需修改，請點擊撤回並編輯。下一步開始後不可直接撤回收件。",
          )}
        />
        {error && <SubmissionError type="error" message={translateValue(error, translateUi)} />}
        {submitted.map((x) => (
          <Card key={x.id} size="small" className="section-card" title={String(x.data.number)}>
            <BillingDetails r={x} />
            <Tag>{translateUi(x.label)}</Tag>
            {x.can_recall_receipt && (
              <RecallActions>
                <Button
                  loading={busy}
                  onClick={() =>
                    modal.confirm({
                      title: translateUi("撤回收件並編輯？"),
                      content: translateUi("撤回後暫停本票交接，修改完成須重新提交。"),
                      onOk: () => send("recall-receipt", { resource_id: x.id }),
                    })
                  }
                >
                  {translateUi("撤回並編輯收件")}
                </Button>
              </RecallActions>
            )}
          </Card>
        ))}
        {(r.can_edit || r.can_start) && (
          <Button onClick={() => setNewReceipt(true)}>{translateUi("登記另一張發票")}</Button>
        )}
      </>
    );
  return (
    <>
      {!!r.data.settlement_number && (
        <p>
          <LocalizedText text={"結算單號："} />
          {String(r.data.settlement_number)} · PO：{String(r.data.po_reference || "—")}
        </p>
      )}
      {!currentGroup && (r.can_start || r.can_edit) && (
        <p className="task-submit-note">
          <strong>
            <LocalizedText text={"提交后："} />
          </strong>
          {offline
            ? translateUi("買手按批次核對線下單據；全部完成後，由指定買手正式結單。")
            : simple && a === "verify"
              ? translateUiText("通過後，全部發票及留用量齊備即自動關單；退回則交 收票员 補正。")
              : case01
                ? translateUiText("保存發起人確認，更新本單結算進度。")
                : translateUi(billingHandoff[a] || "保存本人確認並更新待辦。")}
        </p>
      )}
      {error && (
        <SubmissionError
          role="alert"
          type="error"
          showIcon
          message={translateValue(error, translateUi)}
        />
      )}
      {!currentGroup && claim?.name && (
        <Alert
          className="section-card"
          type={r.can_edit ? "success" : "info"}
          showIcon
          message={translateValue(
            translateUiText("處理人：{value0}", { value0: show(claim.name) }),
            translateUi,
          )}
          description={translateValue(
            translateUiText("處理資格至 {value0}；其他人僅可查閱。", { value0: when(claim.expires_at) }),
            translateUi,
          )}
        />
      )}
      {r.can_start && (
        <Button
          intent="save"
          type="primary"
          loading={busy}
          onClick={() => void send("claim").catch(() => undefined)}
        >
          <LocalizedText text={"确认开始处理"} />
        </Button>
      )}
      {r.can_edit && (
        <Form
          className={buyerInvoice ? "buyer-invoice-form" : undefined}
          form={form}
          name={`billing-${a}-${r.id}-${currentGroup ? groupKey(currentGroup) : ""}`}
          layout="vertical"
          disabled={busy}
          initialValues={{ ...initial, ...draft, ...(buyerInvoice ? { verified: false } : {}) }}
          onValuesChange={(changed) => {
            setDirty(true);
            if (buyerInvoice && !("verified" in changed)) form.setFieldValue("verified", false);
            if (buyerInvoice && "supplier" in changed) form.setFieldValue("items", []);
          }}
          scrollToFirstError
          onFinish={(values) => {
            if (buyerInvoice) {
              if (!currentGroup) {
                setError("請從本人已認領的待辦開啟核票資料");
                return;
              }
              delete values.source_group;
              values.supplier = currentGroup.supplier_key;
              values.currency = currentGroup.currency;
              delete values.invoice_supplier;
              const allocations = Object.fromEntries(
                balances
                  .filter((s) => groupKey(s) === groupKey(currentGroup) && Number(s.remaining) > 0)
                  .map((s) => s.batch_id + ":" + s.line_id)
                  .map((key) => [key, values.allocations?.[key]])
                  .filter(([, qty]) => Number(qty) > 0),
              );
              if (!Object.keys(allocations).length) {
                setError(translateUi("請填寫本張發票的對應數量"));
                return;
              }
              values.allocations = allocations;
              void send(a, values).catch(() => undefined);
              return;
            }
            if (a === "register" || a === "submit-invoice")
              values.items = (values.items as Dict[]).map((i) => {
                const [batch_id, line_id] = String(i.source_key).split(":");
                const source = balances.find((s) => s.batch_id === batch_id && s.line_id === line_id);
                return {
                  batch_id,
                  line_id,
                  quantity: i.quantity,
                  unit_price: i.unit_price,
                  unit: source?.unit,
                  ...(offline ? { remarks: i.remarks || "" } : {}),
                };
              });
            submit(a, values);
          }}
        >
          {a === "confirm-papers" &&
            papers.map((p, i) => (
              <Card
                key={String(p.batch_id)}
                size="small"
                title={translateUi("送貨單") + " " + String(p.delivery_number)}
              >
                <Form.Item hidden name={["papers", i, "batch_id"]}>
                  <Input />
                </Form.Item>
                <Form.Item
                  name={["papers", i, "stone_number"]}
                  label={translateUi("{prefix} 號", { prefix: p.prefix })}
                  rules={[{ required: true, whitespace: true }]}
                >
                  <Input />
                </Form.Item>
                <Form.Item name={["papers", i, "memo_number"]} label={translateUi("Memo 號（選填）")}>
                  <Input />
                </Form.Item>
              </Card>
            ))}
          {a === "notify" && (
            <p>
              <LocalizedText
                text={
                  "请按已核销留用量通知供应商开票；有退石的批次，须确认供应商收妥，并提醒供应商于收妥当天开票。"
                }
              />
            </p>
          )}
          {a === "request-invoice" && (
            <Alert
              type="info"
              showIcon
              message={translateUi("確認留用資料後，通知本工單買手啟動開票；買手確認後才交會計。")}
            />
          )}
          {a === "buyer-notify" && (
            <Alert
              type="info"
              showIcon
              message={translateUi(
                "請確認已通知開票。所有對應買手確認後，系統派單給 收票员 登記發票，再由 核票员 核對。",
              )}
            />
          )}
          {!offline &&
            !case01 &&
            [
              "notify",
              "receive",
              "transfer",
              "register",
              "submit-invoice",
              "hk-review",
              "correct-hk",
            ].includes(a) &&
            field("reference", "原始單據備註（選填）", false)}
          {a === "close" && field("settlement_number", "結算單號（如 SET-DEMO-001）", case01)}
          {!buyerInvoice && (a === "receive" || a === "submit-invoice") && (
            <>
              <p>
                <LocalizedText
                  text={
                    "请登记发票上的实际日期；有退石时，核对是否按供应商收妥退石当天开票，差异请记录于确认说明。"
                  }
                />
              </p>
              <Form.Item name="supplier" label={translateUi("供应商")} rules={[{ required: true }]}>
                <Select
                  options={Array.from(
                    new Map(
                      balances
                        .filter((x) => Number(x.remaining) > 0)
                        .map((x) => [
                          x.supplier_key || x.supplier,
                          {
                            value: String(x.supplier_key || x.supplier),
                            label:
                              supplierDisplay(x.supplier) +
                              (x.supplier_private ? " · " + String(x.delivery_number) : ""),
                          },
                        ]),
                    ).values(),
                  )}
                />
              </Form.Item>
              {field(
                "number",
                "供應商發票號",
                true,
                translateUi("填 Sales Invoice 的發票編號，例如 10002。明細中的 Memo No. 對應送貨單。"),
              )}
              {day("invoice_date", "發票日期（付款帳期起算日）")}
              {(!case01 || offline) && day("date", "實際收件日期")}
            </>
          )}
          {a === "transfer" && day("date", "帶廠交接日期")}
          {!buyerInvoice && (a === "register" || a === "submit-invoice") && (
            <>
              {!offline && field("invoice_date_reason", "發票早於收退確認時：日期差異依據", false)}
              {a === "register" && (
                <>
                  {field("number", "發票號（更換發票時可修改）")}
                  {day("invoice_date", "發票日期（更換後重新計算帳期）")}
                </>
              )}
              <Alert
                type="info"
                showIcon
                className="section-card"
                message={translateUi(
                  case01 ? "按 LF 收退貨表關聯留用量" : "按上石号及石房入仓号分摊留用量",
                )}
                description={translateUi(
                  case01
                    ? "選表後帶入未開票留用量、幣種及批准單價；請核對實際發票，分票時可修改本票數量。"
                    : "选取来源后带入批准单价；请按实际发票核对数量、币种及总额。可分多张发票，不得重复开票。",
                )}
              />
              {!buyerInvoice && field("currency", "幣種（與批准報價一致）")}
              <Form.List
                name="items"
                rules={[
                  {
                    validator: (_, v) =>
                      v?.length
                        ? Promise.resolve()
                        : Promise.reject(new Error(translateUiText("請新增發票石料明細"))),
                  },
                ]}
              >
                {(fields, { add, remove }, { errors }) => (
                  <>
                    {fields.map((f) => (
                      <Card
                        key={f.key}
                        size="small"
                        className="section-card"
                        title={translateValue(
                          translateUiText("發票石料 {value0}", { value0: f.name + 1 }),
                          translateUi,
                        )}
                        extra={
                          <Button danger onClick={() => remove(f.name)}>
                            <LocalizedText text={"移除"} />
                          </Button>
                        }
                      >
                        <Form.Item
                          name={[f.name, "source_key"]}
                          label={translateUi(
                            case01 ? "石房入仓号／石料" : "批次／上石号／石房入仓号／石料",
                          )}
                          rules={[{ required: true }]}
                        >
                          <Select
                            showSearch
                            optionFilterProp="label"
                            onChange={(key) => {
                              const source = sources.find((s) => `${s.batch_id}:${s.line_id}` === key);
                              if (source) {
                                form.setFieldValue(["items", f.name, "unit_price"], source.unit_price);
                                if (case01 || simple || offline)
                                  form.setFieldValue(["items", f.name, "quantity"], source.remaining);
                                if (!form.getFieldValue("currency") || buyerInvoice)
                                  form.setFieldValue("currency", source.currency);
                              }
                            }}
                            options={sources.map((s) => ({
                              value: `${s.batch_id}:${s.line_id}`,
                              label: translateUiText(
                                "{value0}／{value1} · 可開 {value2} {value3} · {value4} {value5}",
                                {
                                  value0: case01
                                    ? s.warehouse_number
                                    : `${s.stone_number}／${s.warehouse_number}`,
                                  value1: [
                                    s.stone_type,
                                    s.description,
                                    order.lines.find((l) => l.id === s.line_id)?.data?.style,
                                  ]
                                    .filter(Boolean)
                                    .join(" · "),
                                  value2: formatStoneQuantity(s.remaining),
                                  value3: s.unit,
                                  value4: s.unit_price,
                                  value5: s.currency,
                                },
                              ),
                            }))}
                          />
                        </Form.Item>
                        <Space wrap>
                          <Form.Item
                            name={[f.name, "quantity"]}
                            label={translateUi("本票数量")}
                            rules={[{ required: true }]}
                          >
                            <QuantityInput
                              unitPath={["items", f.name, "source_key"]}
                              resolveUnit={(key) =>
                                sources.find((s) => `${s.batch_id}:${s.line_id}` === key)?.unit
                              }
                              min={0}
                              stringMode
                            />
                          </Form.Item>
                          <Form.Item
                            name={[f.name, "unit_price"]}
                            label={translateUi("本票单价")}
                            rules={[{ required: true }]}
                          >
                            <InputNumber readOnly={buyerInvoice} min={0} stringMode />
                          </Form.Item>
                        </Space>
                      </Card>
                    ))}
                    <Form.ErrorList errors={errors} />
                    <Button onClick={() => add({})}>
                      <LocalizedText text={"新增发票石料"} />
                    </Button>
                  </>
                )}
              </Form.List>
              <Space wrap>
                <Form.Item
                  name="amount"
                  label={translateUi(buyerInvoice ? "發票總額（按石料計算，請核對紙本）" : "发票总额")}
                  rules={[{ required: true }]}
                >
                  <InputNumber min={0} stringMode />
                </Form.Item>
                <Form.Item
                  name="term_days"
                  label={translateUi("付款帐期（天）")}
                  rules={[{ required: true }]}
                  extra={
                    order.inquiry.external?.application?.data.reuse_room_checks
                      ? translateUiText("按本張發票實際約定填寫；到期日由發票日期計算。")
                      : translateUiText("鑽石180；寶石90–120；大陸晶石30–60")
                  }
                >
                  <InputNumber
                    min={1}
                    max={order.inquiry.external?.application?.data.reuse_room_checks ? 730 : 365}
                    precision={0}
                  />
                </Form.Item>
              </Space>
            </>
          )}
          {["verify", "hk-review"].includes(a) && (
            <>
              {a === "verify" && !!(r.data.issues as Dict[] | undefined)?.length && (
                <Form.Item name="invoice_date_confirmed" valuePropName="checked">
                  <Checkbox>
                    <LocalizedText text={"已核對發票早於收退確認的日期差異及依據"} />
                  </Checkbox>
                </Form.Item>
              )}
              <Form.Item name="decision" label={translateUi("核对结果")} rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: "APPROVED", label: translateUi("核对无误") },
                    { value: "RETURNED", label: translateUi("有差异，退回修正") },
                  ]}
                />
              </Form.Item>
              <Form.Item name="verified" valuePropName="checked">
                <Checkbox>
                  <LocalizedText
                    text={
                      case01
                        ? "已核對 LF 收退貨表、訂購表、供應商發票及價量幣種"
                        : "已核对入仓单、订购单、供应商发票及价量币种"
                    }
                  />
                </Checkbox>
              </Form.Item>
            </>
          )}
          {a === "hk-review" && day("date", "到廠現場核對日期")}
          {a === "correct-hk" && (
            <Form.Item name="invoice_id" label={translateUi("需更正的发票（文件补充可留空）")}>
              <Select
                allowClear
                options={order.inquiry
                  .billing!.records.filter((i) => i.status === "VERIFIED")
                  .map((i) => ({ value: i.id, label: show(i.data.number) }))}
              />
            </Form.Item>
          )}
          {(a === "close" || a === "finish-check") && (
            <Form.Item
              name="verified"
              valuePropName="checked"
              rules={[
                {
                  validator: (_, v) =>
                    v === true
                      ? Promise.resolve()
                      : Promise.reject(new Error(translateUiText("請確認文件齊備"))),
                },
              ]}
            >
              <Checkbox>
                <LocalizedText
                  text={
                    offline
                      ? "已覆核整張工單、實收退貨及發票，買手正式結單並歸檔"
                      : case01
                        ? "已核對收退貨、留用及結算資料，確認驗收結單"
                        : "已完成现场核对，确认关单"
                  }
                />
              </Checkbox>
            </Form.Item>
          )}
          {buyerInvoice && (
            <div className="buyer-invoice-fields">
              {field(
                "number",
                "供應商發票號",
                true,
                translateUi("填 Sales Invoice 的發票編號，例如 10002。明細中的 Memo No. 對應送貨單。"),
              )}
              {field("receipt_number", "紙本收據號（選填）", false)}
              {day("invoice_date", "發票日期")}
              <div className="invoice-allocation-scroll">
                <table className="invoice-allocation-table">
                  <caption>{translateUi("本票送货单")}</caption>
                  <thead>
                    <tr>
                      {["送货单", "石料", "待核数量", "单价", "本票数量", "明细小计"].map((label) => (
                        <th scope="col" key={label}>
                          {translateUi(label)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  {deliveryNotes(groupSources).map((rows) => (
                    <tbody key={rows[0].batch_id}>
                      {rows.map((s, index) => {
                        const key = sourceKey(s);
                        const quantity = allocations?.[key];
                        const note = translateUi("送货单 {number}", { number: show(s.delivery_number) });
                        const stone = [translateUi(s.stone_type), s.description]
                          .filter(Boolean)
                          .join(" · ");
                        const subtotal = invoiceTotal(
                          [{ ...s, quantity: String(quantity || 0) }],
                          precision,
                        );
                        return (
                          <tr key={key}>
                            {index === 0 && (
                              <th scope="rowgroup" rowSpan={rows.length}>
                                {note}
                              </th>
                            )}
                            <td>{stone}</td>
                            <td>
                              {s.remaining} {s.unit}
                            </td>
                            <td>
                              {s.unit_price}/{s.unit}
                            </td>
                            <td>
                              <Form.Item preserve={false} name={["allocations", key]} noStyle>
                                <InputNumber
                                  aria-label={[note, stone, translateUi("本票数量"), s.unit].join(" · ")}
                                  min={0}
                                  max={Number(s.remaining)}
                                  precision={4}
                                  stringMode
                                />
                              </Form.Item>
                            </td>
                            <td className="invoice-money">
                              {quantity == null || quantity === "" ? "—" : subtotal}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  ))}
                  <tfoot>
                    <tr>
                      <th colSpan={5} scope="row">
                        {translateUi("计算合计")} · {currentGroup?.currency}
                      </th>
                      <td className="invoice-money">{expected}</td>
                    </tr>
                    <tr>
                      <th colSpan={5} scope="row">
                        {translateUi("实际发票金额")} · {currentGroup?.currency}
                      </th>
                      <td>
                        <Form.Item
                          name="amount"
                          rules={[{ required: true, message: translateUi("请填写实际发票金额") }]}
                        >
                          <InputNumber aria-label={translateUi("实际发票金额")} min={0} stringMode />
                        </Form.Item>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              {showAdjustment && (
                <div className="invoice-adjustment" role="status">
                  <Tag color="orange">
                    {translateUi("按数量和单价计算为 {currency} {amount}，可按票面金额提交。", {
                      currency: currentGroup?.currency,
                      amount: expected,
                    })}
                  </Tag>
                </div>
              )}
            </div>
          )}
          <Form.Item
            name="remarks"
            label={translateUi(
              buyerInvoice
                ? "發票備註（選填）"
                : offline || ["request-invoice", "buyer-notify"].includes(a)
                  ? "確認說明（選填）"
                  : case01 && decision !== "RETURNED"
                    ? "備註（選填；退回或作廢必須填原因）"
                    : "确认说明／退回原因",
            )}
            rules={[
              {
                required:
                  !offline &&
                  !["request-invoice", "buyer-notify"].includes(a) &&
                  (!case01 || decision === "RETURNED"),
                whitespace: true,
              },
            ]}
          >
            <Input.TextArea rows={buyerInvoice ? 1 : 2} maxLength={4000} />
          </Form.Item>
          {buyerInvoice && (
            <Form.Item
              name="verified"
              label={translateUi("提交前核對")}
              required
              valuePropName="checked"
              rules={[
                {
                  validator: (_, v) =>
                    v === true
                      ? Promise.resolve()
                      : Promise.reject(new Error(translateUi("請先核對紙質發票"))),
                },
              ]}
            >
              <Checkbox>{translateUi("已核對發票號、石料型號／規格、數量、單價及總額")}</Checkbox>
            </Form.Item>
          )}
          <Space wrap>
            <Button intent={workflowIntent(a, decision)} type="primary" htmlType="submit" loading={busy}>
              {actionLabel(a)}
            </Button>
            <Button
              onClick={() =>
                void send("draft", { draft: form.getFieldsValue(true) }).catch(() => undefined)
              }
            >
              <LocalizedText text={"暂存草稿"} />
            </Button>
            {r.kind === "INQUIRY_INVOICE" && (
              <Button
                intent="delete"
                danger
                onClick={() =>
                  void form
                    .validateFields(["remarks"])
                    .then((v) => {
                      modal.confirm(
                        actionConfirmation(
                          {
                            centered: true,
                            title: translateUi("作废本张未确认发票？"),
                            content: translateUi("保留历史并释放本票分摊量；其他发票不受影响。"),
                            onOk: () => send("void", { remarks: v.remarks }),
                          },
                          "delete",
                        ),
                      );
                    })
                    .catch(() => undefined)
                }
              >
                <LocalizedText text={"作废本票"} />
              </Button>
            )}
          </Space>
        </Form>
      )}
      {r.can_recall_receipt && (
        <RecallActions>
          <Button
            loading={busy}
            onClick={() =>
              modal.confirm({
                title: translateUi("撤回收件並編輯？"),
                content: translateUi("撤回後暫停本票交接，修改完成須重新提交。"),
                onOk: () => send("recall-receipt"),
              })
            }
          >
            {translateUi("撤回並編輯收件")}
          </Button>
        </RecallActions>
      )}
    </>
  );
}

export function BillingDetails({
  r,
  byDelivery = false,
  precision = 2,
}: {
  r: BillingRecord;
  byDelivery?: boolean;
  precision?: number;
}) {
  const translateUi = useTranslation();

  const items = r.data.items as Dict[] | undefined;
  const transport =
    r.kind === "BUYER_SETTLEMENT"
      ? [...((r.data.history as Dict[]) || [])].reverse().find((h) => h.action === "confirm-papers")
      : undefined;
  const receipt = [...((r.data.history as Dict[]) || [])]
    .reverse()
    .find((h) => h.action === "receive" || h.action === "submit-invoice");
  return (
    <>
      {!!(r.data.pricing_quantities as Dict[] | undefined)?.length && (
        <HistoryDisclosure>
          <div>
            {(r.data.pricing_quantities as Dict[]).map((item) => (
              <p key={`${item.batch_id}:${item.line_id}`}>
                {translateUi(String(item.stone_type))} · {String(item.delivery_number)} ·{" "}
                {translateUi("實際計價數量")}：{String(item.quantity)} {String(item.unit)} ·{" "}
                {String(item.confirmed_name)} · {when(item.confirmed_at)}
              </p>
            ))}
          </div>
        </HistoryDisclosure>
      )}
      {!!r.data.number && (
        <p>
          <LocalizedText text={"发票："} />
          {show(r.data.number)}
          <LocalizedText text={" · 供应商："} />
          {show(r.data.invoice_supplier || supplierDisplay(r.data.supplier))}
          <LocalizedText text={" · 发票日期："} />
          {show(r.data.invoice_date)}
        </p>
      )}
      {!!r.data.received_date && (
        <p>
          {translateUi("實際收件日期")}：{show(r.data.received_date)}
        </p>
      )}
      {transport && (
        <p>
          {translateUi("報關／運送確認人")}：{show(transport.name)} · {when(transport.at)}
        </p>
      )}
      {receipt && (
        <p>
          {translateUi("提交人")}：{show(receipt.name)} · {when(receipt.at)}
        </p>
      )}
      {!!r.data.invoice_date_reason && (
        <Alert
          type="warning"
          showIcon
          message={translateUiText("發票日期早於收退確認")}
          description={String(r.data.invoice_date_reason)}
        />
      )}
      {!!r.data.receipt_number && (
        <p>
          {translateUi("紙本收據號")}：{show(r.data.receipt_number)}
        </p>
      )}
      {!!r.data.invoice_supplier && !r.data.paper_numbers_only && !r.data.due_date && (
        <p>
          {translateUi("紙本發票總金額")}：{show(r.data.amount)} {show(r.data.currency)}
        </p>
      )}
      {!!r.data.calculated_invoice_amount && (
        <p>
          {translateUi("计算合计")}：{String(r.data.currency)} {String(r.data.calculated_invoice_amount)}
        </p>
      )}
      {byDelivery && !!r.data.registration_remarks && (
        <p>
          {translateUi("发票备注（选填）")}：{String(r.data.registration_remarks)}
        </p>
      )}
      {!!r.data.due_date && (
        <p>
          <LocalizedText text={"总额 "} />
          {show(r.data.amount)} {show(r.data.currency)}
          <LocalizedText text={" · 付款帐期 "} />
          {show(r.data.term_days)}
          <LocalizedText text={" 天 · 参考到期日 "} />
          {show(r.data.due_date)}
          <LocalizedText text={"（非系统付款指令）"} />
        </p>
      )}
      {!!items?.length &&
        (byDelivery ? deliveryNotes(items) : [items]).map((rows) => (
          <div key={String(rows[0].batch_id)}>
            {byDelivery && (
              <strong>
                {translateUi("送货单 {number}", { number: show(rows[0].delivery_number) })}
              </strong>
            )}
            <Table
              pagination={false}
              rowKey={(i) => `${i.batch_id}:${i.line_id}`}
              scroll={{ x: 650 }}
              dataSource={rows}
              columns={[
                {
                  title: translateUi("上石号／石房入仓号"),
                  render: (_, i) => `${i.stone_number}／${i.warehouse_number}`,
                },
                {
                  title: translateUi("石料"),
                  dataIndex: "stone_type",
                  render: (value: string) => translateUi(value),
                },
                {
                  title: translateUi("开票量"),
                  render: (_, i) => <StoneQuantity value={i.quantity} unit={i.unit} />,
                },
                { title: translateUi("单价"), dataIndex: "unit_price" },
                { title: translateUi("币种"), dataIndex: "currency" },
                ...(byDelivery
                  ? [
                      {
                        title: translateUi("明细小计"),
                        render: (_: unknown, i: Dict) =>
                          i.unit_price
                            ? invoiceTotal(
                                [
                                  {
                                    batch_id: String(i.batch_id),
                                    line_id: String(i.line_id),
                                    unit: String(i.unit),
                                    unit_price: String(i.unit_price),
                                    quantity: String(i.quantity),
                                  },
                                ],
                                precision,
                              )
                            : "—",
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        ))}
    </>
  );
}
export function BillingHistory({ r }: { r: BillingRecord }) {
  const t = useTranslation();
  const labels: Record<string, string> = {
    remarks: "確認說明／退回原因",
    reference: "交接／核對參考",
    document_reference: "發票文件參考",
    correction_reference: "修正參考",
    notification_reference: "開票通知參考",
    registration_remarks: "登記說明",
    transfer_reference: "帶廠交接參考",
    number: "發票號",
    invoice_date: "發票日期",
    due_date: "參考付款到期日",
    amount: "發票總額",
    currency: "幣種",
    term_days: "付款帳期（天）",
    visit_date: "現場核對日期",
    transfer_date: "帶廠日期",
    revision: "發票版本",
  };
  return (
    <ol>
      {((r.data.history as Dict[]) || []).map((h, i) => (
        <li key={i}>
          <strong>{t(billingActions[String(h.action)] || "確認記錄")}</strong> · {show(h.name)} ·{" "}
          {when(h.at)}
          {!!(h.values as Dict)?.decision && (
            <p>
              <LocalizedText text={"核对结果："} />
              {(h.values as Dict).decision === "APPROVED"
                ? translateUiText("核對無誤")
                : translateUiText("退回修正")}
            </p>
          )}
          {Object.entries((h.values as Dict) || {})
            .filter(([k, v]) => v && labels[k])
            .map(([k, v]) => (
              <p key={k}>
                {t(labels[k])}：
                {k === "remarks" &&
                ["claim", "draft", "batch-save", "batch-submit", "batch-remove"].includes(
                  String(h.action),
                )
                  ? t(String(v))
                  : show(v)}
              </p>
            ))}
        </li>
      ))}
    </ol>
  );
}
export function BillingPaper({ order }: { order: InquiryOrder }) {
  const s = order.inquiry.billing;
  if (!s?.records.length) return null;
  return (
    <section className="billing-paper">
      <h2>
        <LocalizedText text={"七、发票核销与香港关单"} />
      </h2>
      {s.records.map((r) => (
        <section key={r.id} className="paper-internal-case">
          <h3>
            <LocalizedText text={r.label} /> {show(r.data.number || "")}
          </h3>
          <BillingDetails r={r} />
          <BillingHistory r={r} />
        </section>
      ))}
    </section>
  );
}
export function BillingStart({ order, reload }: { order: InquiryOrder; reload: () => Promise<void> }) {
  const t = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty);
  const candidates = order.inquiry.billing?.pricing_candidates || [];
  return (
    <Form
      layout="vertical"
      disabled={busy}
      initialValues={{
        pricing_quantities: candidates.map((x) => ({
          batch_id: x.batch_id,
          line_id: x.line_id,
          unit: x.unit,
          quantity: x.suggested_quantity,
        })),
      }}
      onValuesChange={() => setDirty(true)}
      onFinish={async (values) => {
        setBusy(true);
        setError("");
        try {
          await api.post(
            `/work-inquiries/${order.id}/billing-initialize`,
            { expected_version: order.version, ...values },
            { headers: { "Idempotency-Key": newKey() } },
          );
          setDirty(false);
          await reload();
        } catch (e) {
          setError(errorMessage(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Alert
        className="section-card"
        type="info"
        showIcon
        message={t("開票前確認實際計價數量及單位")}
        description={t(
          "全數留用可帶入實收重量；部分退石須填實際留用重量，不按粒數比例換算。計價單位沿用批准報價。",
        )}
      />
      {error && <SubmissionError type="error" showIcon message={error} />}
      {candidates.map((item, index) => (
        <Card
          size="small"
          className="section-card"
          key={`${item.batch_id}:${item.line_id}`}
          title={`${t(item.stone_type)} · ${item.delivery_number}`}
        >
          <p>
            {t("實際留用量")}：{item.receipt_retained} {item.receipt_unit} · {t("實收重量")}：
            {item.weight ?? "—"} {item.receipt_weight_unit}
          </p>
          <Form.Item name={["pricing_quantities", index, "batch_id"]} hidden>
            <Input />
          </Form.Item>
          <Form.Item name={["pricing_quantities", index, "line_id"]} hidden>
            <Input />
          </Form.Item>
          <Space wrap align="start">
            <Form.Item
              name={["pricing_quantities", index, "quantity"]}
              label={t("實際計價數量")}
              rules={[{ required: true, message: t("請填寫實際計價數量") }]}
            >
              <InputNumber
                aria-label={t("實際計價數量")}
                stringMode
                precision={4}
                min={Number(item.receipt_retained) > 0 ? 0.0001 : 0}
                disabled={!item.pricing_required || busy}
              />
            </Form.Item>
            <Form.Item name={["pricing_quantities", index, "unit"]} label={t("計價單位")}>
              <Input readOnly aria-label={t("計價單位")} style={{ width: 100 }} />
            </Form.Item>
          </Space>
          {item.pricing_required && item.suggested_quantity == null && (
            <p className="muted">{t("請按實際留用石料填寫計價數量，不可用粒數推算重量。")}</p>
          )}
        </Card>
      ))}
      <Form.Item
        name="pricing_confirmed"
        valuePropName="checked"
        rules={[
          {
            validator: (_, v) =>
              v ? Promise.resolve() : Promise.reject(new Error(t("請確認實際計價數量及單位"))),
          },
        ]}
      >
        <Checkbox>{t("已核對各批次實際計價數量及單位")}</Checkbox>
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>
        {t("確認並開始開票流程")}
      </Button>
    </Form>
  );
}
export default function InquiryBilling({
  order: baseOrder,
  reload,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
}) {
  const [params] = useSearchParams();
  const claimedBuyer = baseOrder.inquiry.billing?.records.find(
    (r) => r.kind === "BUYER_SETTLEMENT" && r.action === "submit-invoice" && r.can_edit,
  );
  const target = params.get("target") || claimedBuyer?.id;
  const taskMode = !!target && !!params.get("action")?.startsWith("billing_");
  const canView =
    (taskMode || !!claimedBuyer) &&
    baseOrder.inquiry.billing?.records.some(
      (r) =>
        r.id === target &&
        !["OWNER_REVIEW", "BUYER_FINAL"].includes(r.status) &&
        r.can_edit &&
        ["submit-invoice", "verify", "finish-check"].includes(r.action || ""),
    );
  const scopeKey = canView
    ? `${baseOrder.id}:${target}:${(baseOrder.inquiry.billing?.records.find((r) => r.id === target)?.data.claim as Dict)?.token}`
    : "";
  const [privateView, setPrivateView] = useState<{ key: string; billing: BillingState } | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (scopeKey)
      void api
        .get<{ data: { billing: BillingState } }>(
          `/work-inquiries/${baseOrder.id}/invoice-task/${target}`,
        )
        .then((response) => {
          if (!cancelled) setPrivateView({ key: scopeKey, billing: response.data.data.billing });
        })
        .catch(() => {
          if (!cancelled) setPrivateView(null);
        });
    return () => {
      cancelled = true;
    };
  }, [scopeKey, baseOrder.id, baseOrder.version, target]);
  const scopedOrder =
    privateView?.key === scopeKey && scopeKey
      ? { ...baseOrder, inquiry: { ...baseOrder.inquiry, billing: privateView.billing } }
      : baseOrder;
  const verifiedIds =
    baseOrder.inquiry.billing?.workflow === "BUYER_OFFLINE"
      ? baseOrder.inquiry.billing.records
          .filter((r) => r.kind === "INQUIRY_INVOICE" && r.status === "VERIFIED")
          .map((r) => r.id)
          .join(",")
      : "";
  const [myInvoices, setMyInvoices] = useState<{ orderId: string; data: Record<string, Dict> }>();
  useEffect(() => {
    if (!verifiedIds) return;
    let active = true;
    api
      .get<{ data: { billing: Record<string, Dict> } }>(
        `/work-inquiries/${baseOrder.id}/my-verified-invoices`,
      )
      .then((response) => {
        if (active) setMyInvoices({ orderId: baseOrder.id, data: response.data.data.billing });
      })
      .catch(() => {
        if (active) setMyInvoices(undefined);
      });
    return () => {
      active = false;
    };
  }, [baseOrder.id, verifiedIds]);
  function formOrder(record: BillingRecord) {
    const view = record.id === target ? scopedOrder : baseOrder;
    if (record.kind !== "BUYER_SETTLEMENT" || myInvoices?.orderId !== view.id) return view;
    const billing = view.inquiry.billing!;
    return {
      ...view,
      inquiry: {
        ...view.inquiry,
        billing: {
          ...billing,
          records: billing.records.map((i) =>
            myInvoices.data[i.id] ? { ...i, data: { ...i.data, ...myInvoices.data[i.id] } } : i,
          ),
        },
      },
    };
  }
  const order = claimedBuyer ? baseOrder : scopedOrder;
  const translateUi = useTranslation();
  const simple = order.inquiry.billing?.workflow === "TWO_PERSON";
  const case01 =
    order.inquiry.billing?.workflow !== "BUYER_OFFLINE" &&
    !simple &&
    order.inquiry.external?.application?.data.reuse_room_checks === true;
  const [batchDirty, setBatchDirty] = useState(false);

  const [ackBusy, setAckBusy] = useState(false);
  const [ackError, setAckError] = useState("");
  const s = order.inquiry.billing;
  if (!s) return null;
  const closedRecord = s.records.find((r) => r.kind === "INQUIRY_BILLING" && r.status === "CLOSED");
  async function acknowledge() {
    setAckBusy(true);
    setAckError("");
    try {
      await api.post(
        "/work-inquiries/" + order.id + "/billing-acknowledge",
        { confirmed: true, expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      await reload();
    } catch (error) {
      setAckError(errorMessage(error));
    } finally {
      setAckBusy(false);
    }
  }
  const buyerFinalReview =
    s.workflow === "BUYER_OFFLINE"
      ? s.records.find(
          (r) => ["OWNER_REVIEW", "BUYER_FINAL"].includes(r.status) && (r.can_edit || r.can_start),
        )
      : undefined;
  const printSummary = (
    <Button
      type="primary"
      onClick={() =>
        window.open(
          `/api/v1/work-inquiries/${order.id}/procurement-summary.html?paper=1`,
          "_blank",
          "noopener",
        )
      }
    >
      {translateUi(s.complete ? "重新打印結算匯總" : "打印結算匯總")}
    </Button>
  );
  const reference = (
    <>
      {!buyerFinalReview && !taskMode && s.balances.some((x) => x.supplier_private) && (
        <Alert
          className="section-card"
          type="info"
          showIcon
          message={translateUi(
            "此處隱藏老闆指定供應商的名稱及價格；核票人請從「我的待辦」進入並認領發票。",
          )}
        />
      )}

      {s.can_initialize && <BillingStart key={order.version} order={order} reload={reload} />}
      {!!s.records.length && (
        <>
          <Alert
            className="section-card"
            type={s.complete ? "success" : "info"}
            showIcon
            message={translateValue(
              s.complete
                ? "工單已辦結歸檔，可列印結算單"
                : s.workflow === "BUYER_OFFLINE"
                  ? "買手核對全部發票後正式結單，系統會通知發起人。"
                  : simple
                    ? "收票员 登記，核票员 核對；全部發票及留用量齊備後自動關單。"
                    : case01
                      ? "按 LF 收退貨表的留用量登記發票，由發起人核對及結單。"
                      : "按已核銷留用量開票；完成工廠及香港核對後關單",
              translateUi,
            )}
          />
          <Table
            rowKey={(r) => `${r.batch_id}:${r.line_id}`}
            pagination={false}
            scroll={{ x: 700 }}
            dataSource={s.balances}
            columns={[
              {
                title: translateUi("供应商／石料"),
                render: (_, r) => `${supplierDisplay(r.supplier)}／${translateUi(r.stone_type)}`,
              },
              {
                title: translateUi(case01 ? "石房入仓号" : "上石号／石房入仓号"),
                render: (_, r) =>
                  case01 ? r.warehouse_number : `${r.stone_number}／${r.warehouse_number}`,
              },
              {
                title: translateUi("留用量"),
                render: (_, r) => <StoneQuantity value={r.retained} unit={r.unit} />,
              },
              {
                title: translateUi("尚未分摊开票量"),
                dataIndex: "remaining",
                render: (value: unknown) => formatStoneQuantity(value),
              },
            ]}
          />
        </>
      )}
      {s.can_batch_edit && (
        <InvoiceBatch
          key={`${order.id}:${order.version}`}
          order={order}
          reload={reload}
          onDirty={setBatchDirty}
        />
      )}
      {s.can_batch_edit &&
        (batchDirty ||
          s.records.some((r) => r.kind === "INQUIRY_BILLING" && r.data.invoice_batch_draft)) && (
          <Alert
            type="info"
            showIcon
            message={translateUi("发票列表有未提交的变更，请先核对并提交，再验收结单。")}
          />
        )}
      {prioritizeTasks(s.records, params.get("target"))
        .filter(
          (r) =>
            !(
              s.workflow === "BUYER_OFFLINE" &&
              r.kind === "INQUIRY_INVOICE" &&
              r.status === "VERIFIED" &&
              s.records.some((b) => b.kind === "BUYER_SETTLEMENT" && b.packet_id === r.packet_id)
            ),
        )
        .map((r) =>
          s.workflow === "BUYER_OFFLINE" && r.kind === "INQUIRY_INVOICE" && r.status === "VERIFIED" ? (
            <div key={r.id} id={`billing-resource-${r.id}`}>
              <DetailsCollapse
                defaultActiveKey={r.id === target ? [r.id] : []}
                className="inquiry-draft-preview delivery-progress delivery-progress-complete"
                items={[
                  {
                    key: r.id,
                    label: (
                      <>
                        <Tag color="green">{translateUi("已核对发票")}</Tag>
                        {[
                          supplierDisplay(r.data.supplier),
                          r.data.number,
                          r.data.currency,
                          r.data.amount,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </>
                    ),
                    children: (
                      <>
                        <BillingDetails r={r} byDelivery />
                        <HistoryDisclosure>
                          <BillingHistory r={r} />
                        </HistoryDisclosure>
                      </>
                    ),
                  },
                ]}
              />
            </div>
          ) : (
            <WorkRecord
              key={r.id}
              active={r.can_start || r.can_edit || r.id === params.get("target")}
              title={translateUi("发票／关单 {number} · {status}", {
                number: show(r.data.number || ""),
                status: translateUi(r.label),
              })}
            >
              <Card
                key={r.id}
                id={`billing-resource-${r.id}`}
                size="small"
                className="section-card"
                title={
                  r.data.number
                    ? translateUi("发票 {number}", { number: r.data.number })
                    : translateUi("开票与关单进度")
                }
                extra={
                  <Tag
                    color={
                      r.status === "RETURNED" || r.status === "HK_REWORK"
                        ? "orange"
                        : r.status === "CLOSED" || r.status === "VERIFIED"
                          ? "green"
                          : "blue"
                    }
                  >
                    {r.label}
                  </Tag>
                }
              >
                <BillingDetails r={r} />
                {r.id !== buyerFinalReview?.id &&
                  (!s.can_batch_edit ||
                    (r.action === "close" && !batchDirty && !r.data.invoice_batch_draft)) && (
                    <BillingForm
                      key={`${r.id}:${Boolean(scopeKey && privateView?.key === scopeKey)}`}
                      order={formOrder(r)}
                      r={
                        r.id === target
                          ? scopedOrder.inquiry.billing!.records.find((row) => row.id === r.id) || r
                          : r
                      }
                      reload={reload}
                    />
                  )}
                <HistoryDisclosure>
                  <BillingHistory r={r} />
                </HistoryDisclosure>
              </Card>
            </WorkRecord>
          ),
        )}
    </>
  );
  return (
    <Card
      title={translateUi(
        s.workflow === "BUYER_OFFLINE"
          ? "買手核票及結單"
          : simple
            ? "發票登記及核對"
            : case01
              ? "發票結算及發起人驗收結單"
              : "发票、现场核对及关单",
      )}
      className="section-card billing-workspace"
    >
      {s.can_acknowledge && (
        <div className="section-card">
          <Checkbox
            checked={!!closedRecord?.data.acknowledged_at}
            disabled={ackBusy || !!closedRecord?.data.acknowledged_at}
            onChange={(e) => {
              if (e.target.checked) void acknowledge();
            }}
          >
            {translateUi("我已知悉買手完成結單")}
          </Checkbox>
          {ackError && <SubmissionError type="error" message={ackError} />}
        </div>
      )}
      {(buyerFinalReview || s.complete) && <div className="section-card">{printSummary}</div>}
      {buyerFinalReview && <BillingForm order={order} r={buyerFinalReview} reload={reload} />}
      {buyerFinalReview ? (
        <DetailsCollapse
          className="inquiry-draft-preview"
          items={[
            { key: "billing-history", label: translateUi("查看發票及交接紀錄"), children: reference },
          ]}
        />
      ) : (
        reference
      )}
    </Card>
  );
}
