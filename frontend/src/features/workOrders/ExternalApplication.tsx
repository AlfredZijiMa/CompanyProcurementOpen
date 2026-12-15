import { DetailsCollapse } from "../../components/DetailsDisclosure";
import RecallActions from "./RecallActions";
import { stoneSummary } from "./stoneSummary";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "./quantity";
import { formatDateTime } from "../../utils/dateFormat";
import SubmissionError from "../../components/SubmissionError";
import StoneQuantity from "./StoneQuantity";
import ExternalRevision from "./ExternalRevision";
import { ExclamationCircleOutlined } from "@ant-design/icons";
import { useSubmissionReview } from "./SubmissionReview";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { useRef as useSubmissionRef } from "react";
import { needsActionReview } from "./taskWorkspace";
import { Button, actionConfirmation, workflowIntent } from "../../components/ActionButton";
import { useState } from "react";
import { Alert, App, Card, Checkbox, Descriptions, Form, Input, Select, Space, Table } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { api, errorMessage } from "../../api/client";
import { label, newKey } from "./domain";
import type { Dict, Row } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import { useNavigate } from "react-router-dom";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";

export interface Signoff extends Row {
  handlers?: string[];
  signer: string | null;
  can_sign: boolean;
  is_my_room?: boolean;
  can_recall?: boolean;
}
export interface ExternalState {
  direct_diamond?: boolean;
  can_amend?: boolean;
  application: Row | null;
  request_draft?: Dict;
  signatures: Signoff[];
  can_start: boolean;
  can_submit: boolean;
  can_revise: boolean;
  can_discard: boolean;
  can_recall_application: boolean;
  can_remind: boolean;
  can_recall_submission?: boolean;
}
export interface WorkflowProgress {
  nodes: string[];
  current: number;
  percent: number;
  detail: string;
}

export default function ExternalApplication({
  order,
  reload,
  showShortages = true,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
  showShortages?: boolean;
}) {
  const translateUi = useTranslation();

  const state = order.inquiry.external;
  const { modal, message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const [dirty, setDirty] = useState(false);
  const allow = useUnsavedChanges(dirty);
  const review = useSubmissionReview(order, "external-start", {}, reload);
  const [requestForm] = Form.useForm();
  const confirmed = Form.useWatch("confirmed", requestForm) === true;
  const [submitForm] = Form.useForm();
  const submitReview = useSubmissionReview(order, "external-submit", {}, reload);
  if (!state) return null;
  const submitting = useSubmissionRef(false);
  async function send(action: string, values: Dict): Promise<string> {
    if (submitting.current) return "正在提交，請稍候";
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await api.post(
        `/work-inquiries/${order.id}/${action}`,
        { expected_version: order.version, ...values },
        { headers: { "Idempotency-Key": newKey() } },
      );
      window.dispatchEvent(new Event("notifications-updated"));
      setDirty(false);
      if (action === "discard-demand") allow();
      if (action === "discard-demand") navigate("/work-orders");
      else await reload();
      void message.success(
        action === "external-submit"
          ? translateUiText("外購申請已提交，已按石種派發買手待詢價")
          : action === "revise-demand"
            ? translateUiText("已保留舊輪次，請編輯需求並重新派發")
            : action === "external-sign"
              ? translateUiText("簽回已提交並通知發起人")
              : translateUiText("操作已完成"),
      );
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
  function confirm(action: string, values: Dict, title: string, description: string) {
    if (!needsActionReview(workflowIntent(action, values.decision), action)) {
      void send(action, values);
      return;
    }
    const dialog = modal.confirm(
      actionConfirmation(
        {
          centered: true,
          title,
          content: description,
          okText: translateUi("确认"),
          cancelText: translateUi("返回检查"),
          okButtonProps: { danger: action === "discard-demand" },
          onOk: (close: () => void) => {
            dialog.update({
              okButtonProps: {
                className: `action-button-${workflowIntent(action, values.decision)}`,
                loading: true,
                disabled: true,
              },
              cancelButtonProps: { disabled: true },
            });
            void send(action, values).then((detail) => {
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
        workflowIntent(action, values.decision),
      ),
    );
  }
  const missing = order.inquiry.coverage.filter((c) => !c.fully_covered);
  const applicationItems =
    (state.application?.data.items as Dict[] | undefined) ??
    Array.from(
      new Map(
        state.signatures.map((r) => {
          const item = r.data.item as Dict;
          return [String(item.id), item] as const;
        }),
      ).values(),
    );
  const stoneNumbers = new Map(applicationItems.map((item, index) => [String(item.id), index + 1]));
  if (state.direct_diamond && !state.application)
    return (
      <Card title={translateUiText("確認外購並交買手")} className="section-card">
        <p>
          <LocalizedText
            text={"沿用各石房已完成的具名核查及簽回，不需再次查料或簽回。提交後交鑽石買手處理。"}
          />
        </p>
        {error && <SubmissionError type="error" role="alert" message={error} />}
        {missing.map((c) => {
          const l = order.lines.find((x) => x.id === c.line_id);
          return (
            <p key={c.line_id}>
              {stoneSummary(l)} <LocalizedText text={"· 尚缺"} />
              <StoneQuantity value={c.gap} unit={l?.unit} />
            </p>
          );
        })}
        {state.can_start ? (
          <Form
            form={requestForm}
            layout="vertical"
            disabled={busy}
            onValuesChange={() => setDirty(true)}
            onFinish={(v) => void send("external-start", v)}
          >
            <Form.Item name="remarks" label={translateUiText("申購備註（選填）")}>
              <Input.TextArea maxLength={4000} />
            </Form.Item>
            <Button type="primary" intent="save" htmlType="submit" loading={busy}>
              <LocalizedText text={"確認外購並交買手"} />
            </Button>
          </Form>
        ) : (
          <p>
            <LocalizedText text={"待必要石房核查完成後，由發起人確認外購。"} />
          </p>
        )}
      </Card>
    );
  return (
    <Form.Provider onFormChange={() => setDirty(true)}>
      <p className="task-submit-note">
        <LocalizedText text={"核对后提交即记录本人确认，并按所选结果交接。"} />
      </p>
      {error && (
        <SubmissionError
          className="section-card"
          role="alert"
          type="error"
          showIcon
          message={translateValue(error, translateUi)}
        />
      )}
      {!state.application && order.inquiry.internal?.cases.some((c) => c.pending_handlers?.length) && (
        <Alert
          className="section-card"
          type="warning"
          showIcon
          message={translateUi("前置事项尚未完成")}
          description={
            <>
              {order.inquiry.internal.cases.flatMap((c) =>
                (c.pending_handlers || []).map((h, i) => (
                  <p key={c.id + ":" + i}>
                    {translateUi("等待处理")}：{h.name} ·{" "}
                    {translateUi(internalPendingLabels[h.action] || h.action)}
                  </p>
                )),
              )}
              <p>{translateUi("请在右侧流程进度查看负责人及催办；完成前置事项后才可申请外购。")}</p>
            </>
          }
        />
      )}
      {showShortages &&
        !state.application &&
        order.inquiry.is_owner &&
        missing.length > 0 &&
        !["DRAFT", "WITHDRAWN", "REVISION_DRAFT"].includes(order.status) && (
          <Card
            title={
              <Space>
                <Tag color="orange">
                  <LocalizedText text={"尚有缺口"} />
                </Tag>
                <span>
                  {missing.length}
                  <LocalizedText text={" 条石料尚未满足需求"} />
                </span>
              </Space>
            }
            className="section-card inquiry-shortages"
          >
            <DetailsCollapse
              defaultActiveKey={missing.map((c) => c.line_id)}
              items={missing.map((c) => {
                const l = order.lines.find((v) => v.id === c.line_id)!;
                return {
                  key: l.id,
                  label: (
                    <Space wrap>
                      <strong className="stone-summary" title={stoneSummary(l)}>
                        {stoneSummary(l)}
                      </strong>
                      <Tag color="orange">
                        <LocalizedText text={"尚缺 "} />
                        {formatStoneQuantity(c.gap)} {l.unit}
                      </Tag>
                      <span>
                        <LocalizedText text={"已确认采用 "} />
                        {formatStoneQuantity(c.confirmed_quantity)}
                        <LocalizedText text={"／需求 "} />
                        {formatStoneQuantity(l.quantity)}
                      </span>
                    </Space>
                  ),
                  children: (
                    <Descriptions
                      column={{ xs: 1, md: 2 }}
                      items={[
                        { key: "description", label: translateUi("品质要求"), children: l.description },
                        {
                          key: "specification",
                          label: translateUi("规格"),
                          children:
                            [l.data.shape, l.data.size, l.data.grade, l.data.specification]
                              .filter(Boolean)
                              .join("／") || "—",
                        },
                        {
                          key: "query",
                          label: translateUi("本轮确认石房"),
                          children: (order.inquiry.room_targets?.[l.id] || order.inquiry.query_rooms)
                            .map(label)
                            .join("、"),
                        },
                        {
                          key: "result",
                          label: translateUi("石房回复"),
                          children:
                            order.inquiry.replies
                              .filter((r) => r.line_id === l.id)
                              .map(
                                (r) =>
                                  `${label(r.data.room)}：${r.data.result === "NONE" ? "不具備" : "具備候選石料"}${r.data.comment ? " · " + String(r.data.comment) : ""}`,
                              )
                              .join("；") || "待回覆",
                        },
                      ]}
                    />
                  ),
                };
              })}
            />
          </Card>
        )}
      {(state.can_start || state.application) && (
        <Card
          className="section-card"
          title={translateUi(
            state.direct_diamond
              ? "外购申请记录"
              : state.application
                ? "石房签回状态"
                : "外购申请与石房签回",
          )}
        >
          <Alert
            className="section-card"
            showIcon
            type="info"
            message={translateUi("按剩余缺口申购")}
            description={translateUi(
              state.can_start
                ? "请核对需求、已确认采用量及最终外购缺口。"
                : state.direct_diamond
                  ? "已沿用本轮石房核查结果，无需再次签回。外购提交后由钻石买手处理询价；如老板已在线下指定并批准，可由发起人登记。"
                  : "石房正式提交核查结果即完成签回。发起人按最终缺口确认外购，再提交给买手。",
            )}
          />
          {state.can_start && (
            <>
              <Table
                size="small"
                pagination={false}
                rowKey="line_id"
                scroll={{ x: 600 }}
                dataSource={order.inquiry.coverage}
                columns={[
                  {
                    title: translateUi("石料"),
                    key: "stone",
                    render: (_, c) => {
                      const l = order.lines.find((v) => v.id === c.line_id);
                      return (
                        <>
                          <strong>{l?.stone_type}</strong>
                          <div>{l?.description}</div>
                        </>
                      );
                    },
                  },
                  {
                    title: translateUi("需求量"),
                    key: "required",
                    render: (_, c) => {
                      const l = order.lines.find((v) => v.id === c.line_id);
                      return <StoneQuantity value={l?.quantity} unit={l?.unit} />;
                    },
                  },
                  {
                    title: translateUi("已确认采用量"),
                    key: "confirmed",
                    render: (_, c) => {
                      const l = order.lines.find((v) => v.id === c.line_id);
                      return <StoneQuantity value={c.confirmed_quantity} unit={l?.unit} />;
                    },
                  },
                  {
                    title: translateUi("外购缺口"),
                    key: "gap",
                    render: (_, c) => {
                      const l = order.lines.find((v) => v.id === c.line_id);
                      return (
                        <Tag color={c.fully_covered ? "green" : "orange"}>
                          <StoneQuantity value={c.gap} unit={l?.unit} />
                        </Tag>
                      );
                    },
                  },
                ]}
              />
              {(order.inquiry.internal?.cases || [])
                .filter((c) => c.status !== "CHECKING")
                .map((c) => {
                  const checks = c.checks.filter((check) => check.status === "CONFIRMED");
                  if (!checks.length) return null;
                  return (
                    <DetailsCollapse
                      key={c.id}
                      className="inquiry-draft-preview"
                      defaultActiveKey={checks.map((check) => check.id)}
                      items={checks.map((check) => {
                        const line = order.lines.find((item) => item.id === check.line_id);
                        const offers = (check.data.offers as Dict[] | undefined) || [];
                        const resultLabels: Record<string, string> = {
                          NONE: "不具备",
                          AVAILABLE: "可直接用",
                          REWORK: "可改造",
                          MIXED: "可用＋可改造",
                        };
                        return {
                          key: check.id,
                          label: (
                            <Space wrap>
                              <strong>{stoneSummary(line)}</strong>
                              <span>
                                {c.assignee} · {translateUi("已提交核查结果")}
                              </span>
                            </Space>
                          ),
                          children: offers.length ? (
                            <Table<Dict>
                              size="small"
                              pagination={false}
                              scroll={{ x: 720 }}
                              dataSource={offers.map((offer, index) => ({
                                ...offer,
                                key: String(offer.id ?? index),
                              }))}
                              columns={[
                                {
                                  title: translateUi("配石方式"),
                                  render: (_, o) =>
                                    translateUi(o.kind === "REWORK" ? "可改造" : "可直接用"),
                                },
                                {
                                  title: translateUi("实际石种"),
                                  render: (_, o) =>
                                    [
                                      o.stone_type,
                                      o.shape,
                                      o.size,
                                      o.grade,
                                      o.specification,
                                      o.description,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ") || "—",
                                },
                                {
                                  title: translateUi("供料石房"),
                                  render: (_, o) =>
                                    [
                                      o.supply_room && translateUi(label(o.supply_room)),
                                      o.source_reference,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ") || "—",
                                },
                                {
                                  title: translateUi("确认可供量"),
                                  render: (_, o) => <StoneQuantity value={o.quantity} unit={o.unit} />,
                                },
                                {
                                  title: translateUi("改造原料数量"),
                                  render: (_, o) =>
                                    o.kind === "REWORK" && o.input_quantity != null ? (
                                      <StoneQuantity value={o.input_quantity} unit={o.input_unit} />
                                    ) : (
                                      "—"
                                    ),
                                },
                              ]}
                            />
                          ) : (
                            translateUi(
                              resultLabels[String(check.data.result)] ||
                                String(check.data.result || "—"),
                            )
                          ),
                        };
                      })}
                    />
                  );
                })}
              <Form
                form={requestForm}
                name="external-request"
                initialValues={{ remarks: review.values?.remarks ?? state.request_draft?.remarks }}
                disabled={busy}
                layout="vertical"
                onFinish={(v) => void send("external-start", v)}
              >
                <Form.Item
                  name="confirmed"
                  valuePropName="checked"
                  rules={[
                    {
                      validator: (_, v) =>
                        v === true
                          ? Promise.resolve()
                          : Promise.reject(new Error(translateUi("请确认发起外购流程"))),
                    },
                  ]}
                >
                  <Checkbox>{translateUi("我已核对剩余缺口，确认发起外购流程")}</Checkbox>
                </Form.Item>
                <Form.Item name="remarks" label={translateUi("申购说明（选填）")}>
                  <Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={4000} />
                </Form.Item>
                <Button type="primary" htmlType="submit" disabled={!confirmed} loading={busy}>
                  {translateUi("发起外购申请")}
                </Button>
              </Form>
            </>
          )}
          {state.application && (
            <>
              {applicationItems.length > 0 && (
                <Table<Dict>
                  className="section-card"
                  size="small"
                  pagination={false}
                  rowKey={(item) => String(item.id)}
                  scroll={{ x: 560 }}
                  dataSource={applicationItems}
                  columns={[
                    {
                      title: translateUi("石料明细"),
                      render: (_, item, index) => (
                        <>
                          <strong>
                            {translateUi("石料")} {index + 1} · {stoneSummary(item)}
                          </strong>
                          <div>
                            {[item.description, (item.data as Dict | undefined)?.specification]
                              .filter(Boolean)
                              .map(String)
                              .join(" · ")}
                          </div>
                          {!!item.amendment_note && (
                            <div>
                              {translateUi("申購補充說明")} · {String(item.amendment_note)}{" "}
                              {String(item.amendment_reference || "")}
                            </div>
                          )}
                        </>
                      ),
                    },
                    {
                      title: translateUi("外购缺口"),
                      render: (_, item) => (
                        <StoneQuantity value={String(item.gap)} unit={String(item.unit)} />
                      ),
                    },
                  ]}
                />
              )}

              <Space wrap className="section-card">
                <strong>{String(state.application.data.number)}</strong>
                <Tag
                  color={
                    state.application.status === "RETURNED"
                      ? "red"
                      : state.application.status === "READY"
                        ? "green"
                        : "blue"
                  }
                >
                  {
                    (
                      {
                        REVISING: translateUi("局部修訂中"),
                        SIGNING: "等待石房簽回",
                        RETURNED: "已退回，請核對原因",
                        READY: "簽回齊備，待發起人提交",
                        SUBMITTED: "外購申請已提交，必要石房簽回已完成",
                      } as Record<string, string>
                    )[state.application.status]
                  }
                </Tag>
              </Space>
              {state.signatures.length > 0 && (
                <Table<Signoff>
                  size="small"
                  pagination={false}
                  rowKey="id"
                  scroll={{ x: 640 }}
                  dataSource={state.signatures}
                  columns={[
                    { key: "room", title: translateUi("石房"), render: (_, r) => label(r.data.room) },
                    {
                      key: "stone",
                      title: translateUi("石料"),
                      render: (_, r) => stoneNumbers.get(String((r.data.item as Dict).id)),
                    },
                    {
                      key: "status",
                      title: translateUi("签回状态"),
                      render: (_, r) => (
                        <Space wrap>
                          <Tag
                            color={
                              r.status === "CONFIRMED"
                                ? "green"
                                : r.status === "RETURNED"
                                  ? "red"
                                  : "orange"
                            }
                          >
                            {translateUi(
                              r.status === "CONFIRMED"
                                ? "已确认"
                                : r.status === "RETURNED"
                                  ? "已退回"
                                  : "待签回",
                            )}
                          </Tag>
                          {!!r.data.source_reply_id && translateUi("核查签回")}
                        </Space>
                      ),
                    },
                    {
                      key: "person",
                      title: translateUi("签回人"),
                      render: (_, r) =>
                        r.status === "PENDING" && r.handlers?.length ? (
                          <>
                            {translateUi("待签回人员")} · {r.handlers.join("、")}
                          </>
                        ) : (
                          r.signer || "—"
                        ),
                    },
                    {
                      key: "time",
                      title: translateUi("签回时间"),
                      render: (_, r) =>
                        r.data.signed_at ? formatDateTime(r.data.signed_at) + " HKT" : "—",
                    },
                    ...(state.signatures.some((r) => r.data.remarks || r.data.reference)
                      ? [
                          {
                            key: "notes",
                            title: translateUi("备注"),
                            render: (_: unknown, r: Signoff) => (
                              <>
                                {String(r.data.remarks || "")}
                                {!!r.data.reference && (
                                  <div>
                                    {translateUi("核对参考：")}
                                    {String(r.data.reference)}
                                  </div>
                                )}
                              </>
                            ),
                          },
                        ]
                      : []),
                  ]}
                />
              )}
              {state.signatures
                .filter((r) => r.can_sign || r.can_recall)
                .map((r) => (
                  <section className="section-card" key={r.id}>
                    <strong>
                      {label(r.data.room)} · {translateUi("石料")}{" "}
                      {stoneNumbers.get(String((r.data.item as Dict).id))}
                    </strong>
                    {r.can_sign ? (
                      <SignForm
                        initialValues={r.data.draft as Dict | undefined}
                        disabled={busy}
                        onFinish={(v) => void send("external-sign", { ...v, signoff_id: r.id })}
                      />
                    ) : (
                      <RecallActions>
                        <Button
                          disabled={busy}
                          onClick={() =>
                            confirm(
                              "external-recall-sign",
                              { signoff_id: r.id },
                              translateUi("撤回本人签回"),
                              translateUi("撤回后保留已填资料，修改后重新提交。"),
                            )
                          }
                        >
                          {translateUi("撤回本人签回")}
                        </Button>
                      </RecallActions>
                    )}
                  </section>
                ))}
              {state.can_submit && (
                <>
                  {submitReview.error && (
                    <SubmissionError type="error" showIcon message={translateUi(submitReview.error)} />
                  )}
                  <Form
                    form={submitForm}
                    initialValues={submitReview.values}
                    name="external-submit"
                    layout="vertical"
                    disabled={busy || submitReview.busy}
                    onFinish={(v) => void send("external-submit", { ...submitReview.values, ...v })}
                  >
                    <Form.Item name="remarks" label={translateUi("提交说明（选填）")}>
                      <Input.TextArea maxLength={4000} />
                    </Form.Item>
                    <Space>
                      <Button
                        intent="save"
                        htmlType="button"
                        loading={submitReview.busy}
                        onClick={async () => {
                          if (
                            await submitReview.save({
                              ...submitReview.values,
                              ...submitForm.getFieldsValue(),
                            })
                          ) {
                            setDirty(false);
                            void message.success(translateUi("已保存"));
                          }
                        }}
                      >
                        {translateUi("保存")}
                      </Button>
                      <Button type="primary" htmlType="submit" loading={busy}>
                        {translateUi("提交")}
                      </Button>
                    </Space>
                  </Form>
                </>
              )}
              {(state.can_recall_application || state.can_recall_submission) && (
                <RecallActions>
                  {state.can_recall_application && (
                    <Form
                      layout="vertical"
                      onFinish={(v) =>
                        confirm(
                          "external-recall",
                          v,
                          "撤回待簽回申請？",
                          "僅所有石房尚未簽回時允許撤回；核查原始記錄仍保留。",
                        )
                      }
                    >
                      <Form.Item
                        name="remarks"
                        label={translateUi("撤回原因")}
                        rules={[{ required: true, whitespace: true }]}
                      >
                        <Input maxLength={4000} />
                      </Form.Item>
                      <Button htmlType="submit" danger loading={busy}>
                        <LocalizedText text={"撤回外购申请"} />
                      </Button>
                    </Form>
                  )}
                  {state.can_recall_submission && (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        confirm(
                          "external-recall-submission",
                          {},
                          translateUi("撤回外购提交"),
                          translateUi("撤回后可编辑提交说明，石房签回记录保留。"),
                        )
                      }
                    >
                      {translateUi("撤回外购提交")}
                    </Button>
                  )}
                </RecallActions>
              )}
            </>
          )}
        </Card>
      )}
      {state.application?.status === "REVISING" && (
        <ExternalRevision order={order} busy={busy} send={send} />
      )}
      {!!(state.application?.data.revision_history as Dict[] | undefined)?.length && (
        <DetailsCollapse
          className="section-card"
          items={[
            {
              key: "amendments",
              label: translateUi("外購申請修訂歷史"),
              children: (state.application!.data.revision_history as Dict[]).map((h) => (
                <Card
                  key={String(h.revision)}
                  size="small"
                  className="section-card"
                  title={`${translateUi("版次")} ${h.revision}`}
                >
                  <p>
                    {String(h.at)} · {String(h.reason)}
                  </p>
                  {(h.after_items as Dict[])
                    .filter((i) => (h.line_ids as string[]).includes(String(i.id)))
                    .map((i) => (
                      <div key={String(i.id)}>
                        <strong className="stone-summary" title={stoneSummary(i)}>
                          {stoneSummary(i)}
                        </strong>
                        <p style={{ whiteSpace: "pre-wrap" }}>
                          {String(i.amendment_note || "")}
                          <br />
                          {String(i.amendment_reference || "")}
                        </p>
                      </div>
                    ))}
                </Card>
              )),
            },
          ]}
        />
      )}
      {(state.can_revise || state.can_discard) && (
        <Card
          className="section-card inquiry-shortages"
          style={{
            borderColor: "var(--ant-color-error, #a92d32)",
            background: "var(--ant-color-error-bg, #fff2f0)",
          }}
          title={
            <Space wrap style={{ color: "var(--ant-color-error, #a92d32)" }}>
              <ExclamationCircleOutlined />
              {translateUi("危险操作：整张工单撤回／作废")}
            </Space>
          }
        >
          <Alert
            className="section-card"
            type="error"
            showIcon
            message={translateUi("以下操作影响整张工单，请谨慎操作")}
            description={
              <>
                <p>
                  {translateUi(
                    "撤回整单：工单将回到最初填写石料的修订草稿阶段，终止当前流程并取消未完成待办；当前外购申请及签回不再用于继续流转，修改后须重新提交。",
                  )}
                </p>
                <p>
                  {translateUi(
                    "核查历史不会删除。未变更的石料可选择保留原确认及采用量；新增、变更或未保留确认的石料须重新核查，不会自动沿用全部已完成结果。",
                  )}
                </p>
                <p>
                  {translateUi(
                    "作废整单：终止整张工单并从业务清单移除，不会返回编辑；历史核查、签回及审计记录保留。",
                  )}
                </p>
              </>
            }
          />
          <Form
            name="external-lifecycle"
            layout="vertical"
            onFinish={(v) =>
              confirm(
                "revise-demand",
                v,
                "确认撤回整张工单并修改需求？",
                "工单将回到填写石料的修订草稿阶段，当前流程终止，未完成待办取消，当前外购申请及签回不再用于流转。历史保留；只有未变更且选择保留确认的石料可沿用原确认及采用量，其他项须重新核查。修改后须重新提交。",
              )
            }
          >
            <Form.Item
              name="remarks"
              label={translateUi("变更／作废原因")}
              rules={[{ required: true, whitespace: true }]}
            >
              <Input.TextArea maxLength={4000} />
            </Form.Item>
            <Form.Item shouldUpdate noStyle>
              {({ validateFields }) => (
                <Space wrap>
                  {state.can_revise && order.status !== "REVISION_DRAFT" && (
                    <Button htmlType="submit" loading={busy}>
                      <LocalizedText text={"撤回整单并修改需求"} />
                    </Button>
                  )}
                  {state.can_discard && (
                    <Button
                      intent="delete"
                      danger
                      loading={busy}
                      onClick={() =>
                        void validateFields()
                          .then((v) =>
                            confirm(
                              "discard-demand",
                              v,
                              "確認將整張工單作廢並刪除？",
                              "工單及待辦會從業務清單移除；歷史核查、簽回及稽核記錄保留。",
                            ),
                          )
                          .catch(() => undefined)
                      }
                    >
                      <LocalizedText text={"作废整张工单"} />
                    </Button>
                  )}
                </Space>
              )}
            </Form.Item>
          </Form>
        </Card>
      )}
    </Form.Provider>
  );
}

export function SignForm({
  disabled,
  onFinish,
  initialValues,
}: {
  initialValues?: Dict;
  disabled: boolean;
  onFinish: (v: Dict) => void;
}) {
  const translateUi = useTranslation();

  const [form] = Form.useForm();
  const decision = Form.useWatch("decision", form);
  return (
    <Form
      className="external-signoff-form"
      initialValues={{
        ...initialValues,
        decision: initialValues?.decision || "CONFIRMED",
        remarks: [initialValues?.remarks, initialValues?.reference].filter(Boolean).join("\n"),
      }}
      form={form}
      layout="vertical"
      disabled={disabled}
      onFinish={(values) => onFinish({ ...values, verified: true })}
    >
      <Form.Item name="decision" label={translateUi("签回结果")} rules={[{ required: true }]}>
        <Select
          options={[
            { value: "CONFIRMED", label: translateUi("核对无误，确认申购") },
            { value: "RETURNED", label: translateUi("资料有误，退回发起人") },
          ]}
        />
      </Form.Item>
      <Form.Item name="remarks" label={translateUi("備註／簽回說明（選填）")}>
        <Input.TextArea maxLength={4000} />
      </Form.Item>
      <Button intent={workflowIntent("external-sign", decision)} type="primary" htmlType="submit">
        <LocalizedText text={"提交本项签回"} />
      </Button>
      <small className="task-submit-note">{translateUi("提交即确认已核对石种、规格及缺口数量。")}</small>
    </Form>
  );
}
import { internalPendingLabels } from "./InternalSourcing";
