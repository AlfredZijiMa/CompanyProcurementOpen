import { supplierDisplay } from "./supplierDisplay";
import { translateUiText } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { Table } from "antd";
import type { Dict, Order, Packet } from "./domain";
import { display } from "./domain";

export default function Choices({ order, packet }: { order: Order; packet: Packet }) {
  const translateUi = useTranslation();

  const values: (Dict & { id: string; description?: string; quote?: Dict })[] = Object.entries(
    (packet.data.choices || {}) as Record<string, Dict>,
  ).map(([line, choice]) => ({
    id: line,
    description: order.lines.find((l) => l.id === line)?.description,
    quote: order.resources.find((r) => r.id === choice.quote_id)?.data,
    ...choice,
  }));
  return (
    <Table
      rowKey="id"
      dataSource={values}
      pagination={false}
      scroll={{ x: 750 }}
      columns={[
        { title: translateUi("石料"), dataIndex: "description" },
        {
          title: translateUi("供应商／买价"),
          render: (_, r) => {
            const q = r.quote as Dict | undefined;
            return `${display(supplierDisplay(q?.supplier_name))} · ${display(q?.currency)} ${display(q?.price)}`;
          },
        },
        {
          title: translateUi("卖价及提供人"),
          render: (_, r) =>
            `${display(r.selling_currency)} ${display(r.selling_price)}／${display(r.sales_provider)}`,
        },
        {
          title: translateUi("计算厂价"),
          render: (_, r) =>
            translateUiText("{value0}＝買價÷{value1}（係數版{value2}）", {
              value0: display(r.factory_price),
              value1: display(r.coefficient),
              value2: display(r.coefficient_version),
            }),
        },
        {
          title: translateUi("品质及选商依据"),
          render: (_, r) =>
            `${display(r.quality_assessment)}／${display(r.selection_reason)}／${display(r.few_quote_reason)}`,
        },
      ]}
    />
  );
}
