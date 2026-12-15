import { supplierDisplay } from "./supplierDisplay";
import { translateUiText } from "../../i18n/LocalizedText";
import Input from "../../components/DateInput";
import { Button, Select, Space } from "antd";
import { useTranslation } from "../../i18n/LocalizedText";
import { stoneCategoryOptions } from "./stoneCategories";

export type PoolOptions = Record<string, { value: string; label: string }[]>;
export const stateLabels: Record<string, string> = {
  DRAFT: "草稿／已撤回",
  ACTIVE: "處理中",
  COMPLETED: "已辦結",
  CANCELLED: "整單已取消",
};
export const methodLabels: Record<string, string> = {
  STOCK: "庫存供料",
  INTERNAL: "內部調配",
  EXTERNAL: "外購",
};
export const poolKeys = [
  "po",
  "creator",
  "handler",
  "processor",
  "state",
  "category",
  "method",
  "supplier",
  "supplier_scope",
  "difference",
  "created_from",
  "created_to",
  "closed_from",
  "closed_to",
];
export default function PoolFilters({
  params,
  options,
  change,
  reset,
  loadOptions,
  categories,
}: {
  categories: string[];
  loadOptions?: () => void;
  params: URLSearchParams;
  options: PoolOptions;
  change: (k: string, v: string) => void;
  reset: () => void;
}) {
  const t = useTranslation();
  const select = (
    key: string,
    title: string,
    values: { value: string; label: string }[],
    business = false,
  ) => (
    <div className="pool-filter">
      <label htmlFor={`pool-${key}`}>{t(title)}</label>
      <Select
        onOpenChange={(open) => {
          if (open && key !== "category" && key !== "method" && key !== "difference") loadOptions?.();
        }}
        id={`pool-${key}`}
        aria-label={t(title)}
        value={params.get(key) || undefined}
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder={t("全部")}
        options={values.map((v) => ({
          ...v,
          label: business ? (key === "supplier" ? supplierDisplay(v.label) : v.label) : t(v.label),
        }))}
        onChange={(v) => change(key, v || "")}
      />
    </div>
  );
  const fixed = (values: Record<string, string>) =>
    Object.entries(values).map(([value, label]) => ({ value, label }));
  const dates = (prefix: string, title: string) => (
    <fieldset className="pool-date-filter">
      <legend>{t(title)}</legend>
      <div>
        <Input
          aria-label={t(title + "起始日期")}
          type="date"
          value={params.get(prefix + "_from") || ""}
          max={params.get(prefix + "_to") || undefined}
          onChange={(e) => change(prefix + "_from", e.target.value)}
        />
        <span>—</span>
        <Input
          aria-label={t(title + "結束日期")}
          type="date"
          min={params.get(prefix + "_from") || undefined}
          value={params.get(prefix + "_to") || ""}
          onChange={(e) => change(prefix + "_to", e.target.value)}
        />
      </div>
    </fieldset>
  );
  return (
    <div className="pool-filters">
      <div className="pool-filter-grid">
        {select("po", "訂購表 PO／來源單號", options.po || [], true)}
        {select("creator", "發起人", options.creator || [], true)}
        {select("handler", "石房經辦人", options.handlers || [], true)}
        {select("processor", "當前處理人", options.processors || [], true)}
        {params.get("archived") !== "true" &&
          select(
            "state",
            "工單狀態",
            fixed(stateLabels).filter(
              (s) =>
                s.value !== "COMPLETED" &&
                (s.value !== "CANCELLED" ||
                  options.states?.some((v) => v.value === "CANCELLED") ||
                  params.get("state") === "CANCELLED"),
            ),
          )}
        {dates("created", "建立日期")}
        {dates("closed", "辦結日期")}
        {select("category", "石料大類", stoneCategoryOptions(categories, t), true)}
        {select("method", "採購方式", fixed(methodLabels))}
        {select("difference", "未結差異", [
          { value: "yes", label: translateUiText("有未結差異") },
          { value: "no", label: translateUiText("無未結差異") },
        ])}
        <div className="pool-filter">
          <label htmlFor="pool-supplier-scope">{t("供應商範圍")}</label>
          <Select
            id="pool-supplier-scope"
            value={params.get("supplier_scope") || "quoted"}
            options={[
              { value: "quoted", label: t("曾報價") },
              { value: "selected", label: t("已選用") },
            ]}
            onChange={(v) => change("supplier_scope", v)}
          />
        </div>
        {select("supplier", "供應商", options.directory_suppliers || [], true)}
      </div>
      <Space wrap>
        <Button onClick={reset}>{t("清除全部篩選")}</Button>
        <span className="muted">{t("人員可包含多人；日期按香港時間篩選，包含起訖當日。")}</span>
      </Space>
    </div>
  );
}
