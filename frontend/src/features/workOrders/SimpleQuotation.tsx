import {
  QuoteEntryCard,
  RecommendationCard,
  lowestQuoteIndexes,
  useSupplierDirectoryReview,
} from "./QuotationCards";
export { SupplierNameInput, lowestQuoteIndexes } from "./QuotationCards";
import RecallActions from "./RecallActions";
import { PlusOutlined } from "@ant-design/icons";
import { supplierDisplay } from "./supplierDisplay";
import { stoneSummary } from "./stoneSummary";
import { stoneUnitOptions } from "./quantity";
import { QuoteFactoryPrice } from "./FactoryPrice";
import { useRef, useState } from "react";
import { Alert, App, Card, Form, Input, InputNumber, Select, Space, Steps, Table, Tag } from "antd";
import { Button } from "../../components/ActionButton";
import SubmissionError from "../../components/SubmissionError";
import { useTranslation } from "../../i18n/LocalizedText";
import { api, errorMessage } from "../../api/client";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { newKey, type Dict } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import type { QuotationPacket } from "./InquiryQuotations";

export function quotationTableRows(order: InquiryOrder, packet: QuotationPacket) {
  return order.lines
    .filter((l) => l.id in (packet.data.quantities as Dict))
    .flatMap((line) => {
      const saved = packet.quotes.filter((q) => q.line_id === line.id && q.status === "RECORDED");
      const drafts = packet.data.quotation_drafts as Record<string, Dict> | undefined;
      const oldList = drafts?.[line.id + ":quote-list"]?.quotes as Dict[] | undefined;
      const oldDraft = drafts?.[line.id + ":quote"];
      const rows: Dict[] = oldList || [
        ...saved.filter((q) => q.id !== oldDraft?.supersedes_id).map((q) => ({ ...q.data, id: q.id })),
        ...(oldDraft ? [{ ...oldDraft, id: oldDraft.supersedes_id }] : []),
      ];
      const choice = (packet.data.choices as Record<string, Dict> | undefined)?.[line.id];
      return (rows.length ? rows : [{}]).map((row) => ({
        line_id: line.id,
        supplier_name: row.supplier_name || "",
        price: row.price,
        currency: row.currency || "USD",
        unit: row.unit || (line.category === "DIAMOND" ? "CT" : line.unit),
        selected: choice ? row.id === choice.quote_id : false,
      }));
    });
}
export function quotationSellingPrices(order: InquiryOrder, packet: QuotationPacket) {
  return Object.fromEntries(
    order.lines
      .filter((l) => l.id in (packet.data.quantities as Dict))
      .map((l) => {
        const sale = [...packet.sales]
          .reverse()
          .find((s) => s.line_id === l.id && s.status === "CONFIRMED");
        const draft = (packet.data.quotation_drafts as Record<string, Dict> | undefined)?.[
          l.id + ":sales"
        ];
        return [
          l.id,
          {
            price: draft?.price ?? sale?.data.price,
            currency: draft?.currency || sale?.data.currency || "USD",
            unit: draft?.unit || sale?.data.unit || (l.category === "DIAMOND" ? "CT" : l.unit),
          },
        ];
      }),
  );
}
export function quotationTablePayload(form: Dict) {
  const fields = ["line_id", "supplier_name", "price", "currency", "unit", "selected"];
  return {
    rows: (form.rows as Dict[]).map((row) => Object.fromEntries(fields.map((k) => [k, row[k]]))),
    selling_prices: form.selling_prices,
  };
}
export function SimpleQuotationSummary({
  order,
  packet,
}: {
  order: InquiryOrder;
  packet: QuotationPacket;
}) {
  const t = useTranslation();
  const selected = (packet.data.choices || {}) as Record<string, Dict>;
  return (
    <Table
      size="small"
      pagination={false}
      rowKey="id"
      scroll={{ x: 650 }}
      dataSource={packet.quotes.filter((q) => q.status === "RECORDED")}
      columns={[
        {
          title: t("石料／规格"),
          render: (_, q) => {
            const l = order.lines.find((l) => l.id === q.line_id);
            return l
              ? [l.stone_type, l.data?.shape, l.data?.size, l.data?.grade].filter(Boolean).join(" · ")
              : "—";
          },
        },
        { title: t("供应商公司名称"), render: (_, q) => supplierDisplay(q.data.supplier_name) },
        { title: t("单价"), render: (_, q) => String(q.data.price) },
        { title: t("币种"), render: (_, q) => String(q.data.currency) },
        { title: t("计价单位"), render: (_, q) => String(q.data.unit) },
        {
          title: t("建議／選定"),
          render: (_, q) => {
            const c = selected[q.line_id || ""];
            return (
              <>
                {(c?.buyer_recommended_quote_id || c?.quote_id) === q.id && (
                  <Tag color="blue">{t("買手建議")}</Tag>
                )}
                {!!c?.supplier_selected_by && c.quote_id === q.id && (
                  <Tag color="green">{t("已選定")}</Tag>
                )}
              </>
            );
          },
        },
        {
          title: t("销售卖价"),
          render: (_, q) => {
            const s = [...packet.sales]
              .reverse()
              .find((s) => s.line_id === q.line_id && s.status === "CONFIRMED");
            return s ? `${s.data.price} ${s.data.currency}／${s.data.unit}` : "—";
          },
        },
        {
          title: t("厂价"),
          render: (_, q) => (
            <QuoteFactoryPrice
              quote={q.data}
              choice={selected[q.line_id || ""]}
              pricing={packet.pricing}
            />
          ),
        },
      ]}
    />
  );
}
function Editor({
  order,
  packet,
  reload,
  onSubmitted,
}: {
  order: InquiryOrder;
  packet: QuotationPacket;
  reload: () => Promise<void>;
  onSubmitted?: () => void;
}) {
  const t = useTranslation(),
    { message } = App.useApp();
  const [form] = Form.useForm();
  const confirmDirectoryReview = useSupplierDirectoryReview();
  const [step, setStep] = useState(0);
  const [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  useUnsavedChanges(dirty);
  const lines = order.lines.filter((l) => l.id in (packet.data.quantities as Dict));
  const values = Form.useWatch("rows", form) as Dict[] | undefined;
  async function next() {
    const rows = form.getFieldValue("rows") as Dict[];
    const selected = new Set(
      lines.flatMap((line) => {
        const previous = rows.findIndex((r) => r.line_id === line.id && r.selected);
        return previous >= 0 ? [previous] : lowestQuoteIndexes(rows, line.id).slice(0, 1);
      }),
    );
    form.setFieldValue(
      "rows",
      rows.map((r, i) => ({ ...r, selected: selected.has(i) })),
    );
    setError("");
    setStep(1);
  }
  async function save(submit: boolean) {
    if (submit && step !== 1) return;
    if (
      submit &&
      lines.some(
        (l) => !(form.getFieldValue("rows") as Dict[]).some((r) => r.line_id === l.id && r.selected),
      )
    ) {
      setError(t("请为每项石料选择一家建议采纳的供应商"));
      return;
    }
    if (lock.current) return;
    if (submit)
      try {
        await form.validateFields();
      } catch (e) {
        const field = (e as { errorFields?: { name: (string | number)[] }[] }).errorFields?.[0];
        if (field) {
          if (field.name[0] !== "factory_prices") setStep(0);
          requestAnimationFrame(() => form.scrollToField(field.name, { block: "center", focus: true }));
        }
        return;
      }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const quotation = order.inquiry.quotation;
      const submitSupplierReview =
        submit &&
        (await confirmDirectoryReview(
          form.getFieldValue("rows"),
          quotation?.supplier_names,
          quotation?.supplier_pending_names,
        ));
      await api.post(
        `/work-inquiries/${order.id}/quotation-table`,
        {
          packet_id: packet.id,
          expected_version: order.version,
          ...quotationTablePayload(form.getFieldsValue(true)),
          submit,
          submit_supplier_review: submitSupplierReview,
        },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      await reload();
      if (submit) onSubmitted?.();
      void message.success(t(submit ? "报价表已提交，进入正常审批流程" : "报价表已保存"));
      window.dispatchEvent(new Event("notifications-updated"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const required = [{ required: true, message: t("请填写此项") }];
  const draft = (packet.data.quotation_drafts as Record<string, Dict> | undefined)?.table;
  return (
    <Form
      form={form}
      validateTrigger={[]}
      initialValues={
        draft ?? {
          rows: quotationTableRows(order, packet),
          selling_prices: quotationSellingPrices(order, packet),
        }
      }
      layout="vertical"
      disabled={busy}
      onValuesChange={() => {
        setDirty(true);
        if (step === 0) {
          const rows = form.getFieldValue("rows") as Dict[];
          form.setFieldValue(
            "rows",
            rows.map((r) => ({ ...r, selected: false })),
          );
        }
      }}
      scrollToFirstError={{ block: "center", focus: true }}
    >
      <Steps
        className="section-card"
        current={step}
        items={[{ title: t("填写并确认报价") }, { title: t("建议采纳供应商") }]}
      />
      {error && <SubmissionError showIcon type="error" message={t(error)} />}
      <div hidden={step !== 0}>
        {lines.map((line) => (
          <Space key={line.id} wrap align="start" style={{ display: "flex" }}>
            <Form.Item
              name={["selling_prices", line.id, "price"]}
              label={`${line.stone_type} · ${t("销售卖价")}`}
              rules={required}
            >
              <InputNumber stringMode min="0.0001" precision={4} />
            </Form.Item>
            <Form.Item name={["selling_prices", line.id, "currency"]} label={t("币种")} rules={required}>
              <Select
                style={{ width: 110 }}
                options={["USD", "HKD", "CNY", "EUR", "JPY", "GBP"].map((value) => ({
                  value,
                  label: value,
                }))}
              />
            </Form.Item>
            <Form.Item name={["selling_prices", line.id, "unit"]} label={t("计价单位")} rules={required}>
              <Select options={stoneUnitOptions} style={{ width: 90 }} />
            </Form.Item>
          </Space>
        ))}
        <Form.List name="rows">
          {(fields, { add, remove }) => (
            <>
              {lines.map((line) => (
                <section className="section-card" key={line.id}>
                  <h3>
                    {stoneSummary({ ...line, quantity: (packet.data.quantities as Dict)[line.id] })}
                  </h3>
                  {fields
                    .filter((f) => form.getFieldValue(["rows", f.name, "line_id"]) === line.id)
                    .map((f, index) => (
                      <QuoteEntryCard
                        key={f.key}
                        index={index}
                        indexInForm={f.name}
                        names={order.inquiry.quotation?.supplier_names || []}
                        busy={busy}
                        onRemove={() => {
                          remove(f.name);
                          setDirty(true);
                        }}
                      />
                    ))}
                  <Button
                    block
                    type="dashed"
                    className="inquiry-add-stone"
                    htmlType="button"
                    icon={<PlusOutlined />}
                    onClick={() => {
                      add({
                        line_id: line.id,
                        supplier_name: "",
                        currency: "USD",
                        unit: line.category === "DIAMOND" ? "CT" : line.unit,
                        selected: false,
                      });
                      setDirty(true);
                    }}
                  >
                    {t("新增供应商报价")}
                  </Button>
                </section>
              ))}
            </>
          )}
        </Form.List>
      </div>
      {step === 1 && (
        <>
          <Alert
            className="section-card"
            type="info"
            showIcon
            message={t("此处仅提交买手建议，由后续审批人确认；两级审批通过后才能正式采购。")}
          />
          {lines.map((line) => {
            const rows = (values || form.getFieldValue("rows") || []) as Dict[],
              lowest = lowestQuoteIndexes(rows, line.id);
            return (
              <section key={line.id} className="section-card">
                <h3 className="stone-summary">
                  {stoneSummary({ ...line, quantity: (packet.data.quantities as Dict)[line.id] })}
                </h3>
                {!lowest.length && (
                  <Alert
                    type="warning"
                    className="section-card"
                    message={t("币种或计价单位不同，无法直接判断最低价，请自行选择建议供应商。")}
                  />
                )}
                <div className="quotation-recommendations">
                  {rows.map((row, i) =>
                    row.line_id !== line.id ? null : (
                      <RecommendationCard
                        key={i}
                        row={row}
                        lowest={lowest.includes(i)}
                        busy={busy}
                        onSelect={() => {
                          form.setFieldValue(
                            "rows",
                            rows.map((r, j) =>
                              r.line_id === line.id ? { ...r, selected: j === i } : r,
                            ),
                          );
                          setDirty(true);
                        }}
                      />
                    ),
                  )}
                </div>
                <strong>{t("厂价")}</strong>
                <QuoteFactoryPrice
                  pricing={packet.pricing}
                  quote={rows.find((r) => r.line_id === line.id && r.selected)}
                />
              </section>
            );
          })}
        </>
      )}
      <Space wrap>
        <Button intent="save" loading={busy} onClick={() => void save(false)}>
          {t("保存报价表")}
        </Button>
        {step === 0 ? (
          <Button type="primary" disabled={busy} onClick={() => void next()}>
            {t("确认报价，下一步建议采纳")}
          </Button>
        ) : (
          <>
            <Button disabled={busy} onClick={() => setStep(0)}>
              {t("返回修改报价")}
            </Button>
            <Button type="primary" loading={busy} onClick={() => void save(true)}>
              {t("提交建议采纳")}
            </Button>
          </>
        )}
      </Space>
    </Form>
  );
}
export function RecallQuotation({
  order,
  packet,
  reload,
  onRecalled,
}: {
  order: InquiryOrder;
  packet: Pick<QuotationPacket, "id">;
  reload: () => Promise<void>;
  onRecalled?: () => void;
}) {
  const t = useTranslation(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <>
      <Alert
        className="section-card"
        type="info"
        message={t("报价已提交，内容已锁定；需要修改时，请先撤回报价。")}
      />
      {error && <SubmissionError type="error" message={error} />}
      <Form
        layout="vertical"
        onFinish={async (values) => {
          setBusy(true);
          setError("");
          try {
            await api.post(
              "/work-inquiries/" + order.id + "/quotation-recall-return",
              { ...values, packet_id: packet.id, expected_version: order.version },
              { headers: { "Idempotency-Key": newKey() } },
            );
            await reload();
            onRecalled?.();
            window.dispatchEvent(new Event("notifications-updated"));
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Form.Item name="remarks" label={t("撤回原因")} rules={[{ required: true, whitespace: true }]}>
          <Input.TextArea disabled={busy} maxLength={4000} />
        </Form.Item>
        <Button intent="recall" htmlType="submit" loading={busy}>
          {t("撤回报价")}
        </Button>
      </Form>
    </>
  );
}
export default function SimpleQuotation({
  order,
  reload,
  onSubmitted,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
  onSubmitted?: () => void;
}) {
  const t = useTranslation(),
    s = order.inquiry.quotation;
  if (!s?.packets.length) return null;
  return (
    <Card title={t("供应商报价")} className="section-card">
      <p>
        {t(
          "先填写并确认所有供应商报价，再逐项建议采纳供应商。同币种、同计价单位默认建议最低价；建议将交由后续审批人确认。",
        )}
      </p>
      {s.packets.map((p) => (
        <Card key={p.id} title={p.assignee} className="section-card" size="small">
          {p.can_edit_table ? (
            <Editor
              key={`${p.id}-${p.revision}`}
              order={order}
              packet={p}
              reload={reload}
              onSubmitted={onSubmitted}
            />
          ) : s.can_view_prices ? (
            <>
              <SimpleQuotationSummary order={order} packet={p} />
              {p.can_recall_return && (
                <RecallActions>
                  <RecallQuotation order={order} packet={p} reload={reload} />
                </RecallActions>
              )}
            </>
          ) : (
            <Alert type="info" message={t("价格按商业资料权限查阅；此处显示经办人与回交进度。")} />
          )}
        </Card>
      ))}
    </Card>
  );
}
