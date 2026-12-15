import { formatStoneQuantity } from "./quantity";
import { useState } from "react";
import SettlementPicker from "./SettlementPicker";
import PartialSettlementSources, { type PartialSource } from "./PartialSettlementSources";
import { Alert, Card, Checkbox, Form, InputNumber, Space, Table, Tag } from "antd";
import Input from "../../components/DateInput";
import { Button } from "../../components/ActionButton";
import SubmissionError from "../../components/SubmissionError";
import { api, errorMessage } from "../../api/client";
import { useTranslation } from "../../i18n/LocalizedText";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { formatDate } from "../../utils/dateFormat";
import { newKey, type Dict, type Row } from "./domain";
import type { InquiryOrder } from "./Inquiry";

type Source = {
  order_id: string;
  po: string;
  batch_id: string;
  line_id: string;
  warehouse_number: string;
  delivery_number: string;
  description: string;
  size?: string;
  received: string;
  unused: string;
  retained: string;
  unit?: string;
  receipt_retained?: string;
  unit_price: string;
  currency: string;
  received_pieces?: number;
  returned_pieces?: number;
  retained_pieces?: number;
  pieces_recorded?: boolean;
};
type Invoice = {
  number: string;
  settlement_number: string;
  invoice_date: string;
  due_date: string;
  term_days: number;
  amount: string;
  currency: string;
  supplier: string;
  calculated_amount: string;
  calculated_due_date: string;
  remarks: string;
  issues: { field: string; original: string; calculated: string; source?: string }[];
  items: (Source & { original_line_amount?: string })[];
};
export interface CombinedState {
  can_create: boolean;
  available_sources?: PartialSource[];
  history?: Row[];
  record?: Row;
  members?: {
    id: string;
    number: string;
    po: string;
    room: string;
    accepted: boolean;
    reference_only?: boolean;
  }[];
  sources?: Source[];
  can_accept?: boolean;
  can_resolve?: boolean;
  can_edit?: boolean;
  can_submit?: boolean;
  can_close?: boolean;
  can_cancel?: boolean;
  lead_order_id?: string;
}

export default function CombinedSettlement({
  order,
  reload,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
}) {
  const t = useTranslation(),
    s = order.inquiry.combined_settlement!;
  const [createForm] = Form.useForm();
  const partial = Form.useWatch("partial", createForm),
    orderIds = Form.useWatch("order_ids", createForm) || [];
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [reason, setReason] = useState("");
  useUnsavedChanges(dirty);
  const invoice = s.record?.data.invoice as Invoice | undefined;
  const resolution = s.record?.data.difference_confirmation as
    | {
        confirmed_name: string;
        confirmed_at: string;
        items: { field: string; original: string; calculated: string; reason: string }[];
      }
    | undefined;
  const required = [{ required: true, message: t("请填写此栏") }];
  async function send(action: string, values: Dict = {}) {
    setBusy(true);
    setError("");
    try {
      await api.post(
        `/work-inquiries/${order.id}/settlement-${action}`,
        { ...values, confirmed: true, expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const labels: Record<string, string> = {
    CONSENT: "等待对应负责人审核",
    LINKED: "PO关联已确认",
    DRAFT: "结算草稿",
    PENDING_CONFIRMATION: "原单差异待确认",
    READY: "已核对，待结单",
    CLOSED: "已结单",
  };
  return (
    <Card title={t("多PO合并结算")}>
      {error && <SubmissionError message={error} />}
      <p>
        {t(
          "可选择相同石料大类、与本人流程关联的其他工单，不限供应商、单位或处理阶段。绑定须由对应负责人审核；已办结单只关联留存。",
        )}
      </p>
      {s.can_create && (
        <Form
          form={createForm}
          layout="vertical"
          disabled={busy}
          onValuesChange={(v) => {
            setDirty(true);
            if (v.order_ids) createForm.setFieldValue("source_keys", []);
          }}
          onFinish={(v) =>
            void send("create", {
              order_ids: v.order_ids,
              ...(v.partial ? { partial: true, source_keys: v.source_keys } : {}),
            })
          }
        >
          <Form.Item
            name="order_ids"
            label={t("选择关联工单")}
            rules={[{ required: true, type: "array", min: 1, message: t("请选择至少一张工单") }]}
          >
            <SettlementPicker orderId={order.id} disabled={busy} />
          </Form.Item>
          <Form.Item name="partial" valuePropName="checked">
            <Checkbox>{t("部分合并结算：只结算本次来源，保留整张PO继续处理")}</Checkbox>
          </Form.Item>
          {partial && (
            <Form.Item
              name="source_keys"
              label={t("选择本次收退货来源（每张PO至少一项）")}
              rules={[{ required: true, type: "array", min: 1, message: t("请选择收退货来源") }]}
            >
              <PartialSettlementSources
                orderId={order.id}
                orderIds={orderIds}
                current={s.available_sources || []}
              />
            </Form.Item>
          )}
          <Button type="primary" htmlType="submit" loading={busy}>
            {t("建立合并结算，等待对方确认")}
          </Button>
        </Form>
      )}
      {s.record && (
        <>
          {s.record.data.partial === true && (
            <Alert
              type="info"
              showIcon
              message={t("本次为部分结算，仅核销所选来源，不关闭整张PO。已结算来源不可重复开票或修改。")}
            />
          )}
          {s.record.data.link_only === true && (
            <Alert
              type="info"
              showIcon
              message={t(
                "本组为PO关联，各工单继续各自流程和发票结算，不合计不同供应商或单位的金额与数量。",
              )}
            />
          )}
          <Tag color={s.record.status === "PENDING_CONFIRMATION" ? "orange" : "blue"}>
            {t(labels[s.record.status] || s.record.status)}
          </Tag>
          <Table
            pagination={false}
            rowKey="id"
            dataSource={s.members}
            columns={[
              { title: "PO", dataIndex: "po" },
              { title: t("工单编号"), dataIndex: "number" },
              { title: t("石房"), dataIndex: "room" },
              {
                title: t("关联类型"),
                render: (_, r) => t(r.reference_only ? "已办结（仅关联留存）" : "结算来源"),
              },
              { title: t("本人确认"), render: (_, r) => t(r.accepted ? "已确认" : "待确认") },
            ]}
          />
          <Checkbox checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)}>
            {t("本人已核对来源PO和收退货资料")}
          </Checkbox>
          <Space wrap style={{ margin: "16px 0" }}>
            {s.can_accept && (
              <Button disabled={!confirmed || busy} onClick={() => void send("accept")}>
                {t("确认本PO加入合并结算")}
              </Button>
            )}
            {s.can_accept && (
              <>
                <Input
                  aria-label={t("拒绝原因")}
                  placeholder={t("拒绝原因")}
                  maxLength={1000}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <Button
                  danger
                  disabled={busy || !reason.trim()}
                  onClick={() => void send("reject", { reason: reason.trim() })}
                >
                  {t("拒绝关联")}
                </Button>
              </>
            )}
            {s.can_cancel && (
              <Button disabled={!confirmed || busy || dirty} onClick={() => void send("cancel")}>
                {t("取消合并，保留原工单")}
              </Button>
            )}
            <Button
              onClick={() =>
                window.open(
                  `/api/v1/work-inquiries/${order.id}/combined-summary.html`,
                  "_blank",
                  "noopener",
                )
              }
            >
              {t("打印合并结算汇总")}
            </Button>
          </Space>
          {s.record.data.link_only !== true && (
            <>
              <Table
                pagination={false}
                rowKey={(r) => r.batch_id + ":" + r.line_id}
                dataSource={s.sources}
                scroll={{ x: 700 }}
                columns={[
                  { title: "PO", dataIndex: "po" },
                  { title: t("石房入仓号"), dataIndex: "warehouse_number" },
                  { title: t("尺寸"), render: (_, r) => r.size || r.description },
                  { title: t("送货单"), dataIndex: "delivery_number" },
                  {
                    title: t("留用粒数"),
                    render: (_, r) => (r.pieces_recorded ? r.retained_pieces : "—"),
                  },
                  { title: t("留用 CT"), render: (_, r) => r.receipt_retained ?? r.retained },
                  { title: t("批准单价"), render: (_, r) => `${r.unit_price} / ${r.unit || "CT"}` },
                ]}
              />
              <p role="status">
                <strong>
                  {t("收量")} {(s.sources || []).reduce((n, r) => n + Number(r.received), 0).toFixed(2)}{" "}
                  CT − {t("退量")}{" "}
                  {(s.sources || []).reduce((n, r) => n + Number(r.unused), 0).toFixed(2)} CT ={" "}
                  {t("留用")}{" "}
                  {(s.sources || [])
                    .reduce((n, r) => n + Number(r.receipt_retained ?? r.retained), 0)
                    .toFixed(2)}{" "}
                  CT
                </strong>
              </p>
            </>
          )}
          {invoice && (
            <Alert
              style={{ margin: "16px 0" }}
              showIcon
              type={invoice.issues.length ? "warning" : "success"}
              message={`${t("原票总额")} ${invoice.currency} ${Number(invoice.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              description={
                <>
                  <p>
                    {t("计算总额")} {invoice.currency} {invoice.calculated_amount}
                  </p>
                  <p>
                    {t("原单到期日")} {formatDate(invoice.due_date)} · {t("计算到期日")}{" "}
                    {formatDate(invoice.calculated_due_date)}
                  </p>
                  {!!invoice.issues.length && (
                    <strong>
                      {t(
                        resolution
                          ? "差异已具名确认，原单与计算值均保留。"
                          : "差异待确认：保留原单数据，尚未核对通过，不可结单。",
                      )}
                    </strong>
                  )}
                </>
              }
            />
          )}
          {s.can_resolve && invoice && (
            <Card title={t("逐项确认原单差异")}>
              <p>{t("填写每项差异的实际核对依据。确认后保留原票金额及到期日，不自动结单。")}</p>
              <Form
                layout="vertical"
                disabled={busy}
                onFinish={(v) => void send("resolve", { reasons: v.reasons })}
              >
                {invoice.issues.map((issue, index) => (
                  <div key={index}>
                    <p>
                      <strong>
                        {t(
                          issue.field === "due_date"
                            ? "到期日差异"
                            : issue.field === "line_amount"
                              ? "发票行金额差异"
                              : "发票总额差异",
                        )}
                      </strong>{" "}
                      {issue.source || ""} · {t("原单值")} {issue.original} · {t("计算值")}{" "}
                      {issue.calculated}
                    </p>
                    <Form.Item
                      name={["reasons", index]}
                      label={t("确认依据")}
                      rules={[{ required: true, whitespace: true, message: t("请填写此栏") }]}
                    >
                      <Input.TextArea maxLength={2000} rows={2} />
                    </Form.Item>
                  </div>
                ))}
                <Form.Item
                  name="acknowledged"
                  valuePropName="checked"
                  rules={[
                    {
                      validator: (_, v) =>
                        v === true ? Promise.resolve() : Promise.reject(new Error(t("请核对并确认"))),
                    },
                  ]}
                >
                  <Checkbox>{t("本人已逐项核对，确认按原票金额及到期日结算")}</Checkbox>
                </Form.Item>
                <Button htmlType="submit" type="primary" loading={busy} disabled={dirty}>
                  {t("保存差异确认，进入待结单")}
                </Button>
              </Form>
            </Card>
          )}
          {resolution && (
            <Card title={t("差异确认记录")}>
              <p>
                {resolution.confirmed_name} · {formatDate(resolution.confirmed_at)}
              </p>
              {resolution.items.map((item, i) => (
                <p key={i}>
                  {item.original} / {item.calculated} · {item.reason}
                </p>
              ))}
            </Card>
          )}
          {s.can_edit && (
            <Form
              layout="vertical"
              disabled={busy}
              scrollToFirstError={{ block: "center", focus: true }}
              onValuesChange={() => setDirty(true)}
              initialValues={{
                ...invoice,
                line_amounts: Object.fromEntries(
                  (invoice?.items || []).map((i) => [
                    i.batch_id + ":" + i.line_id,
                    i.original_line_amount,
                  ]),
                ),
              }}
              onFinish={(v) => void send("save", { invoice: v })}
            >
              <Space wrap>
                <Form.Item name="settlement_number" label={t("结算单号")} rules={required}>
                  <Input />
                </Form.Item>
                <Form.Item
                  name="number"
                  label={t("供应商发票号")}
                  extra={t("填 Sales Invoice 的發票編號，例如 10002。明細中的 Memo No. 對應送貨單。")}
                  rules={required}
                >
                  <Input />
                </Form.Item>
                <Form.Item name="invoice_date" label={t("发票日期")} rules={required}>
                  <Input type="date" />
                </Form.Item>
                <Form.Item name="amount" label={t("原票总额")} rules={required}>
                  <InputNumber stringMode min={0} precision={2} />
                </Form.Item>
                <Form.Item name="term_days" label={t("原单账期（天）")} rules={required}>
                  <InputNumber min={1} max={730} precision={0} />
                </Form.Item>
                <Form.Item name="due_date" label={t("原单到期日")} rules={required}>
                  <Input type="date" />
                </Form.Item>
              </Space>
              <p>{t("原票行金额：如填写，请填齐全部行；不填写时仍保留原票总额与计算值的差异。")}</p>
              <Space wrap>
                {s.sources?.map((i) => (
                  <Form.Item
                    key={i.batch_id + ":" + i.line_id}
                    name={["line_amounts", i.batch_id + ":" + i.line_id]}
                    label={`${i.po} · ${i.warehouse_number} · ${formatStoneQuantity(i.retained)} ${i.unit || "CT"} × ${i.unit_price}`}
                  >
                    <InputNumber stringMode min={0} precision={2} />
                  </Form.Item>
                ))}
              </Space>
              <Form.Item name="remarks" label={t("原单差异及核对备注")}>
                <Input.TextArea rows={3} />
              </Form.Item>
              <Button htmlType="submit" type="primary" loading={busy} disabled={!confirmed}>
                {t("保存原单及差异")}
              </Button>
            </Form>
          )}
          <Space wrap style={{ marginTop: 16 }}>
            {s.can_submit && (
              <Button
                type="primary"
                disabled={!confirmed || busy || dirty || !invoice}
                onClick={() => void send("submit")}
              >
                {t("提交合并结算核对")}
              </Button>
            )}
            {s.can_close && (
              <Button
                type="primary"
                disabled={!confirmed || busy || dirty}
                onClick={() => void send("close")}
              >
                {t(
                  s.record.data.partial === true
                    ? "完成本次结算，保留PO继续处理"
                    : "验收并结清全部来源PO",
                )}
              </Button>
            )}
          </Space>
        </>
      )}
      {!!s.history?.length && (
        <Card size="small" title={t("已完成的部分结算")}>
          <Table
            pagination={false}
            rowKey="id"
            dataSource={s.history}
            columns={[
              {
                title: t("结算单号"),
                render: (_, r) => String((r.data.invoice as Invoice)?.settlement_number || "—"),
              },
              {
                title: t("原票总额"),
                render: (_, r) => {
                  const i = r.data.invoice as Invoice;
                  return `${i?.currency} ${i?.amount}`;
                },
              },
              {
                title: t("操作"),
                render: (_, r) => (
                  <Button
                    onClick={() =>
                      window.open(
                        `/api/v1/work-inquiries/${order.id}/combined-summary.html?settlement_id=${r.id}`,
                        "_blank",
                        "noopener",
                      )
                    }
                  >
                    {t("打印合并结算汇总")}
                  </Button>
                ),
              },
            ]}
          />
        </Card>
      )}
    </Card>
  );
}
