import { App, AutoComplete, Form, Input, InputNumber, Select, Space, Tag } from "antd";
import { DeleteOutlined } from "@ant-design/icons";
import { Button } from "../../components/ActionButton";
import { useTranslation } from "../../i18n/LocalizedText";
import { supplierDisplay } from "./supplierDisplay";
import { stoneUnitOptions } from "./quantity";
import type { Dict } from "./domain";

export function useSupplierDirectoryReview() {
  const { modal } = App.useApp(),
    t = useTranslation();
  return (rows: Dict[], approved: string[] = [], pending: string[] = []) => {
    const known = new Set([...approved, ...pending].map((n) => n.trim().toLocaleLowerCase()));
    const newNames = rows
      .map((r) => String(r.supplier_name || "").trim())
      .filter((name) => {
        const key = name.toLocaleLowerCase();
        if (!key || known.has(key)) return false;
        known.add(key);
        return true;
      });
    if (!newNames.length) return Promise.resolve(false);
    return new Promise<boolean>((resolve) =>
      modal.confirm({
        title: t("是否將新供應商提交 Admin 審核？"),
        content: (
          <>
            <p>
              {t(
                "審核通過後可透過關鍵詞選取；不提交則僅保留本次報價文本，不通知 Admin，也不影響報價提交。",
              )}
            </p>
            <ul>
              {newNames.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </>
        ),
        okText: t("提交 Admin 審核"),
        cancelText: t("僅保留報價文本"),
        closable: false,
        maskClosable: false,
        keyboard: false,
        onOk: () => resolve(true),
        onCancel: () => resolve(false),
      }),
    );
  };
}

export function SupplierNameInput({
  value = "",
  onChange,
  names,
  disabled,
}: {
  value?: string;
  onChange?: (value: string) => void;
  names: string[];
  disabled?: boolean;
}) {
  const t = useTranslation(),
    typed = value.trim(),
    unique = [
      ...new Map(names.filter(Boolean).map((n) => [n.trim().toLocaleLowerCase(), n.trim()])).values(),
    ];
  const options = unique
    .filter((n) => n.toLocaleLowerCase().includes(typed.toLocaleLowerCase()))
    .map((n) => ({ value: n, label: n }));
  if (typed && !unique.some((n) => n.toLocaleLowerCase() === typed.toLocaleLowerCase()))
    options.unshift({ value: typed, label: t("新增供应商") + "：" + typed });
  return (
    <AutoComplete
      value={value}
      onChange={onChange}
      options={options}
      disabled={disabled}
      style={{ width: "100%" }}
    >
      <Input
        aria-label={t("供应商公司名称")}
        placeholder={t("选择已有供应商或输入新名称")}
        maxLength={200}
      />
    </AutoComplete>
  );
}
export function lowestQuoteIndexes(rows: Dict[], lineId: string): number[] {
  const entries = rows.map((row, index) => ({ row, index })).filter(({ row }) => row.line_id === lineId);
  if (
    !entries.length ||
    entries.some(
      ({ row }) =>
        !row.currency || !row.unit || !Number.isFinite(Number(row.price)) || Number(row.price) <= 0,
    )
  )
    return [];
  if (new Set(entries.map(({ row }) => String(row.currency) + "/" + String(row.unit))).size !== 1)
    return [];
  const lowest = Math.min(...entries.map(({ row }) => Number(row.price)));
  return entries.filter(({ row }) => Number(row.price) === lowest).map(({ index }) => index);
}
export function DeleteQuoteButton({ index, onRemove }: { index: number; onRemove: () => void }) {
  const t = useTranslation(),
    label = t("删除") + " " + t("供应商报价") + " " + (index + 1);
  return (
    <Button
      type="text"
      danger
      htmlType="button"
      aria-label={label}
      title={label}
      icon={<DeleteOutlined />}
      onClick={onRemove}
    />
  );
}
export function QuoteEntryCard({
  index,
  indexInForm,
  names,
  busy,
  onRemove,
}: {
  index: number;
  indexInForm: number;
  names: string[];
  busy: boolean;
  onRemove: () => void;
}) {
  const t = useTranslation();
  const required = [{ required: true, message: t("请填写此项") }];
  return (
    <article className="quotation-supplier-card">
      <div className="stone-card-heading">
        <strong>
          {t("供应商报价")} {index + 1}
        </strong>
        <DeleteQuoteButton index={index} onRemove={onRemove} />
      </div>
      <div className="quotation-supplier-fields">
        <Form.Item name={[indexInForm, "line_id"]} hidden>
          <Input />
        </Form.Item>
        <Form.Item name={[indexInForm, "selected"]} hidden>
          <Input />
        </Form.Item>
        <Form.Item name={[indexInForm, "supplier_name"]} label={t("供应商公司名称")} rules={required}>
          <SupplierNameInput disabled={busy} names={names} />
        </Form.Item>
        <Form.Item name={[indexInForm, "price"]} label={t("单价")} rules={required}>
          <InputNumber stringMode precision={4} />
        </Form.Item>
        <Form.Item name={[indexInForm, "currency"]} label={t("币种")} rules={required}>
          <Select
            options={["USD", "HKD", "CNY", "EUR", "JPY", "GBP"].map((value) => ({
              value,
              label: value,
            }))}
          />
        </Form.Item>
        <Form.Item name={[indexInForm, "unit"]} label={t("计价单位")} rules={required}>
          <Select options={stoneUnitOptions} />
        </Form.Item>
      </div>
    </article>
  );
}
export function RecommendationCard({
  row,
  lowest = false,
  busy = false,
  badge,
  badgeColor,
  onSelect,
}: {
  row: Dict;
  lowest?: boolean;
  busy?: boolean;
  badge?: string;
  badgeColor?: string;
  onSelect?: () => void;
}) {
  const t = useTranslation();
  return (
    <button
      type="button"
      className={"quotation-recommendation" + (row.selected ? " is-selected" : "")}
      aria-pressed={!!row.selected}
      disabled={busy}
      onClick={onSelect}
    >
      <strong>{supplierDisplay(row.supplier_name)}</strong>
      <span>
        {row.supplier_private ? (
          t("已批報價保密，無需填寫單價。")
        ) : row.price ? (
          <>
            {String(row.price)} {String(row.currency)}／{String(row.unit)}
          </>
        ) : null}
      </span>
      <Space>
        {badge && <Tag color={badgeColor}>{badge}</Tag>}
        {lowest && <Tag color="gold">{t("最低价")}</Tag>}
        {!!row.selected && <Tag color="green">{t("建议采纳")}</Tag>}
      </Space>
    </button>
  );
}
