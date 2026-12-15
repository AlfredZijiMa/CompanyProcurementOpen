import OperationDateInput from "../../components/OperationDateInput";
import { supplierDisplay } from "./supplierDisplay";
import LfLots from "./LfLots";
import LfReceiptTotals from "./LfReceiptTotals";
import ReceiverAssignment from "./ReceiverAssignment";
import { lfDraft } from "./lfDraft";
import LfSheetTotals from "./LfSheetTotals";
import { formatDateTime } from "../../utils/dateFormat";
import Input from "../../components/DateInput";
import { useTranslation } from "../../i18n/LocalizedText";
import { useRef, useState } from "react";
import SubmissionError from "../../components/SubmissionError";
import { diamondProxyPayload } from "./diamondProxy";
import { Alert, App, Card, Checkbox, Form, InputNumber, Select, Space, Table } from "antd";
import { Button } from "../../components/ActionButton";
import { api, errorMessage } from "../../api/client";
import { newKey, type Dict, type Row } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";

export interface DiamondState {
  receivers?: { id: number; room: string; name: string }[];
  receipt_handler_id?: number;
  receipt_room?: string;
  can_assign_receiver?: boolean;
  mandate: Row | null;
  approved_items?: {
    line_id: string;
    supplier: string;
    price: string;
    currency: string;
    unit?: string;
  }[];
  sheets: (Row & { settled?: boolean })[];
  can_proxy: boolean;
  can_request: boolean;
  can_record_offline?: boolean;
  can_approve: boolean;
  can_receive: boolean;
  can_finish: boolean;
  can_print: boolean;
}

export default function DiamondCase({
  order,
  reload,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
}) {
  const t = useTranslation();
  const required = [{ required: true, message: t("請填寫此欄") }];
  const acknowledgement = (
    <Form.Item
      name="confirmed"
      valuePropName="checked"
      rules={[
        {
          validator: (_, v) =>
            v === true ? Promise.resolve() : Promise.reject(new Error(t("請先核對並確認"))),
        },
      ]}
    >
      <Checkbox>{t("本人已核對以上資料，確認保存")}</Checkbox>
    </Form.Item>
  );
  const s = order.inquiry.diamond_case!;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false);
  const [errorAttempt, setErrorAttempt] = useState(0);
  const [sheet] = Form.useForm();
  const receivedDate = Form.useWatch("received_date", sheet);
  useUnsavedChanges(dirty);
  const { message, modal } = App.useApp();
  const editorRef = useRef<HTMLDivElement>(null);
  const [editingSheet, setEditingSheet] = useState<string | undefined>(
    (order.data.lf_sheet_draft as Dict)?.sheet_id as string | undefined,
  );
  const editingRecord = s.sheets.find((r) => r.id === editingSheet);
  function clearSheet() {
    sheet.resetFields();
    sheet.setFieldsValue({
      ...Object.fromEntries(Object.keys(sheet.getFieldsValue(true)).map((k) => [k, undefined])),
      confirmed: false,
    });
    setEditingSheet(undefined);
    setDirty(false);
  }
  function editSheet(r: Row) {
    sheet.resetFields();
    sheet.setFieldsValue({
      ...Object.fromEntries(
        [
          "number",
          "line_id",
          "delivery_number",
          "stone_number",
          "received_date",
          "warehouse_date",
          "return_date",
          "shipping_date",
          "lots",
          "remarks",
          "tracking",
          "attachment_count",
        ].map((k) => [
          k,
          k === "lots"
            ? (r.data.lots as Dict[]).map((l) => ({ ...l, line_id: l.line_id || r.data.line_id }))
            : r.data[k],
        ]),
      ),
      sheet_id: r.id,
      confirmed: false,
    });
    setEditingSheet(r.id);
    setDirty(true);
    requestAnimationFrame(() => {
      editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      editorRef.current?.focus({ preventScroll: true });
    });
  }
  function cancelEdit() {
    modal.confirm({
      title: t("取消本次修改？"),
      content: t("恢复列表中的原记录，放弃本次未提交的修改。"),
      onOk: async () => {
        if ((order.data.lf_sheet_draft as Dict)?.sheet_id === editingSheet) {
          if (!(await send("sheet", { sheet: {}, draft: true })))
            throw new Error("Unable to clear draft");
        }
        clearSheet();
      },
    });
  }
  const mandate = s.mandate;
  const approved = (s.approved_items || mandate?.data.items || []) as {
    line_id: string;
    supplier: string;
    price: string;
    currency: string;
    unit?: string;
  }[];
  const proxyLines = order.lines.filter((l) =>
    (order.inquiry.room_targets?.[l.id] || []).includes("HK"),
  );
  const stoneLabel = (id: string) => {
    const l = order.lines.find((l) => l.id === id);
    return l
      ? [l.stone_type, l.data.shape, l.data.size, l.data.grade, l.description]
          .filter(Boolean)
          .join(" · ")
      : id;
  };
  async function send(action: string, values: Dict) {
    setBusy(true);
    setError("");
    try {
      await api.post(
        `/work-inquiries/${order.id}/diamond-${action}`,
        { ...values, expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      await reload();
      if (action !== "receiver") setDirty(false);
      if (action === "sheet" && !values.draft) {
        clearSheet();
        void message.success(t("收退货记录已保存，列表已更新。"));
      }
      window.dispatchEvent(new Event("notifications-updated"));
      return true;
    } catch (e) {
      setErrorAttempt((n) => n + 1);
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  function print(details = false) {
    window.open(
      `/api/v1/work-inquiries/${order.id}/diamond-summary.html${details ? "?details=1" : ""}`,
      "_blank",
      "noopener",
    );
  }
  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      {error && <SubmissionError key={errorAttempt} message={error} />}
      {s.can_print && (
        <Space>
          <Button onClick={() => print()}>{t("打印一頁工單彙總")}</Button>
          <Button onClick={() => print(true)}>{t("打印 LF 收退貨及分石表")}</Button>
        </Space>
      )}
      {s.can_proxy && (
        <Card title={t("本單 HK 代理核查")}>
          <p>{t("由發起人代理確認，系統保存你的姓名及代理原因，不會記作 HK 同事本人簽署。")}</p>
          <Form
            scrollToFirstError={{ block: "center", focus: true }}
            layout="vertical"
            disabled={busy}
            onValuesChange={() => setDirty(true)}
            onFinish={(v) => void send("proxy", diamondProxyPayload(v, proxyLines))}
            initialValues={{ rows: proxyLines.map(() => ({ result: "NONE" })) }}
          >
            {proxyLines.map((l, i) => (
              <Card key={l.id} size="small" title={stoneLabel(l.id)}>
                <Form.Item name={["rows", i, "result"]} label={t("HK 核查結果")} rules={required}>
                  <Select
                    options={[
                      { value: "NONE", label: t("沒有符合需求的庫存／替代料") },
                      { value: "AVAILABLE", label: t("有可直接使用的庫存") },
                    ]}
                  />
                </Form.Item>
                <Form.Item noStyle shouldUpdate>
                  {({ getFieldValue }) =>
                    getFieldValue(["rows", i, "result"]) === "AVAILABLE" ? (
                      <>
                        <Form.Item
                          name={["rows", i, "source"]}
                          label={t("庫存來源／位置")}
                          rules={required}
                        >
                          <Input />
                        </Form.Item>
                        <Form.Item
                          name={["rows", i, "quantity"]}
                          label={t("可用量 ({value0})", { value0: l.unit })}
                          rules={required}
                        >
                          <InputNumber precision={2} min={0.01} stringMode />
                        </Form.Item>
                      </>
                    ) : null
                  }
                </Form.Item>
                <Form.Item name={["rows", i, "comment"]} label={t("核查備註（選填）")}>
                  <Input />
                </Form.Item>
              </Card>
            ))}
            <Form.Item name="reason" label={t("本單代理原因／確認依據")} rules={required}>
              <Input.TextArea maxLength={1000} />
            </Form.Item>
            {acknowledgement}
            <Button htmlType="submit" loading={busy} type="primary">
              {t("保存 HK 代理核查")}
            </Button>
          </Form>
        </Card>
      )}
      {s.can_record_offline && (
        <Card title={t("特殊流程：登記老闆線下指定")}>
          <Alert
            type="warning"
            showIcon
            message={t("必須先與老闆溝通，確認已獲指定供應商及定價批准")}
            description={t(
              "此操作會跳過老闆線上審批，直接進入 LF 收退貨。工單及打印會標記為發起人代錄，並保留備註及實際操作人。",
            )}
          />
          <Form
            scrollToFirstError={{ block: "center", focus: true }}
            layout="vertical"
            disabled={busy}
            initialValues={{
              items: order.inquiry.quotation?.packets
                .flatMap((p) => Object.keys((p.data.quantities as Dict) || {}))
                .map((line_id) => ({ line_id, currency: "USD" })),
            }}
            onValuesChange={() => setDirty(true)}
            onFinish={(v) => void send("offline", v)}
          >
            <Form.List name="items">
              {(fields) => (
                <>
                  {fields.map((f) => (
                    <Card key={f.key} size="small">
                      <Form.Item noStyle shouldUpdate>
                        {({ getFieldValue }) => (
                          <strong>{stoneLabel(getFieldValue(["items", f.name, "line_id"]))}</strong>
                        )}
                      </Form.Item>
                      <Form.Item name={[f.name, "line_id"]} hidden>
                        <Input />
                      </Form.Item>
                      <Form.Item
                        name={[f.name, "supplier"]}
                        label={t("老闆指定供應商完整名稱")}
                        rules={required}
                      >
                        <Input maxLength={200} />
                      </Form.Item>
                      <Space wrap>
                        <Form.Item name={[f.name, "currency"]} label={t("幣種")} rules={required}>
                          <Select
                            style={{ width: 100 }}
                            options={["USD", "HKD", "CNY", "EUR"].map((value) => ({
                              value,
                              label: value,
                            }))}
                          />
                        </Form.Item>
                        <Form.Item
                          name={[f.name, "price"]}
                          label={t("老闆已批准單價／CT")}
                          rules={required}
                        >
                          <InputNumber min={0.0001} stringMode />
                        </Form.Item>
                      </Space>
                    </Card>
                  ))}
                </>
              )}
            </Form.List>
            <Form.Item
              name="remarks"
              label={t("與老闆確認的內容／依據及跳過審批備註（必填）")}
              rules={[...required, { whitespace: true }]}
            >
              <Input.TextArea rows={3} maxLength={4000} />
            </Form.Item>
            <Form.Item
              name="boss_contact_confirmed"
              valuePropName="checked"
              rules={[
                {
                  validator: (_, v) =>
                    v === true ? Promise.resolve() : Promise.reject(new Error(t("須先與老闆確認"))),
                },
              ]}
            >
              <Checkbox>{t("我已與老闆溝通，確認上述供應商及價格已獲批准")}</Checkbox>
            </Form.Item>
            {acknowledgement}
            <Button htmlType="submit" type="primary" loading={busy}>
              {t("登記線下指定並跳過老闆線上審批")}
            </Button>
          </Form>
        </Card>
      )}
      {s.can_request && (
        <Card title={t("另選：交老闆線上批准")}>
          <p>{t("若尚未在線下取得老闆指定及定價批准，可交老闆登入系統處理。")}</p>
          <Form
            scrollToFirstError={{ block: "center", focus: true }}
            disabled={busy}
            layout="vertical"
            onValuesChange={() => setDirty(true)}
            onFinish={(v) => void send("request", v)}
          >
            <Form.Item name="remarks" label={t("給老闆的備註（選填）")}>
              <Input.TextArea />
            </Form.Item>
            <Button htmlType="submit" type="primary" loading={busy}>
              {t("交老闆指定及批准")}
            </Button>
          </Form>
        </Card>
      )}
      {mandate && (
        <Card
          title={t("老闆指定採購 · {value0}", {
            value0: t(
              { PENDING: "待老闆確認", APPROVED: "已批准", RETURNED: "已退回" }[mandate.status] ||
                mandate.status,
            ),
          })}
        >
          {mandate.data.online_approval_skipped === true && (
            <Alert
              type="warning"
              showIcon
              message={t("特殊流程：已跳過老闆線上審批")}
              description={t("老闆線下指定，由發起人 {value0} 代錄；登記時間 {value1}。", {
                value0: String(mandate.data.recorded_name),
                value1: formatDateTime(mandate.data.recorded_at),
              })}
            />
          )}
          {mandate.data.online_approval_skipped !== true && (
            <p>
              {String(mandate.data.decision_name || mandate.data.requested_name || "")} ·{" "}
              {formatDateTime(mandate.data.decision_at || mandate.data.requested_at)}
            </p>
          )}
          {!!mandate.data.decision_remarks && <p>{String(mandate.data.decision_remarks)}</p>}
          {approved.map((i) => (
            <p key={i.line_id}>
              {stoneLabel(i.line_id)} · {supplierDisplay(i.supplier)} · {i.currency} {i.price}/
              {i.unit || "CT"}
            </p>
          ))}
          {s.can_approve && (
            <Form
              scrollToFirstError={{ block: "center", focus: true }}
              layout="vertical"
              disabled={busy}
              initialValues={{
                decision: "APPROVED",
                items: order.lines
                  .filter((l) =>
                    order.inquiry.coverage.some((c) => c.line_id === l.id && !c.fully_covered),
                  )
                  .map((l) => ({ line_id: l.id, currency: "USD" })),
              }}
              onValuesChange={() => setDirty(true)}
              onFinish={(v) => void send("decide", v)}
            >
              <Form.Item name="decision" label={t("處理結果")} rules={required}>
                <Select
                  options={[
                    { value: "APPROVED", label: t("指定供應商及定價批准") },
                    { value: "RETURNED", label: t("退回買手") },
                  ]}
                />
              </Form.Item>
              <Form.Item noStyle shouldUpdate>
                {({ getFieldValue }) =>
                  getFieldValue("decision") === "APPROVED" ? (
                    <Form.List name="items">
                      {(fields) => (
                        <>
                          {fields.map((f) => (
                            <Card
                              key={f.key}
                              size="small"
                              title={stoneLabel(getFieldValue(["items", f.name, "line_id"]))}
                            >
                              <Form.Item name={[f.name, "line_id"]} hidden>
                                <Input />
                              </Form.Item>
                              <Form.Item
                                name={[f.name, "supplier"]}
                                label={t("供應商完整名稱（不同公司分開登記）")}
                                rules={required}
                              >
                                <Input maxLength={200} />
                              </Form.Item>
                              <Space wrap>
                                <Form.Item
                                  name={[f.name, "currency"]}
                                  label={t("幣種")}
                                  rules={required}
                                >
                                  <Select
                                    style={{ width: 100 }}
                                    options={["USD", "HKD", "CNY", "EUR"].map((value) => ({
                                      value,
                                      label: value,
                                    }))}
                                  />
                                </Form.Item>
                                <Form.Item
                                  name={[f.name, "price"]}
                                  label={t("批准單價／CT")}
                                  rules={required}
                                >
                                  <InputNumber min={0.0001} stringMode />
                                </Form.Item>
                              </Space>
                            </Card>
                          ))}
                        </>
                      )}
                    </Form.List>
                  ) : null
                }
              </Form.Item>
              <Form.Item name="remarks" label={t("批准備註／退回原因")}>
                <Input.TextArea maxLength={4000} />
              </Form.Item>
              {acknowledgement}
              <Button htmlType="submit" type="primary" loading={busy}>
                {t("提交老闆確認")}
              </Button>
            </Form>
          )}
        </Card>
      )}
      {s.can_assign_receiver && (
        <ReceiverAssignment
          state={s}
          busy={busy}
          save={(id, room) => send("receiver", { user_id: id, room, confirmed: true })}
        />
      )}
      {s.can_receive && (
        <Card title={t("LF 收退貨及分石表")}>
          <div ref={editorRef} tabIndex={-1} style={{ scrollMarginTop: 110 }}>
            {editingRecord && (
              <Alert
                type="info"
                showIcon
                message={`${t("正在修改收退货表")} ${editingRecord.data.number}`}
                description={t("保存后更新同一笔记录；修改期间该记录暂不显示在下方列表。")}
                action={
                  <Button disabled={busy} onClick={cancelEdit}>
                    {t("取消修改")}
                  </Button>
                }
                style={{ marginBottom: 20 }}
              />
            )}
          </div>
          <Form
            scrollToFirstError={{ block: "center", focus: true }}
            form={sheet}
            layout="vertical"
            disabled={busy}
            initialValues={{ ...lfDraft((order.data.lf_sheet_draft as Dict) || {}), confirmed: false }}
            onValuesChange={() => setDirty(true)}
            onFinish={(v) =>
              void send("sheet", {
                sheet: (({ confirmed: _c, ...rest }) => rest)(v),
                confirmed: v.confirmed,
              })
            }
          >
            <Form.Item name="sheet_id" hidden>
              <Input />
            </Form.Item>
            <Form.Item name="number" label={t("收退貨表 No.（如 1000001）")} rules={required}>
              <Input readOnly={!!editingSheet} />
            </Form.Item>
            <Space wrap>
              <Form.Item name="delivery_number" label={t("供應商送貨單號（如 10003）")} rules={required}>
                <Input />
              </Form.Item>
              <Form.Item name="stone_number" label={t("香港上石號（如 D0001，選填）")}>
                <Input />
              </Form.Item>
            </Space>
            <Space wrap>
              {[
                ["received_date", t("實際收貨日期")],
                ["warehouse_date", t("入庫日期")],
                ["return_date", t("收退／留用最終確認日期")],
              ].map(([name, label]) => (
                <Form.Item key={name} name={name} label={label} rules={required}>
                  <OperationDateInput
                    references={
                      name === "received_date" ? [] : [{ label: "實際收貨日期", date: receivedDate }]
                    }
                  />
                </Form.Item>
              ))}
            </Space>
            <LfLots
              onUserChange={() => setDirty(true)}
              options={approved.map((i) => ({
                value: i.line_id,
                label: `${stoneLabel(i.line_id)} · ${supplierDisplay(i.supplier)} · ${i.currency} ${i.price}/${i.unit || "CT"}`,
              }))}
            />
            <Form.Item noStyle shouldUpdate>
              {({ getFieldValue }) => <LfReceiptTotals lots={getFieldValue("lots") || []} />}
            </Form.Item>
            <Space wrap>
              <Form.Item name="shipping_date" label={t("寄貨日期（選填）")}>
                <OperationDateInput />
              </Form.Item>
              <Form.Item name="tracking" label={t("速遞編號（選填）")}>
                <Input />
              </Form.Item>
              <Form.Item name="attachment_count" label={t("附供應商單據份數（選填）")}>
                <Input />
              </Form.Item>
            </Space>
            <Form.Item name="remarks" label={t("備註（選填）")}>
              <Input.TextArea />
            </Form.Item>
            {acknowledgement}
            <Space>
              <Button type="primary" htmlType="submit" loading={busy}>
                {t(editingSheet ? "保存修改并更新记录" : "核對並保存本張收退貨表")}
              </Button>
              <Button
                loading={busy}
                onClick={() => {
                  const { confirmed: _c, ...values } = sheet.getFieldsValue(true);
                  void send("sheet", { sheet: values, draft: true });
                }}
              >
                {t("暫存草稿")}
              </Button>
            </Space>
          </Form>
        </Card>
      )}
      {!!s.sheets.filter((r) => r.id !== editingSheet).length && (
        <Card title={t("已確認收退貨記錄")}>
          <Table
            pagination={false}
            rowKey="id"
            scroll={{ x: 650 }}
            dataSource={s.sheets.filter((r) => r.id !== editingSheet)}
            summary={(rows) => <LfSheetTotals sheets={rows} />}
            columns={[
              {
                title: t("表號"),
                render: (_, r) => (
                  <>
                    <span>{String(r.data.number)}</span>
                    {r.settled && (
                      <small style={{ display: "block" }}>{t("已结算，新增来石请另建表")}</small>
                    )}
                    {s.can_receive && !r.settled && (
                      <Button disabled={busy || dirty || !!editingSheet} onClick={() => editSheet(r)}>
                        {t("修改")}
                      </Button>
                    )}
                  </>
                ),
              },
              {
                title: t("供應商／送貨單"),
                render: (_, r) => `${supplierDisplay(r.data.supplier)} / ${r.data.delivery_number}`,
              },
              { title: t("收量 CT"), align: "right", render: (_, r) => String(r.data.received) },
              { title: t("退量 CT"), align: "right", render: (_, r) => String(r.data.returned) },
              { title: t("留用 CT"), align: "right", render: (_, r) => String(r.data.retained) },
            ]}
          />
        </Card>
      )}
      {s.can_finish && (
        <Form
          scrollToFirstError={{ block: "center", focus: true }}
          disabled={busy || dirty || !!editingSheet}
          onFinish={(v) => void send("finish", v)}
        >
          {acknowledgement}
          <p>{t("按實際收到及留用量結算，不要求與初始需求相等。確認後進入發票結算。")}</p>
          <Button htmlType="submit" type="primary" loading={busy}>
            {t("全部收退貨完成，進入結算")}
          </Button>
        </Form>
      )}
    </Space>
  );
}
