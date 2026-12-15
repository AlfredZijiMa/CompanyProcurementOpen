import OperationDateInput from "../../components/OperationDateInput";
import { DetailsCollapse } from "../../components/DetailsDisclosure";
import RecallActions from "./RecallActions";
import { supplierDisplay } from "./supplierDisplay";
import { stoneSummary } from "./stoneSummary";
import { translateUiText } from "../../i18n/LocalizedText";
import SimpleQuotation, { SimpleQuotationSummary } from "./SimpleQuotation";
import Input from "../../components/DateInput";
import SubmissionError from "../../components/SubmissionError";
import { SubmissionReview, useSubmissionReview, reviewKey } from "./SubmissionReview";
import { FactoryPriceFields, FactoryPriceSummary, type FactoryCalculation } from "./FactoryPrice";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { useRef as useSubmissionRef } from "react";
import { needsActionReview } from "./taskWorkspace";
import { Button, actionConfirmation, workflowIntent } from "../../components/ActionButton";
import { createContext, useCallback, useContext, useEffect, useId, useState } from "react";
import { Alert, App, Card, Checkbox, Form, InputNumber, Select, Space, Steps, Table, Tabs } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { api, errorMessage } from "../../api/client";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import type { InquiryOrder } from "./Inquiry";
import type { Dict, Line, Packet, Row } from "./domain";
import { newKey } from "./domain";
import { claimTime } from "./InquiryRoomTask";
import QuotationList from "./QuotationList";

export interface QuotationPacket extends Packet {
  can_edit_table?: boolean;
  pricing?: { coefficient: string; precision: number; precisions: Record<string, number> } | null;
  assignee: string;
  can_start: boolean;
  can_edit: boolean;
  can_reopen: boolean;
  can_recall_return?: boolean;
  can_remind: boolean;
  sales: Row[];
  quotes: Row[];
  factory_prices?: Record<string, FactoryCalculation>;
}
export interface QuotationState {
  supplier_names?: string[];
  supplier_pending_names?: string[];
  packets: QuotationPacket[];
  can_view_prices: boolean;
  can_confirm: boolean;
}
const currencies = ["HKD", "CNY", "USD", "EUR", "JPY", "GBP"].map((value) => ({ value, label: value }));
const choices = (p: QuotationPacket) => (p.data.choices || {}) as Record<string, Dict>;
const activeSales = (p: QuotationPacket, id: string) =>
  [...p.sales].reverse().find((r) => r.line_id === id && r.status === "CONFIRMED");
const text = (v: unknown) => (v === undefined || v === null || v === "" ? "—" : String(v));
export function quoteRequirements(quotes: Row[], selectedId: unknown) {
  const selected = quotes.find((q) => q.id === selectedId);
  const few =
    new Set(quotes.map((q) => String(q.data.supplier_name).trim().toLocaleLowerCase())).size < 3;
  const mixed = !!selected && quotes.some((q) => q.data.currency !== selected.data.currency);
  const nonLowest =
    !!selected &&
    quotes.some(
      (q) =>
        q.data.currency === selected.data.currency && Number(q.data.price) < Number(selected.data.price),
    );
  return { few, mixed, nonLowest };
}
export function quotationStep(p: QuotationPacket) {
  if (p.status === "PRICED") return 4;
  if (!p.data.quotation_started_at) return 0;
  const ids = Object.keys(p.data.quantities as Dict);
  if (ids.some((id) => !activeSales(p, id))) return 1;
  if (ids.some((id) => !p.quotes.some((q) => q.line_id === id && q.status === "RECORDED"))) return 2;
  return 3;
}
export function quotationCompletion(p: QuotationPacket) {
  const ids = Object.keys(p.data.quantities as Dict);
  return {
    total: ids.length,
    sales: ids.filter((id) => activeSales(p, id)).length,
    quoted: ids.filter((id) => p.quotes.some((q) => q.line_id === id && q.status === "RECORDED")).length,
    selected: ids.filter((id) => choices(p)[id]).length,
  };
}

/** Saved values only: no inferred FX, automatic selection or approval. */
export function QuotationComparison({ quotes, selectedId }: { quotes: Row[]; selectedId?: unknown }) {
  const translateUi = useTranslation();

  const active = quotes.filter((q) => q.status === "RECORDED");
  return (
    <div className="section-card quotation-comparison" aria-label={translateUi("已保存供应商报价比较")}>
      <p>
        <LocalizedText
          text={
            "比较已保存报价；只标示同币种／单位最低价，仍须核对品质并确认选商。惯常询问3–6间，不强制凑数；本期以沟通参考留痕，毋须上传附件。"
          }
        />
      </p>
      <Table
        size="small"
        rowKey="id"
        pagination={false}
        scroll={{ x: 900 }}
        dataSource={quotes}
        columns={[
          {
            title: translateUi("供应商／联络"),
            render: (_, q) => (
              <>
                <strong>{text(supplierDisplay(q.data.supplier_name))}</strong>
                <p>{text(q.data.contact)}</p>
              </>
            ),
          },
          {
            title: translateUi("买价／币种／单位"),
            render: (_, q) => (
              <>
                {text(q.data.price)} {text(q.data.currency)}／{text(q.data.unit || q.unit)}
                {q.status === "RECORDED" &&
                  !active.some(
                    (other) =>
                      other.data.currency === q.data.currency &&
                      (other.data.unit || other.unit) === (q.data.unit || q.unit) &&
                      Number(other.data.price) < Number(q.data.price),
                  ) && (
                    <p>
                      <Tag color="blue">
                        <LocalizedText text={"同币种最低报价"} />
                      </Tag>
                    </p>
                  )}
              </>
            ),
          },
          {
            title: translateUi("日期／交期"),
            render: (_, q) => (
              <>
                {text(q.data.quotation_date)}
                <p>
                  <LocalizedText text={"有效至："} />
                  {text(q.data.valid_until)}
                </p>
                <p>{text(q.data.delivery_terms)}</p>
              </>
            ),
          },
          {
            title: translateUi("渠道／沟通参考"),
            render: (_, q) => (
              <>
                {text(q.data.channel)}
                <p>{text(q.data.reference)}</p>
                <p>{text(q.data.remarks)}</p>
              </>
            ),
          },
          {
            title: translateUi("状态"),
            render: (_, q) => (
              <Tag
                color={q.status === "SUPERSEDED" ? "default" : q.id === selectedId ? "green" : "blue"}
              >
                {q.status === "SUPERSEDED"
                  ? translateUiText("歷史報價（已更正）")
                  : q.id === selectedId
                    ? translateUiText("已確認選用")
                    : translateUiText("待選商／比較")}
              </Tag>
            ),
          },
        ]}
      />
    </div>
  );
}
const DirtyContext = createContext<(key: string, dirty: boolean) => void>(() => undefined);
function DirtyBoundary({ children }: { children: React.ReactNode }) {
  const [forms, setForms] = useState<Record<string, boolean>>({});
  useUnsavedChanges(Object.values(forms).some(Boolean));
  const report = useCallback(
    (key: string, dirty: boolean) =>
      setForms((current) => {
        if (!!current[key] === dirty) return current;
        const next = { ...current };
        if (dirty) next[key] = true;
        else delete next[key];
        return next;
      }),
    [],
  );
  return <DirtyContext.Provider value={report}>{children}</DirtyContext.Provider>;
}

/** Submitted price/confirmation appendix, only rendered on the static paper. */
export function QuotationPaper({ order }: { order: InquiryOrder }) {
  const translateUi = useTranslation();

  const state = order.inquiry.quotation;
  if (!state?.packets.length) return null;
  if (state.packets.every((p) => p.data.simple_quotation))
    return (
      <section>
        <h2>{translateUi("供应商报价")}</h2>
        {state.packets.map((p) => (
          <SimpleQuotationSummary key={p.id} order={order} packet={p} />
        ))}
      </section>
    );
  return (
    <section className="quotation-paper" aria-label={translateUi("询价与价格确认现状")}>
      <h2 className="purchase-paper-section">
        <LocalizedText text={"四、销售卖价、供应商比较与经办确认"} />
      </h2>
      <p className="muted">
        <LocalizedText
          text={
            "默认厂价＝供应商买价 ÷ 工单系数；买手调整须注明原因，最终以确认厂价为准。销售卖价另行确认；询价回交及打印均不代表老板已批准。"
          }
        />
      </p>
      {state.packets.map((p) => (
        <section
          className="paper-internal-case"
          key={p.id}
          aria-label={translateValue(
            translateUiText("{value0}詢價進度", { value0: p.assignee }),
            translateUi,
          )}
        >
          <Space wrap>
            <strong>{p.assignee}</strong>
            <Tag color={p.status === "PRICED" ? "green" : "blue"}>
              {p.status === "PRICED"
                ? translateUiText("價格已確認並回交")
                : p.data.quotation_started_at
                  ? translateUiText("銷售定價／詢價比較中")
                  : translateUiText("待開始詢價")}
            </Tag>
            <span>
              <LocalizedText text={"第 "} />
              {p.revision}
              <LocalizedText text={" 版"} />
            </span>
          </Space>
          <Steps
            className="status-flow-steps"
            size="small"
            current={quotationStep(p)}
            items={["開始處理", "確認銷售賣價", "記錄供應商買價", "比價及品質確認", "回交發起人"].map(
              (title) => ({ title: <LocalizedText text={title} /> }),
            )}
            status={p.status === "PRICED" ? "finish" : undefined}
          />
          {!state.can_view_prices ? (
            <Alert
              type="info"
              showIcon
              message={translateUi("价格按商业资料权限查阅；此处显示经办人与回交进度。")}
            />
          ) : (
            <>
              <Table
                rowKey="id"
                pagination={false}
                scroll={{ x: 1000 }}
                dataSource={order.lines.filter((l) => l.id in (p.data.quantities as Dict))}
                columns={[
                  {
                    title: translateUi("石料／采购缺口"),
                    render: (_, l) => (
                      <>
                        <strong className="stone-summary" title={stoneSummary(l)}>
                          {stoneSummary(l)}
                        </strong>
                        <p>{l.description}</p>
                        <span>
                          {text((p.data.quantities as Dict)[l.id])} {l.unit}
                        </span>
                      </>
                    ),
                  },
                  {
                    title: translateUi("销售定价及确认人"),
                    render: (_, l) => {
                      const s = activeSales(p, l.id);
                      return s ? (
                        <>
                          <strong>
                            {text(s.data.price)} {text(s.data.currency)}／{text(s.data.unit)}
                          </strong>
                          <p>
                            <LocalizedText text={"销售提供人："} />
                            {text(s.data.sales_provider)}
                          </p>
                          <p>
                            <LocalizedText text={"经办确认："} />
                            {text(s.data.confirmed_name || p.assignee)}
                          </p>
                          <small>{claimTime(String(s.data.confirmed_at))}</small>
                          <p>
                            <LocalizedText text={"沟通参考："} />
                            {text(s.data.reference)}
                          </p>
                        </>
                      ) : (
                        <Tag>
                          <LocalizedText text={"待经办确认售价"} />
                        </Tag>
                      );
                    },
                  },
                  {
                    title: translateUi("选商／买价／厂价"),
                    render: (_, l) => {
                      const c = choices(p)[l.id];
                      const q = c?.quote_snapshot as Row | undefined;
                      return c ? (
                        <>
                          <strong>{text(supplierDisplay(q?.data.supplier_name))}</strong>
                          <p>
                            <LocalizedText text={"买价："} />
                            {text(q?.data.price)} {text(q?.data.currency)}／
                            {text(q?.data.unit || l.unit)}
                          </p>
                          <FactoryPriceSummary choice={c} />
                          {c.non_lowest === true && (
                            <p>
                              <Tag color="orange">
                                <LocalizedText text={"非最低价，已有说明"} />
                              </Tag>
                            </p>
                          )}
                          {c.mixed_currency === true && (
                            <p>
                              <Tag color="orange">
                                <LocalizedText text={"不同币种，人工比较"} />
                              </Tag>
                            </p>
                          )}
                        </>
                      ) : (
                        <Tag>
                          <LocalizedText text={"待比价选商"} />
                        </Tag>
                      );
                    },
                  },
                  {
                    title: translateUi("品质／选商理由与签认"),
                    render: (_, l) => {
                      const c = choices(p)[l.id];
                      return c ? (
                        <>
                          <p>{text(c.quality_assessment)}</p>
                          {["selection_reason", "comparison_basis", "few_quote_reason"].map((k) =>
                            c[k] ? <p key={k}>{text(c[k])}</p> : null,
                          )}
                          <p>
                            {text(c.confirmed_name || p.assignee)} · {claimTime(String(c.confirmed_at))}
                          </p>
                        </>
                      ) : (
                        <span>
                          <LocalizedText text={"尚未确认"} />
                        </span>
                      );
                    },
                  },
                ]}
              />
              <h3>
                <LocalizedText text={"供应商报价记录"} />
              </h3>
              <Table
                rowKey="id"
                pagination={false}
                scroll={{ x: 1000 }}
                dataSource={p.quotes}
                columns={[
                  {
                    title: translateUi("石料"),
                    render: (_, q) => stoneSummary(order.lines.find((l) => l.id === q.line_id)),
                  },
                  {
                    title: translateUi("供应商／联络"),
                    render: (_, q) => (
                      <>
                        <strong>{text(supplierDisplay(q.data.supplier_name))}</strong>
                        <p>{text(q.data.contact)}</p>
                      </>
                    ),
                  },
                  {
                    title: translateUi("买价／币种／单位"),
                    render: (_, q) =>
                      `${text(q.data.price)} ${text(q.data.currency)}／${text(q.data.unit)}`,
                  },
                  {
                    title: translateUi("日期／有效期／交期"),
                    render: (_, q) => (
                      <>
                        {text(q.data.quotation_date)}
                        <p>
                          <LocalizedText text={"有效期："} />
                          {text(q.data.valid_until)}
                        </p>
                        <p>{text(q.data.delivery_terms)}</p>
                      </>
                    ),
                  },
                  {
                    title: translateUi("渠道／报价纪录"),
                    render: (_, q) => (
                      <>
                        {text(q.data.channel)}
                        <p>{text(q.data.reference)}</p>
                        <p>{text(q.data.remarks)}</p>
                      </>
                    ),
                  },
                  {
                    title: translateUi("状态"),
                    render: (_, q) => (
                      <Tag color={q.status === "SUPERSEDED" ? "default" : "blue"}>
                        {q.status === "SUPERSEDED"
                          ? translateUiText("歷史報價（已更正）")
                          : translateUiText("有效報價")}
                      </Tag>
                    ),
                  },
                ]}
              />
            </>
          )}
          {!!p.data.returned_at && (
            <p>
              <LocalizedText text={"回交确认："} />
              {text(p.data.returned_name || p.assignee)} · {claimTime(String(p.data.returned_at))} ·{" "}
              {text(p.data.return_remarks)}
            </p>
          )}
          {!!(p.data.history as unknown[] | undefined)?.length && (
            <p className="muted">
              <LocalizedText text={"已保留 "} />
              {(p.data.history as unknown[]).length}
              <LocalizedText text={" 份前版询价快照；旧版不代表本版有效确认。"} />
            </p>
          )}
        </section>
      ))}
      {!!order.data.quotation_confirmed_at && (
        <Alert
          showIcon
          type="success"
          message={translateValue(
            translateUiText("原申請人已核對：{value0} · {value1}", {
              value0: text(order.data.quotation_confirmed_name || order.inquiry.creator),
              value1: claimTime(String(order.data.quotation_confirmed_at)),
            }),
            translateUi,
          )}
          description={translateValue(
            order.inquiry.approval?.purchase_authorized
              ? "兩級批准結果詳見審批留痕。"
              : "完整資料可打印送審批主管審批；尚未全部取得兩級批准，不得正式購買。",
            translateUi,
          )}
        />
      )}
    </section>
  );
}

function QuotationForm({
  order,
  reload,
  action,
  packet,
  line,
  section,
  title,
  defaults = {},
  children,
  draftable = true,
  onSaved,
  onCancel,
  disabled = false,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
  action: string;
  packet?: QuotationPacket;
  line?: Line;
  section?: string;
  title: string;
  defaults?: Dict;
  children?: React.ReactNode;
  draftable?: boolean;
  onSaved?: () => void;
  onCancel?: () => void;
  disabled?: boolean;
}) {
  const translateUi = useTranslation();

  const { modal, message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [invalid, setInvalid] = useState<{ name: (string | number)[]; errors: string[] }[]>([]);
  const report = useContext(DirtyContext);
  const key = useId();
  useEffect(() => {
    report(key, dirty);
    return () => report(key, false);
  }, [key, dirty, report]);
  const draft = (packet?.data.quotation_drafts as Record<string, Dict> | undefined)?.[
    `${line?.id}:${section}`
  ];
  const submitting = useSubmissionRef(false);
  async function send(values: Dict, draftOnly = false) {
    if (submitting.current) return "正在提交，請稍候";
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const body = draftOnly ? { section, values } : { ...values };
      await api.post(
        `/work-inquiries/${order.id}/${draftOnly ? "quotation-draft" : action}`,
        { ...body, packet_id: packet?.id, line_id: line?.id, expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      setInvalid([]);
      await reload();
      if (!draftOnly) onSaved?.();
      void message.success(
        draftOnly
          ? translateUiText("草稿已暫存，尚未簽認。")
          : translateUiText("已保存確認及流轉記錄。"),
      );
      window.dispatchEvent(new Event("notifications-updated"));
      return "";
    } catch (e) {
      const detail = errorMessage(e);
      setError(detail);
      return detail;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  function review(values: Dict) {
    if (!needsActionReview(workflowIntent(action, values.decision), action)) {
      void send(values);
      return;
    }
    const dialog = modal.confirm(
      actionConfirmation(
        {
          centered: true,
          title,
          content: translateUi(
            "请核对资料，以本人身份确认；姓名、时间、内容及版本会保留。此操作不代表老板批准购买。",
          ),
          okText: translateUi("确认提交"),
          cancelText: translateUi("返回检查"),
          onOk: (close: () => void) => {
            dialog.update({
              okButtonProps: {
                className: `action-button-${workflowIntent(action, values.decision)}`,
                loading: true,
                disabled: true,
              },
              cancelButtonProps: { disabled: true },
            });
            void send(values).then((detail) => {
              if (detail)
                dialog.update({
                  okButtonProps: {
                    className: `action-button-${workflowIntent(action, values.decision)}`,
                    loading: false,
                    disabled: false,
                  },
                  cancelButtonProps: { disabled: false },
                  content: (
                    <Alert
                      role="alert"
                      showIcon
                      type="error"
                      message={translateUi("操作未完成")}
                      description={translateValue(detail, translateUi)}
                    />
                  ),
                });
              else close();
            });
          },
        },
        workflowIntent(action),
      ),
    );
  }
  return (
    <Form
      form={form}
      name={`quotation-${action}-${packet?.id || "order"}-${line?.id || ""}`}
      layout="vertical"
      initialValues={{ ...defaults, ...draft }}
      disabled={busy || disabled}
      onValuesChange={() => setDirty(true)}
      onFinish={review}
      onFinishFailed={({ errorFields }) => {
        setInvalid(errorFields as typeof invalid);
        setTimeout(
          () =>
            document
              .getElementById(`error-${action}-${packet?.id || "order"}-${line?.id || ""}`)
              ?.focus(),
          0,
        );
      }}
    >
      <div
        tabIndex={-1}
        id={`error-${action}-${packet?.id || "order"}-${line?.id || ""}`}
        role={error || invalid.length ? "alert" : undefined}
      >
        {error && <SubmissionError showIcon type="error" message={translateValue(error, translateUi)} />}{" "}
        {!!invalid.length && (
          <Alert
            showIcon
            type="error"
            message={translateUi("请完成以下必填内容")}
            description={
              <ul>
                {invalid.map((f) => (
                  <li key={f.name.join(".")}>
                    <button
                      type="button"
                      className="quotation-error-link"
                      onClick={() => form.scrollToField(f.name, { focus: true })}
                    >
                      {f.errors.join("；")}
                    </button>
                  </li>
                ))}
              </ul>
            }
          />
        )}
      </div>
      <fieldset className="excel-dependent-fields" disabled={busy || disabled}>
        {children}
        <p className="task-submit-note">
          <LocalizedText text={"提交即保存本次确认；本次定价或选商不代表已批准购买。"} />
        </p>
        <Space wrap>
          <Button intent={workflowIntent(action)} type="primary" htmlType="submit" loading={busy}>
            {title}
          </Button>
          {onCancel && (
            <Button
              onClick={() => {
                if (dirty)
                  modal.confirm(
                    actionConfirmation(
                      {
                        title: translateUi("放弃本次未保存修改？"),
                        okText: translateUi("放弃修改"),
                        cancelText: translateUi("继续编辑"),
                        onOk: () => {
                          setDirty(false);
                          onCancel();
                        },
                      },
                      "recall",
                    ),
                  );
                else onCancel();
              }}
            >
              <LocalizedText text={"取消编辑"} />
            </Button>
          )}
          {draftable && packet && line && section && (
            <Button onClick={() => void send(form.getFieldsValue() as Dict, true)} loading={busy}>
              <LocalizedText text={"暂存草稿"} />
            </Button>
          )}
        </Space>
      </fieldset>
    </Form>
  );
}

export function QuotationReturnSummary({
  order,
  packet,
}: {
  order: InquiryOrder;
  packet: QuotationPacket;
}) {
  const t = useTranslation();
  const lines = order.lines.filter((l) => l.id in (packet.data.quantities as Dict));
  return (
    <>
      <Alert
        className="section-card"
        type="info"
        showIcon
        message={t("本次回交包含本人负责的全部石料，不仅是当前展开项。")}
      />
      <Table
        size="small"
        pagination={false}
        rowKey="id"
        scroll={{ x: 850 }}
        dataSource={lines}
        columns={[
          {
            title: t("石料／采购缺口"),
            render: (_, l) => (
              <>
                <strong className="stone-summary" title={stoneSummary(l)}>
                  {stoneSummary(l)}
                </strong>
                <p>{l.description}</p>
                {text((packet.data.quantities as Dict)[l.id])} {l.unit}
              </>
            ),
          },
          {
            title: t("销售卖价"),
            render: (_, l) => {
              const c = choices(packet)[l.id];
              const sale = c?.sales_snapshot as Row | undefined;
              return `${text(sale?.data.price)} ${text(sale?.data.currency)}／${l.unit}`;
            },
          },
          {
            title: t("供应商／买价"),
            render: (_, l) => {
              const q = choices(packet)[l.id]?.quote_snapshot as Row | undefined;
              return (
                <>
                  {text(supplierDisplay(q?.data.supplier_name))}
                  <p>
                    {text(q?.data.price)} {text(q?.data.currency)}／{text(q?.data.unit || l.unit)}
                  </p>
                </>
              );
            },
          },
          {
            title: t("确认厂价"),
            render: (_, l) => {
              const c = choices(packet)[l.id];
              return c ? (
                <>
                  <FactoryPriceSummary choice={c} />
                </>
              ) : (
                "—"
              );
            },
          },
          {
            title: t("品质／选商理由与签认"),
            render: (_, l) => {
              const c = choices(packet)[l.id];
              return c ? (
                <>
                  <p>{text(c.quality_assessment)}</p>
                  {["selection_reason", "comparison_basis", "few_quote_reason"].map((k) =>
                    c[k] ? <p key={k}>{text(c[k])}</p> : null,
                  )}
                  {text(c.confirmed_name)}
                  <br />
                  {claimTime(String(c.confirmed_at))}
                </>
              ) : (
                "—"
              );
            },
          },
        ]}
      />
      <DetailsCollapse
        className="section-card"
        defaultActiveKey={lines.map((l) => l.id)}
        items={lines.map((l) => ({
          key: l.id,
          label: `${stoneSummary(l)} · ${t("供应商报价记录")}`,
          children: (
            <QuotationComparison
              quotes={packet.quotes.filter((q) => q.line_id === l.id)}
              selectedId={choices(packet)[l.id]?.quote_id}
            />
          ),
        }))}
      />
    </>
  );
}
function QuotationReturnReview({
  order,
  packet,
  reload,
  disabled,
}: {
  order: InquiryOrder;
  packet: QuotationPacket;
  reload: () => Promise<void>;
  disabled: boolean;
}) {
  const t = useTranslation();
  const [form] = Form.useForm();
  const review = useSubmissionReview(order, "quotation-return", { packet_id: packet.id }, reload);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false);
  const lock = useSubmissionRef(false),
    report = useContext(DirtyContext),
    key = useId();
  useEffect(() => {
    report(key, dirty);
    return () => report(key, false);
  }, [key, dirty, report]);
  async function submit() {
    if (lock.current || disabled || !review.values) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await api.post(
        `/work-inquiries/${order.id}/quotation-return`,
        { ...review.values, packet_id: packet.id, expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      await reload();
      window.dispatchEvent(new Event("notifications-updated"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      {(error || review.error) && (
        <Alert type="error" showIcon message={translateValue(error || review.error, t)} />
      )}
      {review.visible && review.values ? (
        <SubmissionReview
          order={order}
          values={review.values}
          title={t("回交本人全部询价资料：整体覆核")}
          busy={busy || disabled}
          onEdit={() => {
            form.setFieldsValue(review.values);
            review.edit();
          }}
          onSubmit={() => void submit()}
        >
          <QuotationReturnSummary order={order} packet={packet} />
          <p>{t("确认后回交发起人；在发起人确认全部询价资料前，可由本人撤回，已填内容保留。")}</p>
        </SubmissionReview>
      ) : (
        <Form
          form={form}
          layout="vertical"
          initialValues={review.values || { remarks: packet.data.return_remarks || "" }}
          disabled={disabled || review.busy}
          onValuesChange={() => setDirty(true)}
          onFinish={(v) =>
            void review.save(v).then((ok) => {
              if (ok) setDirty(false);
            })
          }
        >
          <p>{t("先保存回交说明并覆核本人全部石料，再确认回交发起人。")}</p>
          <Form.Item name="remarks" label={t("回交说明")} rules={[{ required: true, whitespace: true }]}>
            <Input.TextArea rows={2} maxLength={4000} />
          </Form.Item>
          <Button intent="save" htmlType="submit" loading={review.busy}>
            {t("保存并预览")}
          </Button>
        </Form>
      )}
    </>
  );
}

const required = (title: string) => [
  { required: true, message: translateUiText("請填寫{value0}", { value0: title }) },
];
const note = (title = "操作說明") => (
  <Form.Item name="remarks" label={title} rules={required(title)}>
    <Input.TextArea rows={2} maxLength={4000} />
  </Form.Item>
);
function PriceFields({ unit }: { unit: string }) {
  const translateUi = useTranslation();
  return (
    <>
      <Form.Item
        name="price"
        label={translateUi("单价")}
        rules={[
          ...required("有效單價"),
          {
            validator: (_, v) =>
              v === undefined || v === null || (Number(v) > 0 && Number.isFinite(Number(v)))
                ? Promise.resolve()
                : Promise.reject(new Error(translateUiText("單價必須大於0"))),
          },
        ]}
      >
        <InputNumber stringMode min="0" precision={4} style={{ width: "100%" }} />
      </Form.Item>
      <Form.Item name="currency" label={translateUi("币种")} rules={required("幣種")}>
        <Select options={currencies} />
      </Form.Item>
      <Form.Item name="unit" label={translateUi("计价单位（钻石按CT）")} rules={required("計價單位")}>
        <Input readOnly value={unit} />
      </Form.Item>
    </>
  );
}

type QuoteStage = "sales" | "quotes" | "selection";
/** Each step owns its editor; revisiting a saved step must not unmount another draft. */
export function updateQuotationEditors(
  current: QuoteStage[],
  completed: QuoteStage | null,
  next: QuoteStage | null,
): QuoteStage[] {
  const remaining = current.filter((step) => step !== completed);
  return next && !remaining.includes(next) ? [...remaining, next] : remaining;
}
export function QuotationLine({
  order,
  p,
  line,
  reload,
  today,
  onEditing,
  handoff,
  canHandoff,
  onHandoff,
  isHandoff,
  onBack,
}: {
  handoff: React.ReactNode;
  canHandoff: boolean;
  onHandoff: () => void;
  isHandoff: boolean;
  onBack: () => void;
  order: InquiryOrder;
  p: QuotationPacket;
  line: Line;
  reload: () => Promise<void>;
  today: string;
  onEditing: (id: string, editing: boolean) => void;
}) {
  const translateUi = useTranslation();

  const sale = activeSales(p, line.id);
  const quotes = p.quotes
    .filter((q) => q.line_id === line.id && q.status === "RECORDED")
    .sort((a, b) => Number(a.data.position ?? 999) - Number(b.data.position ?? 999));
  const choice = choices(p)[line.id];
  const selected = choice?.quote_snapshot as Row | undefined;
  const drafts = p.data.quotation_drafts as Record<string, Dict> | undefined;
  const initialStage: QuoteStage | null = !sale
    ? "sales"
    : !quotes.length || drafts?.[line.id + ":quote-list"] || drafts?.[line.id + ":quote"]
      ? "quotes"
      : !choice || drafts?.[line.id + ":selection"]
        ? "selection"
        : null;
  const [editors, setEditors] = useState<QuoteStage[]>(() => (initialStage ? [initialStage] : []));
  const [view, setView] = useState<QuoteStage>(() => initialStage || "selection");
  useEffect(() => {
    onEditing(p.id + ":" + line.id, editors.length > 0);
    return () => onEditing(p.id + ":" + line.id, false);
  }, [p.id, line.id, editors, onEditing]);
  const finish = (completed: QuoteStage | null, next: QuoteStage | null) => {
    setEditors((current) => updateQuotationEditors(current, completed, next));
    if (next) setView(next);
    setTimeout(
      () =>
        document
          .getElementById(`quotation-stage-${p.id}-${line.id}-${next || "done"}`)
          ?.scrollIntoView({ block: "start", behavior: "smooth" }),
      100,
    );
  };
  const edit = (target: QuoteStage, label: string) => (
    <Button
      onClick={() => {
        onBack();
        finish(null, target);
      }}
    >
      {translateUi(label)}
    </Button>
  );
  return (
    <div className="quotation-line-flow">
      <fieldset className="excel-dependent-fields">
        <Tabs
          activeKey={isHandoff ? "handoff" : view}
          onChange={(key) => {
            if (key === "handoff") onHandoff();
            else {
              onBack();
              setView(key as QuoteStage);
            }
          }}
          items={[
            { key: "sales", label: translateUi("1. 确认销售卖价"), disabled: false },
            { key: "quotes", label: translateUi("2. 供应商报价"), disabled: !sale },
            {
              key: "selection",
              label: translateUi("3. 比价、品质及选商确认"),
              disabled: !sale || !quotes.length,
            },
            { key: "handoff", label: translateUi("4. 回交发起人"), disabled: !canHandoff },
          ]}
        />

        <section hidden={isHandoff || view !== "sales"} id={`quotation-stage-${p.id}-${line.id}-sales`}>
          <h3>
            <LocalizedText text={"1. 确认销售卖价 "} />
            {sale && (
              <Tag color="green">
                <LocalizedText text={"已保存"} />
              </Tag>
            )}
          </h3>
          {editors.includes("sales") ? (
            <QuotationForm
              key={`sales-${p.revision}-${line.id}-${p.sales.filter((s) => s.line_id === line.id).length}`}
              order={order}
              reload={reload}
              action="quotation-sales"
              packet={p}
              line={line}
              section="sales"
              title={translateUi("确认销售定价并下一步")}
              draftable={false}
              onSaved={() => finish("sales", "quotes")}
              defaults={{
                currency: "HKD",
                unit: line.category === "DIAMOND" ? "CT" : line.unit,
                sales_date: today,
                ...sale?.data,
              }}
            >
              <div className="v1-form-grid">
                <PriceFields unit={(line.category === "DIAMOND" ? "CT" : line.unit) || ""} />
                <Form.Item
                  name="sales_provider"
                  label={translateUi("销售提供人")}
                  rules={required("銷售提供人")}
                >
                  <Input maxLength={120} />
                </Form.Item>
                <Form.Item
                  name="sales_date"
                  label={translateUi("销售定价日期")}
                  rules={required("銷售定價日期")}
                >
                  <OperationDateInput />
                </Form.Item>
                <Form.Item
                  name="reference"
                  label={translateUi("销售沟通参考")}
                  rules={required("銷售溝通參考")}
                >
                  <Input maxLength={500} />
                </Form.Item>
              </div>
              <Form.Item name="remarks" label={translateUi("确认备注（选填）")}>
                <Input.TextArea rows={2} maxLength={4000} />
              </Form.Item>
            </QuotationForm>
          ) : sale ? (
            <div className="quotation-saved-summary">
              <strong>
                {text(sale?.data.price)} {text(sale?.data.currency)}／
                {line.category === "DIAMOND" ? "CT" : line.unit}
              </strong>
              <p>
                <LocalizedText text={"销售提供人："} />
                {text(sale?.data.sales_provider)}
                <LocalizedText text={" · 定价日期："} />
                {text(sale?.data.sales_date)}
              </p>
              <p>
                <LocalizedText text={"沟通参考："} />
                {text(sale?.data.reference)}
              </p>
              {!!sale?.data.remarks && <p>{text(sale.data.remarks)}</p>}
              <p>
                <LocalizedText text={"经办确认："} />
                {text(sale?.data.confirmed_name || p.assignee)} ·{" "}
                {claimTime(String(sale?.data.confirmed_at))}
              </p>
              {edit("sales", "編輯銷售定價")}
            </div>
          ) : (
            <div>
              <p>
                <LocalizedText text={"尚未确认销售定价。"} />
              </p>
              {edit("sales", "填寫銷售定價")}
            </div>
          )}
        </section>
        <section
          hidden={isHandoff || view !== "quotes"}
          id={`quotation-stage-${p.id}-${line.id}-quotes`}
        >
          <h3>
            <LocalizedText text={"2. 供应商报价 "} />
            {quotes.length > 0 && (
              <Tag color="green">
                <LocalizedText text={"已保存 "} />
                {quotes.length}
                <LocalizedText text={" 家报价"} />
              </Tag>
            )}
          </h3>
          {editors.includes("quotes") ? (
            <QuotationList
              key={JSON.stringify(quotes)}
              order={order}
              packet={p}
              line={line}
              reload={reload}
              onSaved={() => finish("quotes", "selection")}
            />
          ) : quotes.length > 0 ? (
            <div className="quotation-saved-summary">
              <div className="quotation-saved-quotes">
                {quotes.map((q) => (
                  <article key={q.id}>
                    <Space wrap>
                      <strong>{text(supplierDisplay(q.data.supplier_name))}</strong>
                      <span>
                        {text(q.data.price)} {text(q.data.currency)}／
                        {text(q.data.unit || (line.category === "DIAMOND" ? "CT" : line.unit))}
                      </span>
                      {!quotes.some(
                        (other) =>
                          other.data.currency === q.data.currency &&
                          (other.data.unit || (line.category === "DIAMOND" ? "CT" : line.unit)) ===
                            (q.data.unit || (line.category === "DIAMOND" ? "CT" : line.unit)) &&
                          Number(other.data.price) < Number(q.data.price),
                      ) && (
                        <Tag color="blue">
                          <LocalizedText text={"同币种最低报价"} />
                        </Tag>
                      )}
                      {choice?.quote_id === q.id && (
                        <Tag color="green">
                          <LocalizedText text={"已选用"} />
                        </Tag>
                      )}
                    </Space>
                    <p>
                      <LocalizedText text={"报价日期："} />
                      {text(q.data.quotation_date)}
                      <LocalizedText text={" · 渠道："} />
                      {text(q.data.channel)}
                    </p>
                    <p>
                      <LocalizedText text={"沟通参考："} />
                      {text(q.data.reference)}
                    </p>
                    {!!q.data.contact && (
                      <p>
                        <LocalizedText text={"联络："} />
                        {text(q.data.contact)}
                      </p>
                    )}
                    {!!q.data.valid_until && (
                      <p>
                        <LocalizedText text={"有效至："} />
                        {text(q.data.valid_until)}
                      </p>
                    )}
                    {!!q.data.delivery_terms && (
                      <p>
                        <LocalizedText text={"交期／供货条件："} />
                        {text(q.data.delivery_terms)}
                      </p>
                    )}
                    {!!q.data.remarks && (
                      <p>
                        <LocalizedText text={"备注："} />
                        {text(q.data.remarks)}
                      </p>
                    )}
                  </article>
                ))}
              </div>
              {edit("quotes", "編輯供應商報價")}
              {p.quotes.some((q) => q.line_id === line.id && q.status === "SUPERSEDED") && (
                <DetailsCollapse
                  items={[
                    {
                      key: "history",
                      label: translateUi("查看历史报价"),
                      children: (
                        <QuotationComparison
                          quotes={p.quotes.filter(
                            (q) => q.line_id === line.id && q.status === "SUPERSEDED",
                          )}
                        />
                      ),
                    },
                  ]}
                />
              )}
              <p className="muted">
                <LocalizedText text={"修改报价内容后，需重新核对品质及选商。"} />
              </p>
            </div>
          ) : (
            <div>
              <p className="muted">
                <LocalizedText text={"确认销售定价后，继续填写供应商报价。"} />
              </p>
              {sale && edit("quotes", "填寫供應商報價")}
            </div>
          )}
        </section>
        <section
          hidden={isHandoff || view !== "selection"}
          id={`quotation-stage-${p.id}-${line.id}-selection`}
        >
          <h3>
            <LocalizedText text={"3. 比价、品质及选商确认 "} />
            {choice && (
              <Tag color="green">
                <LocalizedText text={"已保存"} />
              </Tag>
            )}
          </h3>
          {editors.includes("selection") && quotes.length > 0 ? (
            <QuotationForm
              key={`selection-${p.revision}-${line.id}-${text(choices(p)[line.id]?.confirmed_at)}`}
              order={order}
              reload={reload}
              action="quotation-select"
              packet={p}
              line={line}
              section="selection"
              title={translateUi("确认选商及厂价")}
              draftable={false}
              onSaved={() => finish("selection", null)}
              defaults={{ ...choice }}
            >
              <Form.Item
                name="quote_id"
                label={translateUi("选定供应商报价")}
                rules={required("選定報價")}
              >
                <Select
                  options={quotes.map((q) => ({
                    value: q.id,
                    label: `${supplierDisplay(q.data.supplier_name)} · ${q.data.price} ${q.data.currency}／${line.category === "DIAMOND" ? "CT" : line.unit}`,
                  }))}
                />
              </Form.Item>
              <FactoryPriceFields
                calculations={p.factory_prices || {}}
                quotes={quotes}
                unit={(line.category === "DIAMOND" ? "CT" : line.unit) || ""}
              />
              <Form.Item
                name="quality_suitable"
                label={translateUi("品质核对（必须勾选）")}
                required
                valuePropName="checked"
                rules={[
                  {
                    validator: (_, v) =>
                      v === true
                        ? Promise.resolve()
                        : Promise.reject(new Error(translateUiText("請確認所選石料符合訂單品質"))),
                  },
                ]}
              >
                <Checkbox aria-required="true">
                  <LocalizedText text={"已核对所选石料符合订单品质"} />
                </Checkbox>
              </Form.Item>
              <Form.Item
                name="quality_assessment"
                label={translateUi("品质核对说明")}
                rules={required("品質核對說明")}
              >
                <Input.TextArea rows={2} maxLength={4000} />
              </Form.Item>
              <Form.Item shouldUpdate noStyle>
                {({ getFieldValue }) => {
                  const r = quoteRequirements(quotes, getFieldValue("quote_id"));
                  return (
                    <>
                      <Form.Item
                        name="selection_reason"
                        label={translateUi("选商理由（非最低价／不同币种必填）")}
                        rules={r.nonLowest || r.mixed ? required("非最低價／不同幣種選商理由") : []}
                      >
                        <Input.TextArea rows={2} maxLength={4000} />
                      </Form.Item>
                      <Form.Item
                        name="comparison_basis"
                        label={translateUi("不同币种比较依据（系统不自动换汇）")}
                        rules={r.mixed ? required("不同幣種比較依據") : []}
                      >
                        <Input.TextArea rows={2} maxLength={4000} />
                      </Form.Item>
                      <Form.Item
                        name="few_quote_reason"
                        label={translateUi("少于三间供应商说明")}
                        rules={r.few ? required("少於三間供應商說明") : []}
                      >
                        <Input.TextArea rows={2} maxLength={4000} />
                      </Form.Item>
                    </>
                  );
                }}
              </Form.Item>
            </QuotationForm>
          ) : choice ? (
            <div className="quotation-saved-summary">
              <strong>
                <LocalizedText text={"已选供应商："} />
                {text(supplierDisplay(selected?.data.supplier_name))}
              </strong>
              <p>
                <LocalizedText text={"买价："} />
                {text(selected?.data.price)} {text(selected?.data.currency)}／
                {line.category === "DIAMOND" ? "CT" : line.unit}
              </p>
              <FactoryPriceSummary choice={choice} />
              <p>
                <LocalizedText text={"品质核对："} />
                {text(choice.quality_assessment)}
              </p>
              {["selection_reason", "comparison_basis", "few_quote_reason"].map((k, i) =>
                choice[k] ? (
                  <p key={k}>
                    {["選商理由", "幣種比較依據", "少於三間供應商說明"][i]}：{text(choice[k])}
                  </p>
                ) : null,
              )}
              <p>
                <LocalizedText text={"确认人："} />
                {text(choice.confirmed_name || p.assignee)} · {claimTime(String(choice.confirmed_at))}
              </p>
              {edit("selection", "編輯選商確認")}
            </div>
          ) : (
            <div>
              <p className="muted">
                <LocalizedText text={"保存供应商报价后，继续比价及选商。"} />
              </p>
              {quotes.length > 0 && edit("selection", "繼續比價及選商")}
            </div>
          )}
        </section>
        <Space wrap className="section-card" style={{ display: isHandoff ? "none" : undefined }}>
          {view !== "sales" && (
            <Button onClick={() => setView(view === "selection" ? "quotes" : "sales")}>
              {translateUi("上一步")}
            </Button>
          )}
          {view === "sales" && !editors.includes("sales") && (
            <Button
              type="primary"
              disabled={!sale}
              onClick={() => {
                setView("quotes");
                if (!quotes.length) finish(null, "quotes");
              }}
            >
              {translateUi("下一步：供应商报价")}
            </Button>
          )}
          {view === "quotes" && !editors.includes("quotes") && (
            <Button
              type="primary"
              disabled={!quotes.length}
              onClick={() => {
                setView("selection");
                if (!choice) finish(null, "selection");
              }}
            >
              {translateUi("下一步：比价及选商")}
            </Button>
          )}
        </Space>
        {!isHandoff && view === "selection" && editors.length === 0 && (
          <Button type="primary" disabled={!canHandoff} onClick={onHandoff}>
            {translateUi("下一步：回交发起人")}
          </Button>
        )}
        {isHandoff && handoff}
        <div hidden={isHandoff} id={`quotation-stage-${p.id}-${line.id}-done`} role="status">
          {editors.length === 0 && choice && (
            <Alert
              type="success"
              showIcon
              message={translateUi("本项报价与选商已完成")}
              description={translateUi("请继续处理其他石料；全部完成后，在下方回交发起人。")}
            />
          )}
        </div>
      </fieldset>
    </div>
  );
}

export function LegacyInquiryQuotations({
  order,
  reload,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
}) {
  const translateUi = useTranslation();

  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [handoff, setHandoff] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (order.inquiry.quotation?.packets || [])
        .filter(
          (p) => order.inquiry.submission_reviews?.[reviewKey("quotation-return", { packet_id: p.id })],
        )
        .map((p) => [p.id, Object.keys(p.data.quantities as Dict)[0]]),
    ),
  );
  const onEditing = useCallback(
    (id: string, value: boolean) =>
      setEditing((old) => (old[id] === value ? old : { ...old, [id]: value })),
    [],
  );
  const state = order.inquiry.quotation;
  if (!state?.packets.length) return null;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Hong_Kong" });
  return (
    <DirtyBoundary>
      <Card className="section-card quotation-workspace" title={translateUi("销售定价、询价与选商")}>
        <Alert
          showIcon
          className="section-card"
          type="info"
          message={translateUi("只处理已确认的外购缺口")}
          description={translateUi(
            "先确认销售卖价及供应商报价，再选商并确认厂价。默认厂价＝买价÷工单系数，买手改价必须填写说明。全部经办回交后，由原申请人核对并打印送审。",
          )}
        />
        {[...state.packets]
          .sort(
            (a, b) =>
              Number(b.can_start || b.can_edit || b.can_recall_return) -
              Number(a.can_start || a.can_edit || a.can_recall_return),
          )
          .map((p) => {
            const ready =
              !Object.keys(p.data.quantities as Dict).some((id) => editing[p.id + ":" + id]) &&
              quotationCompletion(p).selected === quotationCompletion(p).total;
            const finalStep = !!handoff[p.id] && ready;
            return (
              <Card
                key={p.id}
                size="small"
                className="section-card"
                title={translateValue(
                  `${p.assignee} · ${order.lines
                    .filter((l) => l.id in (p.data.quantities as Dict))
                    .map((l) => stoneSummary(l))
                    .join("／")}`,
                  translateUi,
                )}
              >
                {!(p.can_start || p.can_edit || p.can_recall_return) && (
                  <Tag>{translateUi("无需处理")}</Tag>
                )}
                <Steps
                  className="status-flow-steps section-card"
                  size="small"
                  current={finalStep ? 4 : quotationStep(p)}
                  items={["開始處理", "確認售價", "供應商報價", "選商核對", "回交發起人"].map(
                    (title) => ({ title: <LocalizedText text={title} /> }),
                  )}
                />
                {state.can_view_prices && (
                  <p role="status">
                    <LocalizedText text={"共 "} />
                    {quotationCompletion(p).total}
                    <LocalizedText text={" 项；售价已确认 "} />
                    {quotationCompletion(p).sales}
                    <LocalizedText text={" 项、已记报价 "} />
                    {quotationCompletion(p).quoted}
                    <LocalizedText text={" 项、选商已确认 "} />
                    {quotationCompletion(p).selected}
                    <LocalizedText text={" 项。"} />
                  </p>
                )}
                {!!Object.keys(choices(p)).length && (
                  <Space wrap className="section-card">
                    {Object.entries(choices(p)).map(([id, c]) => (
                      <Tag key={id} color="green">
                        {stoneSummary(order.lines.find((l) => l.id === id))}
                        <LocalizedText text={" · 厂价 "} />
                        {text(c.factory_price)} {text(c.factory_currency)}
                        <LocalizedText text={" · 已确认选商"} />
                      </Tag>
                    ))}
                  </Space>
                )}
                {p.can_start && (
                  <QuotationForm
                    order={order}
                    reload={reload}
                    action="quotation-start"
                    packet={p}
                    title={translateUi("确认开始本人询价")}
                    draftable={false}
                  >
                    <p>
                      <LocalizedText text={"仅本人可处理；其他参与人依原权限查阅已确认结果。"} />
                    </p>
                  </QuotationForm>
                )}
                {p.can_edit && (
                  <div>
                    <DetailsCollapse
                      defaultActiveKey={order.lines
                        .filter((l) => l.id in (p.data.quantities as Dict))
                        .map((l) => l.id)}
                      items={order.lines
                        .filter((l) => l.id in (p.data.quantities as Dict))
                        .map((line) => {
                          return {
                            key: line.id,
                            label: (
                              <Space wrap>
                                <strong className="stone-summary" title={stoneSummary(line)}>
                                  {stoneSummary(line)}
                                </strong>
                                <span>
                                  <LocalizedText text={"外购 "} />
                                  {text((p.data.quantities as Dict)[line.id])} {line.unit}
                                </span>
                                <Tag color={choices(p)[line.id] ? "green" : "orange"}>
                                  {choices(p)[line.id]
                                    ? translateUiText("價格與選商已確認")
                                    : translateUiText("待確認")}
                                </Tag>
                              </Space>
                            ),
                            children: (
                              <QuotationLine
                                order={order}
                                p={p}
                                line={line}
                                reload={reload}
                                today={today}
                                onEditing={onEditing}
                                canHandoff={ready}
                                isHandoff={finalStep && handoff[p.id] === line.id}
                                onHandoff={() => setHandoff((old) => ({ ...old, [p.id]: line.id }))}
                                onBack={() => setHandoff((old) => ({ ...old, [p.id]: "" }))}
                                handoff={
                                  <div className="section-card">
                                    <QuotationReturnReview
                                      order={order}
                                      packet={p}
                                      reload={reload}
                                      disabled={!ready}
                                    />
                                  </div>
                                }
                              />
                            ),
                          };
                        })}
                    />
                  </div>
                )}
                {p.status === "PRICED" && state.can_view_prices && (
                  <DetailsCollapse
                    className="section-card"
                    defaultActiveKey={["returned"]}
                    items={[
                      {
                        key: "returned",
                        label: translateUi("查看已回交的整体资料"),
                        children: (
                          <>
                            <QuotationReturnSummary order={order} packet={p} />
                            <p>
                              {translateUi("回交说明")}：{text(p.data.return_remarks)}
                            </p>
                          </>
                        ),
                      },
                    ]}
                  />
                )}
                {p.can_recall_return && (
                  <RecallActions>
                    <QuotationForm
                      order={order}
                      reload={reload}
                      action="quotation-recall-return"
                      packet={p}
                      title={translateUi("撤回本人询价回交")}
                      draftable={false}
                      onSaved={() =>
                        setHandoff((old) => ({
                          ...old,
                          [p.id]: Object.keys(p.data.quantities as Dict)[0],
                        }))
                      }
                    >
                      {note("撤回原因")}
                      <p>
                        {translateUi(
                          "撤回后保留销售价、报价、选商、厂价及回交说明，返回整体覆核；修改后重新回交。发起人已确认全部询价资料后不能撤回。",
                        )}
                      </p>
                    </QuotationForm>
                  </RecallActions>
                )}
              </Card>
            );
          })}
        {state.can_confirm && (
          <QuotationForm
            order={order}
            reload={reload}
            action="quotation-confirm"
            title={translateUi("确认全部询价资料，准备打印送审")}
            draftable={false}
          >
            {note("發起人核對說明")}
          </QuotationForm>
        )}
        {!state.packets.some((p) => p.can_start || p.can_edit || p.can_recall_return) &&
          !state.can_confirm && (
            <p className="muted">
              <LocalizedText text={"目前为查阅状态，请依上方申请表确认进度及已提交结果。"} />
            </p>
          )}
      </Card>
    </DirtyBoundary>
  );
}

export default SimpleQuotation;
