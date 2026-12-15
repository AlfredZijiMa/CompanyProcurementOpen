import { DetailsCollapse } from "../../components/DetailsDisclosure";
import { RecallQuotation } from "./SimpleQuotation";
import RecallActions from "./RecallActions";
import { supplierDisplay } from "./supplierDisplay";
import ApprovalSupplierLines, {
  supplierSelectionRequired,
  defaultSupplierSelections,
  selectionsComplete,
  addApprovalQuote,
  addedSupplierQuotes,
  removeApprovalQuote,
  removedSupplierQuotes,
} from "./ApprovalSupplierLines";
import { stoneSummary } from "./stoneSummary";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatDate } from "../../utils/dateFormat";
import SubmissionError from "../../components/SubmissionError";
import StoneQuantity from "./StoneQuantity";
import { FactoryPriceSummary } from "./FactoryPrice";
import { SubmissionReview, useSubmissionReview } from "./SubmissionReview";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button, actionConfirmation, workflowIntent } from "../../components/ActionButton";
import { useState, useRef } from "react";
import { Alert, App, Card, Form, Input, Select, Space, Steps, Table } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { api, errorMessage } from "../../api/client";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { newKey } from "./domain";
import type { Dict, Row } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import { claimTime } from "./InquiryRoomTask";

export interface ApprovalDocument extends Row {
  is_current: boolean;
  can_start: boolean;
  can_decide: boolean;
  can_remind: boolean;
  can_recall?: boolean;
}
export interface ApprovalPacket {
  revision_notice?: { document_number: string; reason: string } | null;
  stage_labels?: Record<string, string>;
  legacy_sequence?: boolean;
  submit_drafts?: Record<string, Dict>;
  id: string;
  revision: number;
  assignee: string;
  status: string;
  documents: ApprovalDocument[];
  preview?: ApprovalDocument | null;
  can_submit_a: boolean;
  can_submit_b: boolean;
  can_revise: boolean;
}
export interface ApprovalState {
  supplier_names?: string[];
  packets: ApprovalPacket[];
  can_view_documents: boolean;
  purchase_authorized: boolean;
}
export const approvalLabels: Record<string, string> = {
  A_READY: "待送審批主管預審",
  A_PENDING: "審批主管預審中",
  B_READY: "待老闆審批確認",
  B_PENDING: "老闆審批確認中",
  RETURNED: "退回買手修訂",
  APPROVED: "兩級同版已批准",
};
export function approvalPacketLabel(p: ApprovalPacket) {
  const legacyLabels: Record<string, string> = {
    A_READY: "待送老闆預審",
    A_PENDING: "老闆預審中",
    B_READY: "老闆已批准，待送審批主管預審",
    B_PENDING: "審批主管審批中",
  };
  return (
    (p.legacy_sequence ? legacyLabels[p.status] : undefined) || approvalLabels[p.status] || p.status
  );
}
const show = (v: unknown) => (v === undefined || v === null || v === "" ? "—" : formatDate(v));
export function approvalStep(p: ApprovalPacket) {
  return (
    (
      {
        A_READY: 0,
        A_PENDING: 1,
        B_READY: 2,
        B_PENDING: p.legacy_sequence ? 3 : 2,
        APPROVED: p.legacy_sequence ? 4 : 3,
        RETURNED: p.documents.some((d) => d.is_current && d.data.stage === "B")
          ? p.legacy_sequence
            ? 3
            : 2
          : 1,
      } as Record<string, number>
    )[p.status] || 0
  );
}
export function canHandleApproval(s?: ApprovalState) {
  return !!s?.packets.some(
    (p) =>
      p.can_submit_a ||
      p.can_submit_b ||
      p.can_revise ||
      p.documents.some((d) => d.can_start || d.can_decide || d.can_recall),
  );
}

/** Only immutable submitted values. No actions or inputs on the printable form. */
export function ApprovalDocumentPaper({
  document: d,
  prices = true,
}: {
  document: ApprovalDocument;
  prices?: boolean;
}) {
  const translateUi = useTranslation();

  const snap = d.data.snapshot as
    | {
        lines: {
          item: { id: string; stone_type: string; description: string; unit: string; data: Dict };
          quantity: string;
          choice: Dict;
        }[];
      }
    | undefined;
  return (
    <section
      className="paper-internal-case approval-document-paper"
      aria-label={show(d.data.document_title)}
    >
      <h3>{translateUi(show(d.data.document_title))}</h3>
      <p>
        <LocalizedText text={"文件编号："} />
        {show(d.data.document_number)}
        <LocalizedText text={" · 第 "} />
        {show(d.data.revision)}
        <LocalizedText text={" 版 · "} />
        {translateUi(d.is_current ? "目前版本" : "歷史版本（不可作本版授權）")}
      </p>
      {prices && snap && (
        <Table
          size="small"
          rowKey={(r) => r.item.id}
          pagination={false}
          scroll={{ x: 900 }}
          dataSource={snap.lines}
          columns={[
            {
              title: translateUi("客名／柯打／款号"),
              render: (_, r) => (
                <>
                  {show(r.item.data.customer)}
                  <br />
                  {show(r.item.data.order_reference)}
                  <br />
                  {show(r.item.data.style)}
                </>
              ),
            },
            {
              title: translateUi("石种／规格／品质"),
              render: (_, r) => (
                <>
                  <strong
                    className="stone-summary"
                    title={stoneSummary({ ...r.item, quantity: r.quantity })}
                  >
                    {stoneSummary({ ...r.item, quantity: r.quantity })}
                  </strong>
                  <p>{r.item.description}</p>
                  <p>
                    {["shape", "size", "grade", "specification"]
                      .map((k) => show(r.item.data[k]))
                      .join("／")}
                  </p>
                </>
              ),
            },
            {
              title: translateUi("外购数量"),
              render: (_, r) => <StoneQuantity value={r.quantity} unit={r.item.unit} />,
            },
            {
              title: translateUi("供应商／买价"),
              render: (_, r) => {
                const quote = (r.choice.quote_snapshot as Row).data;
                return quote.supplier_private ? (
                  <LocalizedText text="老闆已指定供應商" />
                ) : (
                  <>
                    {show(supplierDisplay(quote.supplier_name))}
                    <p>
                      {show(quote.price)} {show(quote.currency)}／{show(quote.unit || r.item.unit)}
                    </p>
                  </>
                );
              },
            },
            {
              title: translateUi("卖价／厂价"),
              render: (_, r) => {
                const choice = r.choice;
                const sale = (choice.sales_snapshot as Row | undefined)?.data || {};
                const quote = (choice.quote_snapshot as Row).data;
                return (
                  <>
                    {translateUi("卖价")} {show(sale.price)} {show(sale.currency)}／{show(sale.unit)}
                    <div>
                      {translateUi("厂价")}{" "}
                      {d.status === "DRAFT" ? (
                        <FactoryPriceSummary
                          choice={{ ...choice, factory_unit: choice.factory_unit || r.item.unit }}
                        />
                      ) : (
                        <>
                          {show(choice.factory_price)} {show(choice.factory_currency)}／
                          {show(choice.factory_unit || r.item.unit)}
                          {choice.factory_price_source !== "MANUAL" &&
                            !choice.factory_price_adjusted &&
                            !quote.supplier_private && (
                              <>
                                <br />
                                <small>
                                  {translateUi("买价")} {show(quote.price)} ÷{" "}
                                  {show(choice.coefficient || "0.85")}
                                </small>
                              </>
                            )}
                        </>
                      )}
                    </div>
                  </>
                );
              },
            },
            ...(!snap.lines.every((r) => r.choice.simple_quotation)
              ? [
                  {
                    title: translateUi("选商／品质说明"),
                    render: (_: unknown, r: (typeof snap.lines)[number]) => (
                      <>
                        {show(r.choice.quality_assessment)}
                        <p>{show(r.choice.selection_reason)}</p>
                        <p>{show(r.choice.few_quote_reason)}</p>
                        <p>{show(r.choice.comparison_basis)}</p>
                      </>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
      <p>
        <LocalizedText text={"提交人："} />
        {d.data.submitted_name === translateUiText("尚未提交")
          ? translateUi("尚未提交")
          : show(d.data.submitted_name)}{" "}
        · {d.data.submitted_at ? claimTime(String(d.data.submitted_at)) : translateUi("尚未提交")}
      </p>
      {prices && (
        <p>
          <LocalizedText text={"確認說明"} />: {show(d.data.remarks)}
          {!!d.data.reference && (
            <>
              <br />
              <LocalizedText text={"送交邮件参考："} />
              {show(d.data.reference)}
            </>
          )}
        </p>
      )}
      <p>
        <strong>
          {translateUi(
            d.status === "APPROVED"
              ? "整張批准"
              : d.status === "RETURNED"
                ? "整張退回"
                : d.status === "WITHDRAWN"
                  ? "送審已撤回"
                  : d.status === "DRAFT"
                    ? "尚未送審"
                    : "待具名審批",
          )}
        </strong>{" "}
        ·{" "}
        {d.data.decision_name
          ? show(d.data.decision_name)
          : d.data.approver_name === translateUiText("送審時按本工單具名配置派發")
            ? translateUi("送審時按本工單具名配置派發")
            : show(d.data.approver_name)}{" "}
        · {d.data.decision_at ? claimTime(String(d.data.decision_at)) : translateUi("尚未確認")}
      </p>
      {prices && !!d.data.decision_at && (
        <p>
          <LocalizedText text={"审批意见："} />
          {show(d.data.decision_remarks)}
          <br />
          <LocalizedText text={"回复邮件参考："} />
          {show(d.data.decision_reference)}
        </p>
      )}
    </section>
  );
}

export function ApprovalPaper({ order }: { order: InquiryOrder }) {
  const translateUi = useTranslation();

  const s = order.inquiry.approval;
  if (!s?.packets.some((p) => p.documents.length || p.preview)) return null;
  return (
    <section className="approval-paper" aria-label={translateUi("工单申请表两级审批留痕")}>
      <h2 className="purchase-paper-section">
        <LocalizedText text={"五、两级审批记录"} />
      </h2>
      <p>
        {s.purchase_authorized
          ? translateUiText("全部訂購子單 兩級同版本已批准，取得採購授權；購買及交收記錄見第六部分。")
          : translateUiText("尚未全部取得 兩級同版本批准，不得正式購買。")}
      </p>
      {s.packets.map((p) => (
        <section key={p.id}>
          <h3>
            {p.assignee} · {translateUi(approvalPacketLabel(p))}
          </h3>
          {p.documents.map((d) => (
            <ApprovalDocumentPaper key={d.id} document={d} prices={s.can_view_documents} />
          ))}
          {p.preview && (
            <>
              <p>
                <LocalizedText text={"以下为待送交预览，尚未提交或批准。"} />
              </p>
              <ApprovalDocumentPaper document={p.preview} />
            </>
          )}
        </section>
      ))}
    </section>
  );
}

function ApprovalAction({
  order,
  reload,
  packet,
  action,
  title,
  stage,
  document,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
  packet: ApprovalPacket;
  action: string;
  title: string;
  stage?: string;
  document?: ApprovalDocument;
}) {
  const translateUi = useTranslation();

  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const { modal, message } = App.useApp();
  useUnsavedChanges(dirty);
  const review = useSubmissionReview(order, action, { packet_id: packet.id, stage }, reload);
  const decision = Form.useWatch("decision", form);
  const [selections, setSelections] = useState<Record<string, string>>(() =>
    document ? defaultSupplierSelections(document) : {},
  );
  const [editedDocument, setEditedDocument] = useState(document);
  const needsSuppliers =
    action === "approval-decision" && !!document && supplierSelectionRequired(document);
  const detailed = [
    "approval-submit",
    "approval-decision",
    "approval-revise",
    "approval-recall",
  ].includes(action);
  const confirm = (values: Dict) => {
    if (needsSuppliers && values.decision === "APPROVED") {
      if (!selectionsComplete(editedDocument!, selections)) {
        setError(translateUi("請為每項石料選定一家供應商後再批准"));
        return;
      }
      values = {
        ...values,
        supplier_selections: selections,
        new_supplier_quotes: addedSupplierQuotes(editedDocument!),
        removed_supplier_quotes: removedSupplierQuotes(editedDocument!),
      };
    }
    const dialog = modal.confirm(
      actionConfirmation(
        {
          centered: true,
          title,
          content:
            action === "approval-decision"
              ? "以本人身份確認整張訂購子單；結果、意見與本版資料會留痕。退回後須重新送審批主管預審。"
              : action === "approval-submit"
                ? "系統將保存本版文件並派發給指定審批人確認。"
                : action === "approval-revise"
                  ? "原文件保留為歷史，新版本須重新核價、回交並完成 兩級 審批。"
                  : action === "approval-recall"
                    ? "僅審批人尚未開始才可撤回；原文件保留歷史，待辦取消。"
                    : "確認開始後，僅本人可處理此文件，處理資格有效24小時。",
          okText: translateUi("确认提交"),
          cancelText: translateUi("返回检查"),
          onOk: async () => {
            setBusy(true);
            setError("");
            try {
              await api.post(
                `/work-inquiries/${order.id}/${action}`,
                {
                  ...values,
                  packet_id: packet.id,
                  stage,
                  claim_token: action === "approval-decision" ? document?.data.claim_token : undefined,
                  expected_version: order.version,
                },
                { headers: { "Idempotency-Key": newKey() } },
              );
              setDirty(false);
              await reload();
              void message.success(translateUi("已保存審批記錄並更新工單進度。"));
              window.dispatchEvent(new Event("notifications-updated"));
            } catch (e) {
              setError(errorMessage(e));
              dialog.update({
                content: (
                  <Alert
                    type="error"
                    showIcon
                    role="alert"
                    message={translateUi("操作未完成")}
                    description={errorMessage(e)}
                  />
                ),
              });
              throw e;
            } finally {
              setBusy(false);
            }
          },
        },
        workflowIntent(action, values.decision),
      ),
    );
  };
  const reviewSubmitting = useRef(false);
  async function submitReviewed() {
    if (reviewSubmitting.current) return;
    reviewSubmitting.current = true;
    setBusy(true);
    setError("");
    try {
      await api.post(
        `/work-inquiries/${order.id}/approval-submit`,
        { ...review.values, expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      await reload();
      window.dispatchEvent(new Event("notifications-updated"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      reviewSubmitting.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      {review.error && <SubmissionError showIcon type="error" message={translateUi(review.error)} />}
      {action === "approval-submit" && review.visible && review.values && (
        <SubmissionReview
          order={order}
          values={review.values}
          title={title}
          busy={busy}
          onEdit={() => {
            form.setFieldsValue(review.values);
            review.edit();
          }}
          onSubmit={() => void submitReviewed()}
        >
          {packet.preview && <ApprovalDocumentPaper document={packet.preview} />}
          {error && <SubmissionError showIcon type="error" message={translateUi(error)} />}
        </SubmissionReview>
      )}
      <div hidden={action === "approval-submit" && review.visible}>
        <Form
          name={`approval-${action}-${packet.id}-${stage || ""}`}
          form={form}
          initialValues={
            review.values ||
            (action === "approval-submit" && stage ? packet.submit_drafts?.[stage] : undefined)
          }
          layout="vertical"
          disabled={busy || review.busy}
          onValuesChange={() => setDirty(true)}
          onFinish={(v) =>
            action === "approval-submit"
              ? void review.save(v).then((ok) => {
                  if (ok) setDirty(false);
                })
              : confirm(v)
          }
        >
          {error && (
            <SubmissionError
              role="alert"
              type="error"
              showIcon
              message={translateValue(error, translateUi)}
            />
          )}
          {needsSuppliers && (
            <ApprovalSupplierLines
              pricing={order.inquiry?.quotation?.packets.find((p) => p.id === packet.id)?.pricing}
              supplierNames={order.inquiry.approval?.supplier_names || []}
              document={editedDocument!}
              onRemove={
                stage === "B"
                  ? (lineId, quoteId) => {
                      setEditedDocument((d) => removeApprovalQuote(d!, lineId, quoteId));
                      setSelections((s) => (s[lineId] === quoteId ? { ...s, [lineId]: "" } : s));
                      setDirty(true);
                    }
                  : undefined
              }
              onAdd={
                stage === "B"
                  ? (lineId, quote) => {
                      setEditedDocument((d) => addApprovalQuote(d!, lineId, quote));
                      setSelections((s) => ({ ...s, [lineId]: quote.id }));
                      setDirty(true);
                    }
                  : undefined
              }
              selections={selections}
              disabled={busy}
              onSelect={(lineId, quoteId) => {
                setSelections((s) => ({ ...s, [lineId]: quoteId }));
                setDirty(true);
              }}
            />
          )}
          {action === "approval-decision" && (
            <Form.Item
              name="decision"
              label={translateUi("整张订购子单的审批结果")}
              rules={[{ required: true, message: translateUi("请选择批准或退回") }]}
            >
              <Select
                options={[
                  { value: "APPROVED", label: translateUi("批准整张子单") },
                  { value: "RETURNED", label: translateUi("退回买手修订") },
                ]}
              />
            </Form.Item>
          )}
          {detailed && (
            <>
              <Form.Item
                name="remarks"
                label={translateValue(
                  action === "approval-revise"
                    ? "修訂原因"
                    : action === "approval-recall"
                      ? "撤回原因"
                      : action === "approval-submit"
                        ? "確認說明"
                        : "確認說明／退回原因",
                  translateUi,
                )}
                rules={
                  action === "approval-submit"
                    ? []
                    : [
                        {
                          required: true,
                          whitespace: true,
                          message: translateUi("请填写确认说明或原因"),
                        },
                      ]
                }
              >
                <Input.TextArea rows={2} maxLength={4000} />
              </Form.Item>
              {action === "approval-decision" && (
                <Form.Item
                  name="reference"
                  label={translateValue("回覆郵件參考（日期、主旨或郵件編號）", translateUi)}
                  rules={[{ required: true, whitespace: true, message: translateUi("请填写邮件参考") }]}
                >
                  <Input maxLength={500} />
                </Form.Item>
              )}
            </>
          )}
          <Button
            intent={action === "approval-submit" ? "save" : workflowIntent(action, decision)}
            type="primary"
            danger={["approval-revise", "approval-recall"].includes(action)}
            htmlType="submit"
            loading={busy || review.busy}
          >
            {action === "approval-submit"
              ? translateUi("保存并预览")
              : action === "approval-decision" && decision === "RETURNED"
                ? translateUi("退回买手修订")
                : title}
          </Button>
        </Form>
      </div>
    </>
  );
}

function PreliminarySubmission({
  order,
  packet,
  reload,
}: {
  order: InquiryOrder;
  packet: ApprovalPacket;
  reload: () => Promise<void>;
}) {
  const t = useTranslation(),
    { message } = App.useApp();
  const [form] = Form.useForm(),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false),
    context = { packet_id: packet.id, stage: "A" };
  const draft = useSubmissionReview(order, "approval-submit", context, reload);
  useUnsavedChanges(dirty);
  async function persist(submit: boolean) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const values = {
      remarks: form.getFieldValue("remarks") || "",
      reference: form.getFieldValue("reference") || "",
    };
    try {
      if (submit) {
        await api.post(
          "/work-inquiries/" + order.id + "/approval-submit",
          { ...context, ...values, expected_version: order.version },
          { headers: { "Idempotency-Key": newKey() } },
        );
        setDirty(false);
        await reload();
        window.dispatchEvent(new Event("notifications-updated"));
      } else if (await draft.save(values)) {
        setDirty(false);
        void message.success(t("已保存"));
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Form
      form={form}
      layout="vertical"
      disabled={busy}
      initialValues={draft.values || packet.submit_drafts?.A}
      onValuesChange={() => setDirty(true)}
      onFinish={() => void persist(true)}
    >
      {(error || draft.error) && (
        <SubmissionError showIcon type="error" message={t(error || draft.error)} />
      )}
      <Form.Item name="reference" label={t("送交邮件参考：")}>
        <Input maxLength={500} />
      </Form.Item>
      <Form.Item name="remarks" label={t("确认说明（选填）")}>
        <Input.TextArea rows={2} maxLength={4000} />
      </Form.Item>
      <Space>
        <Button intent="save" htmlType="button" onClick={() => void persist(false)}>
          {t("保存")}
        </Button>
        <Button intent="submit" type="primary" htmlType="submit">
          {t("提交审批主管预审")}
        </Button>
      </Space>
    </Form>
  );
}

export default function InquiryApprovals({
  order,
  reload,
  onQuotationRecalled,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
  onQuotationRecalled?: () => void;
}) {
  const translateUi = useTranslation();

  const s = order.inquiry.approval;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { message } = App.useApp();
  if (!s?.packets.length) return null;
  return (
    <Card className="section-card approval-workspace" title={translateUi("审批主管预审及老板审批确认")}>
      <Alert
        className="section-card"
        type={s.purchase_authorized ? "success" : "info"}
        showIcon
        message={translateValue(
          s.purchase_authorized
            ? "兩級同版本全部批准，可進入正式採購"
            : "審批主管預審通過後交由老闆審批確認，全部子單同版批准後取得採購授權。",
          translateUi,
        )}
        description={translateUi(
          "经办在系统内提交，指定审批人确认整张订购子单；退回修订后重新送审批主管预审。",
        )}
      />
      {error && (
        <SubmissionError role="alert" type="error" message={translateValue(error, translateUi)} />
      )}
      {s.packets.map((p) => (
        <Card
          key={p.id}
          size="small"
          className="section-card"
          title={translateValue(
            translateUiText("{value0} · 第 {value1} 版", { value0: p.assignee, value1: p.revision }),
            translateUi,
          )}
          extra={
            <Tag color={p.status === "APPROVED" ? "green" : p.status === "RETURNED" ? "red" : "blue"}>
              {approvalPacketLabel(p)}
            </Tag>
          }
        >
          {p.legacy_sequence && (
            <Alert
              className="section-card"
              type="info"
              showIcon
              message={translateUi(
                "此版本已按旧顺序送审，保留老板先审、审批主管后审；退回修订后采用新顺序。",
              )}
            />
          )}
          <Steps
            className="status-flow-steps section-card"
            size="small"
            current={approvalStep(p)}
            status={
              p.status === "RETURNED"
                ? "error"
                : p.status === "APPROVED"
                  ? s.purchase_authorized
                    ? "finish"
                    : "wait"
                  : undefined
            }
            items={(p.legacy_sequence
              ? [
                  "送审",
                  p.stage_labels?.A || "老闆預審",
                  "送审",
                  p.stage_labels?.B || "審批主管審批",
                  "取得採購授權",
                ]
              : ["送审", "審批主管預審", "老闆審批確認", "取得採購授權"]
            ).map((title) => ({ title: <LocalizedText text={title} /> }))}
          />
          {p.preview && (
            <DetailsCollapse
              className="section-card"
              defaultActiveKey={["preview"]}
              items={[
                {
                  key: "preview",
                  label: translateUi("预览本次待送交文件（尚未提交／批准）"),
                  children: <ApprovalDocumentPaper document={p.preview} />,
                },
              ]}
            />
          )}
          {s.can_view_documents && !!p.documents.length && (
            <DetailsCollapse
              className="section-card"
              defaultActiveKey={p.documents.map((d) => d.id)}
              items={p.documents.map((d) => ({
                key: d.id,
                label: translateUiText("{value0} · 第 {value1} 版 · {value2}", {
                  value0: show(d.data.document_title),
                  value1: show(d.data.revision),
                  value2: d.is_current ? "目前" : "歷史",
                }),
                children: <ApprovalDocumentPaper document={d} />,
              }))}
            />
          )}
          {p.can_submit_a &&
            (p.legacy_sequence ? (
              <ApprovalAction
                key={`submit-a-${p.revision}`}
                order={order}
                reload={reload}
                packet={p}
                stage="A"
                action="approval-submit"
                title={translateUi("提交工单") + " · " + translateUi(p.stage_labels?.A || "老闆預審")}
              />
            ) : (
              <PreliminarySubmission
                key={`submit-a-${p.revision}`}
                order={order}
                reload={reload}
                packet={p}
              />
            ))}
          {p.can_submit_b && (
            <ApprovalAction
              key={`submit-b-${p.revision}`}
              order={order}
              reload={reload}
              packet={p}
              stage="B"
              action="approval-submit"
              title={
                translateUi("提交同版工单") + " · " + translateUi(p.stage_labels?.B || "老闆審批確認")
              }
            />
          )}
          {p.can_revise && (
            <ApprovalAction
              order={order}
              reload={reload}
              packet={p}
              action="approval-revise"
              title={translateUi("开启修订，重新核价及送审批主管预审")}
            />
          )}
          {p.documents
            .filter((d) => d.is_current)
            .map((d) => (
              <div key={d.id} className="section-card">
                <p>
                  {show(d.data.document_title)}
                  <LocalizedText text={" · 处理人："} />
                  {show(d.data.decision_name || d.data.approver_name)} ·{" "}
                  {d.status === "APPROVED"
                    ? translateUiText("已批准")
                    : d.status === "RETURNED"
                      ? translateUiText("已退回")
                      : d.data.started_at
                        ? translateUiText("本人核對中")
                        : translateUiText("待開始")}
                </p>
                {!!d.data.decision_at && (
                  <p>
                    {claimTime(String(d.data.decision_at))} ·{" "}
                    {s.can_view_documents ? show(d.data.decision_remarks) : ""}
                  </p>
                )}
                {d.can_start && (
                  <ApprovalAction
                    order={order}
                    reload={reload}
                    packet={p}
                    stage={String(d.data.stage)}
                    action="approval-start"
                    title={translateUi("确认开始本人审批")}
                  />
                )}
                {d.can_decide && (
                  <>
                    <p>
                      <LocalizedText text={"请展开上方本版文件核对明细；处理资格有效至 "} />
                      {claimTime(String(d.data.claim_expires_at))}。
                    </p>
                    <ApprovalAction
                      order={order}
                      reload={reload}
                      packet={p}
                      stage={String(d.data.stage)}
                      document={d}
                      action="approval-decision"
                      title={translateUi("确认整张审批结果")}
                    />
                  </>
                )}
                {d.can_recall && (
                  <RecallActions>
                    <ApprovalAction
                      order={order}
                      reload={reload}
                      packet={p}
                      stage={String(d.data.stage)}
                      action="approval-recall"
                      title={translateUi("撤回本次送审")}
                    />
                  </RecallActions>
                )}
              </div>
            ))}
          {p.can_submit_a &&
            order.inquiry.quotation?.packets.some((q) => q.id === p.id && q.can_recall_return) && (
              <RecallActions>
                <RecallQuotation
                  order={order}
                  packet={p}
                  reload={reload}
                  onRecalled={onQuotationRecalled}
                />
              </RecallActions>
            )}
        </Card>
      ))}
    </Card>
  );
}
