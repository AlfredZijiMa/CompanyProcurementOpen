import RecallActions from "./RecallActions";
import { stoneSummary } from "./stoneSummary";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "./quantity";
import SubmissionError from "../../components/SubmissionError";
import { stoneQuantityPrecision } from "./quantity";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { useRef as useSubmissionRef } from "react";
import { needsActionReview } from "./taskWorkspace";
import { Button, actionConfirmation, workflowIntent } from "../../components/ActionButton";
import { useState } from "react";
import { Alert, App, Card, Checkbox, Form, Input, InputNumber, Space, Steps } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { RollbackOutlined } from "@ant-design/icons";
import { api, errorMessage } from "../../api/client";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { newKey } from "./domain";
import type { Dict, Row } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import { InquiryRoomReply } from "./InquirySupply";

export interface InternalCase extends Row {
  handoff_complete?: boolean;
  pending_handlers?: { name: string; action: string }[];
  can_remind?: boolean;
  assignee: string;
  checks: Row[];
  can_check: boolean;
  can_ship: boolean;
  can_receive: boolean;
  can_request_purchase: boolean;
  can_begin_check?: boolean;
  can_begin_receive?: boolean;
  can_recall_ship?: boolean;
  can_return_check?: boolean;
  can_complete?: boolean;
  can_update_tracking?: boolean;
}
export interface InternalState {
  start_draft?: Dict;
  started: boolean;
  cases: InternalCase[];
  can_start: boolean;
  can_cancel: boolean;
  purchase_requests: Row[];
}
const states: Record<string, string> = {
  CHECKING: "待具名核對",
  READY_TO_SHIP: "符合條件，待發料",
  IN_TRANSIT: "已發料，待發起人驗收",
  RECEIPT_ACCEPTED: "已驗收，待發料人確認",
  RECEIVED: "內調交收已辦結",
  PURCHASE_PENDING: "核查完成，待申请人覆核",
  PURCHASE_REQUESTED: "缺口採購申請草稿已建立",
};
export const internalStatusLabels = states;
export const internalStatusLabel = (c: Pick<InternalCase, "status" | "handoff_complete">) =>
  c.handoff_complete && c.status !== "RECEIVED"
    ? "核查已完成，缺口已转外购"
    : states[c.status] || "待确认";
export const internalPendingLabels: Record<string, string> = {
  internal_check: "完成具名核查",
  internal_ship: "确认发料及运输",
  internal_receive: "确认验收",
  internal_complete: "确认交收办结",
};

function CommandForm({
  order,
  action,
  caseRow,
  reload,
  children,
  title,
}: {
  order: InquiryOrder;
  action: string;
  caseRow?: InternalCase;
  reload: () => Promise<void>;
  children: React.ReactNode;
  title: string;
}) {
  const translateUi = useTranslation();

  const { modal, message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [form] = Form.useForm();
  useUnsavedChanges(dirty);
  const submitting = useSubmissionRef(false);
  const acknowledged = Form.useWatch("acknowledged", form) === true;
  async function send(values: Dict) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await api.post(
        `/work-inquiries/${order.id}/${action}`,
        { ...values, case_id: caseRow?.id, expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      form.resetFields();
      void message.success(translateUi("已保存流程記錄。"));
      window.dispatchEvent(new Event("notifications-updated"));
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      {error && <SubmissionError type="error" showIcon message={translateUi(error)} />}
      <div>
        <Form
          form={form}
          initialValues={
            action === "internal-start"
              ? order.inquiry.internal?.start_draft
              : action === "internal-ship" && caseRow
                ? {
                    shipped_confirmed: caseRow.data.shipped_confirmed,
                    delivery_number: caseRow.data.delivery_number,
                    tracking_number: caseRow.data.tracking_number,
                    transport_reference: caseRow.data.transport_reference,
                    process_number: caseRow.data.process_number,
                    remarks: caseRow.data.shipment_remarks,
                  }
                : undefined
          }
          name={`internal-${action}-${caseRow?.id || "order"}`}
          layout="vertical"
          disabled={busy}
          onValuesChange={() => setDirty(true)}
          scrollToFirstError
          onFinish={(v) =>
            action === "internal-start"
              ? void send({ acknowledged: v.acknowledged, remarks: v.remarks })
              : action === "internal-ship"
                ? void send({ ...v, shipped_confirmed: true })
                : action === "internal-receive"
                  ? void send({ ...v, receipt_confirmed: true })
                  : needsActionReview(workflowIntent(action), action)
                    ? modal.confirm(
                        actionConfirmation(
                          {
                            centered: true,
                            title,
                            content: translateUi("请核对明细后确认；操作及负责人将记录在原工单。"),
                            okText: translateUi("确认"),
                            cancelText: translateUi("继续编辑"),
                            onOk: () => send(v),
                          },
                          workflowIntent(action),
                        ),
                      )
                    : void send(v)
          }
        >
          {workflowIntent(action) !== "recall" && (
            <p className="task-submit-note">
              <LocalizedText text={"核对后点击下方操作，即记录本人确认并更新交接进度。"} />
            </p>
          )}
          {error && (
            <SubmissionError type="error" showIcon message={translateValue(error, translateUi)} />
          )}
          <div>
            {children}
            {action === "internal-start" && (
              <Form.Item name="remarks" label={translateUi("确认说明（选填）")}>
                <Input.TextArea rows={2} maxLength={4000} />
              </Form.Item>
            )}
            {action === "internal-start" && (
              <Form.Item
                name="acknowledged"
                valuePropName="checked"
                rules={[
                  {
                    validator: (_, value) =>
                      value === true
                        ? Promise.resolve()
                        : Promise.reject(new Error(translateUi("请先勾选确认开始具名核查"))),
                  },
                ]}
              >
                <Checkbox>{translateUi("我已知晓需要进行具名核查，确认开始核查。")}</Checkbox>
              </Form.Item>
            )}
            {!["internal-start", "internal-ship", "internal-receive"].includes(action) &&
              !(caseRow && action.endsWith("-start")) && (
                <Form.Item
                  name="remarks"
                  label={translateUi("操作说明")}
                  rules={[{ required: true, whitespace: true }]}
                >
                  <Input.TextArea rows={2} maxLength={4000} />
                </Form.Item>
              )}
            <Button
              disabled={action === "internal-start" && !acknowledged}
              intent={workflowIntent(action)}
              type={
                ["internal-return-check", "internal-recall-ship"].includes(action)
                  ? "default"
                  : "primary"
              }
              danger={action === "internal-recall-ship"}
              icon={
                ["internal-return-check", "internal-recall-ship"].includes(action) ? (
                  <RollbackOutlined />
                ) : undefined
              }
              htmlType="submit"
              loading={busy}
            >
              {action === "internal-start" ? translateUi("下一步") : title}
            </Button>
          </div>
        </Form>
      </div>
    </>
  );
}

export default function InternalSourcing({
  order,
  reload,
  caseId,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
  caseId?: string;
}) {
  const translateUi = useTranslation();

  const actions = internalPendingLabels;
  const state = order.inquiry.internal;
  if (!state || (!state.started && !state.can_start)) return null;
  return (
    <Card title={translateUi("具名找料与内调")} className="section-card">
      <Alert
        className="section-card"
        type="info"
        showIcon
        message={translateUi("有可用或可改造的石料时进入发料；没有可供石料时进入外购申请。")}
        description={translateUi("验收后直接办结，按实收可用量计算外购缺口。")}
      />
      {state.can_start && (
        <CommandForm
          order={order}
          action="internal-start"
          reload={reload}
          title={translateUi("按石种派给指定负责人")}
        >
          <LocalizedText text={"以工单已配置的买手责任拆分剩余需求；同一人沿用原帐号，不需重新登入。"} />
        </CommandForm>
      )}
      {state.cases
        .filter(
          (c) => order.inquiry.is_owner || !state.cases.some((v) => v.id === caseId) || c.id === caseId,
        )
        .map((c) => {
          const offers: Dict[] = c.checks.flatMap((r) =>
            ((r.data.offers as Dict[]) || []).map((o) => ({ ...o, line_id: r.line_id })),
          );
          const step = [
            "CHECKING",
            "READY_TO_SHIP",
            "IN_TRANSIT",
            "RECEIPT_ACCEPTED",
            "RECEIVED",
          ].indexOf(c.status);
          return (
            <Card
              key={c.id}
              className="section-card"
              size="small"
              title={translateValue(
                `${c.data.branch === "CRYSTAL" ? "晶石" : "鑽石／寶石／半寶石"} · ${c.assignee}`,
                translateUi,
              )}
              extra={<Tag color={c.handoff_complete ? "green" : "blue"}>{internalStatusLabel(c)}</Tag>}
            >
              {!!c.pending_handlers?.length && (
                <Alert
                  className="section-card"
                  type="warning"
                  showIcon
                  message={translateUi("前置事项尚未完成")}
                  description={
                    <Space wrap>
                      {c.pending_handlers.map((h, i) => (
                        <span key={i}>
                          {translateUi("等待处理")}：{h.name} ·{" "}
                          {translateUi(actions[h.action] || h.action)}
                        </span>
                      ))}
                    </Space>
                  }
                />
              )}
              {!c.handoff_complete &&
                !c.pending_handlers?.length &&
                ["PURCHASE_PENDING", "PURCHASE_REQUESTED"].includes(c.status) && (
                  <Alert
                    className="section-card"
                    type="info"
                    message={translateUi("等待发起人处理外购申请")}
                    description={order.inquiry.creator}
                  />
                )}
              {step < 0 ? (
                <Steps
                  className="section-card"
                  size="small"
                  current={c.handoff_complete ? 3 : 1}
                  status={c.handoff_complete ? "finish" : undefined}
                  items={[
                    { title: translateUi("具名核查完成") },
                    { title: translateUiText("需求尚未全部滿足") },
                    { title: translateUi("发起人处理外购申请") },
                  ]}
                />
              ) : (
                <Steps
                  className="section-card"
                  size="small"
                  current={step < 2 ? 0 : 1}
                  status={c.status === "RECEIVED" ? "finish" : undefined}
                  items={[{ title: translateUi("核查及发出") }, { title: translateUi("验收及办结") }]}
                />
              )}
              <p>
                <LocalizedText text={"本次待补："} />
                {order.lines
                  .filter((l) => (c.data.line_ids as string[]).includes(l.id))
                  .map(
                    (l) =>
                      `${l.stone_type} ${formatStoneQuantity((c.data.gaps as Record<string, string>)[l.id])} ${l.unit}`,
                  )
                  .join("；")}
              </p>
              {c.checks.map((r) => (
                <p key={r.id}>
                  {stoneSummary(order.lines.find((l) => l.id === r.line_id))}：
                  {r.data.result === "NONE" ? (
                    <Tag color="red">{translateUi("不具备")}</Tag>
                  ) : (
                    ((r.data.offers as Dict[]) || [])
                      .map(
                        (o) =>
                          `${o.source_reference} · ${o.kind === "REWORK" ? "可改造" : "可直接用"} ${formatStoneQuantity(o.quantity)} ${o.unit}／${o.weight ? formatStoneQuantity(o.weight) + " " + o.weight_unit : "—"}`,
                      )
                      .join("；")
                  )}
                </p>
              ))}
              {c.can_begin_check && (
                <CommandForm
                  key={c.id + ":internal-check-start"}
                  order={order}
                  caseRow={c}
                  action="internal-check-start"
                  reload={reload}
                  title={translateUi("开始具名核对")}
                >
                  <p>
                    <LocalizedText text={"确认开始后，上游不能撤回本次派单。"} />
                  </p>
                </CommandForm>
              )}
              {c.can_check && !c.can_begin_check && (
                <InquiryRoomReply order={order} room="具名核對" internalCase={c} reload={reload} />
              )}
              {c.can_ship && (
                <CommandForm
                  key={c.id + ":internal-ship"}
                  order={order}
                  caseRow={c}
                  action="internal-ship"
                  reload={reload}
                  title={translateUi("确认发出")}
                >
                  <Form.Item name="tracking_number" label={translateUi("快递单号（选填）")}>
                    <Input maxLength={120} />
                  </Form.Item>
                  <Form.Item name="transport_reference" label={translateUi("运输方式（选填）")}>
                    <Input maxLength={500} />
                  </Form.Item>
                </CommandForm>
              )}
              {c.can_return_check && (
                <RecallActions>
                  <CommandForm
                    key={c.id + ":internal-return-check"}
                    order={order}
                    caseRow={c}
                    action="internal-return-check"
                    reload={reload}
                    title={translateUi("返回修改核对结果")}
                  >
                    <p>
                      <LocalizedText
                        text={
                          "原有候选及备注会带回核查预览，确认提交后才生效；申请人需重新覆核更新后的结果，历史记录保留。"
                        }
                      />
                    </p>
                  </CommandForm>
                </RecallActions>
              )}
              {["IN_TRANSIT", "RECEIPT_ACCEPTED", "RECEIVED"].includes(c.status) && (
                <p>
                  <LocalizedText text={"送货单："} />
                  {String(c.data.delivery_number || "—")}
                  <LocalizedText text={"；快递单号："} />
                  {String(c.data.tracking_number || "未登記")}
                  <LocalizedText text={"；运输："} />
                  {String(c.data.transport_reference || "—")}
                </p>
              )}
              {c.status === "IN_TRANSIT" && (
                <Alert
                  type="info"
                  showIcon
                  className="section-card"
                  message={translateUi("等待工单发起人验收")}
                  description={translateUi("验收后直接办结，按实收可用量计算外购缺口。")}
                />
              )}
              {c.can_receive && (
                <CommandForm
                  key={c.id + ":internal-receive"}
                  order={order}
                  caseRow={c}
                  action="internal-receive"
                  reload={reload}
                  title={translateUi("确认验收并办结")}
                >
                  <p>{translateUi("请核对实收可用量，短收或品质不符时请调整数量。")}</p>
                  {offers.map((o, i) => (
                    <Card
                      key={String(o.id)}
                      size="small"
                      className="section-card"
                      title={translateValue(`${o.source_reference} · ${stoneSummary(o)}`, translateUi)}
                    >
                      <Form.Item name={["receipts", i, "offer_id"]} initialValue={o.id} hidden>
                        <Input />
                      </Form.Item>
                      <Space wrap>
                        <Form.Item
                          name={["receipts", i, "quantity"]}
                          initialValue={o.quantity}
                          label={translateValue(
                            translateUiText("實收符合需求可用量（{value0}）", { value0: o.unit }),
                            translateUi,
                          )}
                          rules={[{ required: true }]}
                        >
                          <InputNumber
                            min={0}
                            max={Number(o.quantity)}
                            precision={stoneQuantityPrecision(o.unit)}
                            stringMode
                          />
                        </Form.Item>
                        <Form.Item
                          name={["receipts", i, "weight"]}
                          initialValue={o.weight}
                          label={translateValue(
                            translateUiText("實收重量（{value0}）", { value0: o.weight_unit }),
                            translateUi,
                          )}
                        >
                          <InputNumber precision={2} min={0} stringMode />
                        </Form.Item>
                      </Space>
                      <Form.Item
                        name={["receipts", i, "weight_unit"]}
                        initialValue={o.weight_unit}
                        hidden
                      >
                        <Input />
                      </Form.Item>
                      {o.kind === "REWORK" && (
                        <Form.Item
                          noStyle
                          shouldUpdate={(previous, current) =>
                            previous.receipts?.[i]?.rework_completed !==
                            current.receipts?.[i]?.rework_completed
                          }
                        >
                          {({ getFieldValue }) => (
                            <Alert
                              type={
                                getFieldValue(["receipts", i, "rework_completed"]) === true
                                  ? "success"
                                  : "warning"
                              }
                              showIcon
                              message={translateUi("改造石料品质确认")}
                              description={
                                <Form.Item
                                  name={["receipts", i, "rework_completed"]}
                                  valuePropName="checked"
                                  style={{ marginBottom: 0 }}
                                >
                                  <Checkbox>
                                    {translateUi(
                                      "我已核对收到的改造石料，确认已完成改造且品质符合原需求。",
                                    )}
                                  </Checkbox>
                                </Form.Item>
                              }
                            />
                          )}
                        </Form.Item>
                      )}
                    </Card>
                  ))}
                </CommandForm>
              )}
              {!!(c.data.receipts as Dict[] | undefined)?.length && (
                <>
                  <p>
                    <LocalizedText text={"验收说明："} />
                    {String(c.data.receipt_remarks || "—")}
                  </p>
                  {(c.data.receipts as Dict[]).map((r) => (
                    <p key={String(r.offer_id)}>
                      {String(r.source_reference)} · {String(r.stone_type)}
                      <LocalizedText text={"：验收可用量 "} />
                      {String(r.quantity)} {String(r.unit)}
                      <LocalizedText text={"／重量 "} />
                      {String(r.weight ?? "—")} {String(r.weight_unit)}
                    </p>
                  ))}
                </>
              )}
              {c.status === "RECEIPT_ACCEPTED" && (
                <Alert
                  type="warning"
                  showIcon
                  className="section-card"
                  message={translateUi("已验收，待发料人确认后才办结交收")}
                />
              )}
              {c.can_complete && (
                <CommandForm
                  key={c.id + ":internal-complete"}
                  order={order}
                  caseRow={c}
                  action="internal-complete"
                  reload={reload}
                  title={translateUi("确认验收结果并办结交收")}
                >
                  <p>
                    <LocalizedText
                      text={"请核对上方验收数量与重量，确认后才合并可用量；仍有缺口则返回缺口处理。"}
                    />
                  </p>
                </CommandForm>
              )}
              {c.can_recall_ship && (
                <RecallActions>
                  <CommandForm
                    key={c.id + ":internal-recall-ship"}
                    order={order}
                    caseRow={c}
                    action="internal-recall-ship"
                    reload={reload}
                    title={translateUi("撤回发料")}
                  >
                    <p>
                      <LocalizedText text={"验收前可以撤回发料并重新确认发出。"} />
                    </p>
                  </CommandForm>
                </RecallActions>
              )}
            </Card>
          );
        })}
      {state.can_cancel && (
        <RecallActions>
          <CommandForm
            order={order}
            action="internal-cancel"
            reload={reload}
            title={translateUi("撤回未开始处理的具名派单")}
          >
            <p>
              <LocalizedText
                text={"所有指定负责人尚未开始处理才可撤回；任何一人开始后，上游不可回退。"}
              />
            </p>
          </CommandForm>
        </RecallActions>
      )}
    </Card>
  );
}
