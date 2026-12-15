import OperationDateInput from "../../components/OperationDateInput";
import { supplierDisplay } from "./supplierDisplay";
import { formatStoneQuantity } from "./quantity";
import { useState } from "react";
import { Alert, Button, Card, Checkbox, InputNumber, Select, Space, Table } from "antd";
import Input from "../../components/DateInput";
import SubmissionError from "../../components/SubmissionError";
import { useTranslation } from "../../i18n/LocalizedText";
import { api, errorMessage } from "../../api/client";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { newKey } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import type { BillingItem } from "./InquiryBilling";
import { remainingSplitWeight } from "./autoSplit";
import { sumSheetQuantity } from "./LfSheetTotals";

type Allocation = {
  batch_id: string;
  line_id: string;
  quantity: string;
  unit: string;
  unit_price: string;
};
export type InvoiceEntry = {
  id?: string;
  supplier: string;
  number: string;
  invoice_date: string;
  currency: string;
  amount: string;
  term_days: number | null;
  items: Allocation[];
  remarks: string;
};
type Entry = InvoiceEntry & { key: string };
export const sourceKey = (s: { batch_id: string; line_id: string }) => `${s.batch_id}:${s.line_id}`;
export const invoiceTotal = (items: Allocation[], precision = 2) => {
  const parsed = items.map((i) =>
    [i.quantity || "0", i.unit_price || "0"].map((v) => String(v).replace(/^\./, "0.")),
  );
  if (parsed.flat().some((v) => !/^\d+(\.\d+)?$/.test(v))) return "";
  const products = parsed.map(([q, p]) => ({
    n: BigInt(q.replace(".", "")) * BigInt(p.replace(".", "")),
    scale: (q.split(".")[1] || "").length + (p.split(".")[1] || "").length,
  }));
  const scale = Math.max(precision, ...products.map((p) => p.scale));
  const sum = products.reduce((n, p) => n + p.n * 10n ** BigInt(scale - p.scale), 0n);
  const divisor = 10n ** BigInt(scale - precision);
  const rounded = (sum + divisor / 2n) / divisor;
  const value = rounded.toString().padStart(precision + 1, "0");
  return precision ? value.slice(0, -precision) + "." + value.slice(-precision) : value;
};

export default function InvoiceBatch({
  order,
  reload,
  onDirty,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
  onDirty: (v: boolean) => void;
}) {
  const t = useTranslation();
  const state = order.inquiry.billing!;
  const root = state.records.find((r) => r.kind === "INQUIRY_BILLING")!;
  const draft = root.data.invoice_batch_draft as
    { invoices: InvoiceEntry[]; removed_ids: string[] } | undefined;
  const [entries, setEntries] = useState<Entry[]>(() =>
    (
      draft?.invoices ||
      state.records
        .filter((r) => r.kind === "INQUIRY_INVOICE" && r.status !== "VOID")
        .map((r) => ({
          id: r.id,
          supplier: String(r.data.supplier || ""),
          number: String(r.data.number || ""),
          invoice_date: String(r.data.invoice_date || ""),
          currency: String(r.data.currency || "USD"),
          amount: String(r.data.amount || ""),
          term_days: (r.data.term_days as number) || null,
          items: ((r.data.items || []) as Allocation[]).map((i) => ({
            batch_id: i.batch_id,
            line_id: i.line_id,
            quantity: i.quantity,
            unit: i.unit,
            unit_price: i.unit_price,
          })),
          remarks: String(r.data.registration_remarks || ""),
        }))
    ).map((r) => ({ ...r, key: newKey() })),
  );
  const [removed, setRemoved] = useState<string[]>(draft?.removed_ids || []);
  const [dirty, setDirty] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useUnsavedChanges(dirty);
  const change = (next: Entry[]) => {
    setEntries(next);
    setDirty(true);
    setConfirmed(false);
    onDirty(true);
  };
  const update = (row: Entry, patch: Partial<Entry>) =>
    change(entries.map((r) => (r.key === row.key ? { ...r, ...patch } : r)));
  const remove = (row: Entry) => {
    if (row.id) setRemoved([...removed, row.id]);
    change(entries.filter((r) => r.key !== row.key));
  };
  const options = [...new Set(state.balances.map((s) => s.supplier))].map((value) => ({
    value,
    label: supplierDisplay(value),
  }));
  const total = (items: Allocation[], currency: string) =>
    invoiceTotal(
      items,
      Number(
        (order.policy?.currency_precisions as Record<string, number> | undefined)?.[currency] ??
          order.policy?.currency_precision ??
          2,
      ),
    );
  const allocate = (row: Entry, keys: string[]) => {
    const items = keys.map((key) => {
      const old = row.items.find((i) => sourceKey(i) === key);
      if (old) return old;
      const s = state.balances.find((s) => sourceKey(s) === key)!;
      const used = entries
        .filter((e) => e.key !== row.key)
        .flatMap((e) => e.items)
        .filter((i) => sourceKey(i) === key)
        .map((i) => i.quantity);
      return {
        batch_id: s.batch_id,
        line_id: s.line_id,
        quantity: remainingSplitWeight(s.retained, "0", used) || "0",
        unit: s.unit,
        unit_price: s.unit_price,
      };
    });
    update(row, { items, amount: total(items, row.currency) });
  };
  const save = async (submit: boolean) => {
    setError("");
    setBusy(true);
    try {
      if (submit && !confirmed) throw new Error(t("请先核对并勾选确认"));
      if (
        submit &&
        entries.some(
          (r) =>
            !r.supplier ||
            !r.number.trim() ||
            !r.invoice_date ||
            !r.amount ||
            !r.term_days ||
            !r.items.length,
        )
      )
        throw new Error(t("请补齐每张发票的供应商、号码、日期、金额、账期及分摊明细"));
      await api.post(
        `/work-inquiries/${order.id}/billing-batch-${submit ? "submit" : "save"}`,
        {
          expected_version: order.version,
          invoices: entries.map(({ key: _, ...r }) => r),
          removed_ids: removed,
          confirmed: submit && confirmed,
        },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      onDirty(false);
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const label = (s: BillingItem) =>
    `${s.warehouse_number} · ${s.stone_type} · ${formatStoneQuantity(s.retained)} ${s.unit} · ${s.currency} ${s.unit_price}`;
  return (
    <Card className="section-card" title={t("发票批量登记")}>
      <Alert
        type="info"
        showIcon
        message={t("在列表中新增、修改或删除发票，核对无误后统一提交。结单前仍可修改，系统保留历史。")}
      />
      {error && <SubmissionError message={error} />}
      <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0 }}>
        <Table<Entry>
          rowKey="key"
          pagination={false}
          dataSource={entries}
          scroll={{ x: 1050 }}
          size="small"
          expandable={{
            defaultExpandAllRows: true,
            expandedRowKeys: entries.map((r) => r.key),
            showExpandColumn: false,
            expandedRowRender: (row) => (
              <Space direction="vertical" style={{ width: "100%" }}>
                <label>{t("关联 LF 收退货表及开票量")}</label>
                <Select
                  mode="multiple"
                  aria-label={t("关联 LF 收退货表及开票量")}
                  style={{ width: "100%" }}
                  value={row.items.map(sourceKey)}
                  options={state.balances
                    .filter((s) => s.supplier === row.supplier && s.currency === row.currency)
                    .map((s) => ({ value: sourceKey(s), label: label(s) }))}
                  onChange={(keys) => allocate(row, keys)}
                />
                {row.items.map((item, index) => (
                  <Space wrap key={sourceKey(item)}>
                    <span>
                      {state.balances.find((s) => sourceKey(s) === sourceKey(item))?.warehouse_number}
                    </span>
                    <span>{t("开票量")}</span>
                    <InputNumber
                      aria-label={t("开票量")}
                      stringMode
                      min="0"
                      value={item.quantity}
                      onChange={(v) => {
                        const items = row.items.map((i, n) =>
                          n === index ? { ...i, quantity: v || "" } : i,
                        );
                        update(row, { items, amount: total(items, row.currency) });
                      }}
                    />
                    <span>
                      {item.unit} × {item.unit_price} {row.currency}
                    </span>
                  </Space>
                ))}
                <Input
                  aria-label={t("备注")}
                  placeholder={t("备注（选填）")}
                  value={row.remarks}
                  onChange={(e) => update(row, { remarks: e.target.value })}
                />
              </Space>
            ),
          }}
          columns={[
            {
              title: t("供应商"),
              width: 230,
              render: (_, r) => (
                <Select
                  aria-label={t("供应商")}
                  style={{ width: "100%" }}
                  value={r.supplier || undefined}
                  options={options}
                  onChange={(supplier) => update(r, { supplier, items: [], amount: "" })}
                />
              ),
            },
            {
              title: t("供应商发票号"),
              width: 170,
              render: (_, r) => (
                <Input
                  aria-label={t("供应商发票号")}
                  value={r.number}
                  onChange={(e) => update(r, { number: e.target.value })}
                />
              ),
            },
            {
              title: t("发票日期"),
              width: 180,
              render: (_, r) => (
                <OperationDateInput
                  aria-label={t("发票日期")}
                  references={state.balances
                    .filter((s) => r.items.some((i) => sourceKey(i) === sourceKey(s)))
                    .map((s) => ({ label: "收退确认日期", date: s.earliest_date }))}
                  value={r.invoice_date}
                  onChange={(e) => update(r, { invoice_date: e.target.value })}
                />
              ),
            },
            {
              title: t("币种"),
              width: 100,
              render: (_, r) => (
                <Select
                  aria-label={t("币种")}
                  value={r.currency}
                  options={[
                    ...new Set(
                      state.balances
                        .filter((s) => !r.supplier || s.supplier === r.supplier)
                        .map((s) => s.currency),
                    ),
                  ].map((value) => ({ value, label: supplierDisplay(value) }))}
                  onChange={(currency) => update(r, { currency, items: [], amount: "" })}
                />
              ),
            },
            {
              title: t("发票金额"),
              width: 140,
              render: (_, r) => (
                <InputNumber
                  aria-label={t("发票金额")}
                  style={{ width: "100%" }}
                  stringMode
                  min="0"
                  value={r.amount}
                  onChange={(v) => update(r, { amount: v || "" })}
                />
              ),
            },
            {
              title: t("付款账期（天）"),
              width: 125,
              render: (_, r) => (
                <InputNumber
                  aria-label={t("付款账期（天）")}
                  min={1}
                  max={730}
                  precision={0}
                  value={r.term_days}
                  onChange={(v) => update(r, { term_days: v })}
                />
              ),
            },
            {
              title: t("操作"),
              width: 90,
              render: (_, r) => (
                <Button danger onClick={() => remove(r)}>
                  {t("删除")}
                </Button>
              ),
            },
          ]}
        />
        <Button
          className="section-card"
          onClick={() =>
            change([
              ...entries,
              {
                key: newKey(),
                supplier: "",
                number: "",
                invoice_date: "",
                currency: "USD",
                amount: "",
                term_days: null,
                items: [],
                remarks: "",
              },
            ])
          }
        >
          {t("新增发票")}
        </Button>
        <section
          className="invoice-total-panel"
          aria-label={t("发票总金额")}
          aria-live="polite"
          aria-atomic="true"
        >
          <div className="invoice-total-heading">
            <strong>{t("发票总金额")}</strong>
            <span>
              {t("共 {count} 张发票", { count: entries.length })} · {t("按币种合计")}
            </span>
          </div>
          <div className="invoice-total-values">
            {[...new Set(entries.map((r) => r.currency))].map((currency) => (
              <div className="invoice-total-value" key={currency}>
                <span className="invoice-total-currency">{currency}</span>
                <strong>
                  {sumSheetQuantity(
                    entries.filter((r) => r.currency === currency).map((r) => r.amount || "0"),
                  ).replace(/^\d+/, (whole) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ","))}
                </strong>
              </div>
            ))}
          </div>
        </section>
        <p>
          <Checkbox checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)}>
            {t("本人已核对全部发票及 LF 留用量，确认提交")}
          </Checkbox>
        </p>
        <Space wrap>
          <Button onClick={() => void save(false)} loading={busy}>
            {t("暂存列表")}
          </Button>
          <Button type="primary" disabled={!confirmed} loading={busy} onClick={() => void save(true)}>
            {t("确认并提交全部发票")}
          </Button>
        </Space>
      </fieldset>
    </Card>
  );
}
