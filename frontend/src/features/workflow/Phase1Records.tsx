import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "../workOrders/quantity";
import { formatDate } from "../../utils/dateFormat";
import { formatDateTime } from "../../utils/dateFormat";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Alert, Descriptions, Space, Table } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import type { WorkflowItem } from "./types";

export function Phase1Records({ item }: { item: WorkflowItem }) {
  const translateUi = useTranslation();

  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <Descriptions
        bordered
        column={{ xs: 1, md: 3 }}
        items={[
          {
            key: "received",
            label: translateUi("累计到货"),
            children: `${(item.arrivals || []).reduce((n, b) => n + Number(b.quantity), 0)} ${item.unit}`,
          },
          {
            key: "candidate",
            label: translateUi("候选留用量"),
            children: `${item.candidate_usage || "0"} ${item.unit}`,
          },
          {
            key: "settled",
            label: translateUi("已确认留用量"),
            children: item.settlement
              ? `${formatStoneQuantity(item.settlement.quantity)} ${item.unit}`
              : "待核對",
          },
        ]}
      />
      <Table
        rowKey="id"
        size="small"
        pagination={false}
        scroll={{ x: 650 }}
        title={() => (
          <h3>
            <LocalizedText text={"到货批次、选石与退货"} />
          </h3>
        )}
        dataSource={item.arrivals || []}
        columns={[
          { title: translateUi("批次"), dataIndex: "id", render: (v) => `#${v}` },
          { title: translateUi("到厂日"), dataIndex: "arrival_date", render: formatDate },
          {
            title: translateUi("到货量"),
            dataIndex: "quantity",
            render: (value: unknown) => formatStoneQuantity(value),
          },
          {
            title: "G／D",
            render: (_, b) => b.identifications.map((i) => i.value).join("、") || "待確認",
          },
          {
            title: translateUi("选用量"),
            render: (_, b) =>
              b.selections.length ? (
                b.selections.map((s) => s.quantity_used).join("、")
              ) : (
                <Tag>
                  <LocalizedText text={"待选石"} />
                </Tag>
              ),
          },
          {
            title: translateUi("退货量"),
            render: (_, b) => b.returns.reduce((n, r) => n + Number(r.quantity), 0),
          },
        ]}
      />
      {(item.adjustments || []).length > 0 && (
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={item.adjustments}
          columns={[
            { title: translateUi("调整事件"), dataIndex: "id" },
            {
              title: translateUi("调整量"),
              dataIndex: "quantity_delta",
              render: (value: unknown) => formatStoneQuantity(value),
            },
            { title: translateUi("原因"), dataIndex: "reason" },
          ]}
        />
      )}
      {item.settlement && (
        <Alert
          type="success"
          message={translateValue(
            translateUiText("留用核對已完成 · {value0} {value1}", {
              value0: formatStoneQuantity(item.settlement.quantity),
              value1: item.unit,
            }),
            translateUi,
          )}
          description={translateValue(item.settlement.notification, translateUi)}
        />
      )}
      <Table
        rowKey="id"
        size="small"
        pagination={false}
        scroll={{ x: 650 }}
        title={() => (
          <h3>
            <LocalizedText text={"发票与工厂核对"} />
          </h3>
        )}
        dataSource={item.invoices || []}
        columns={[
          { title: translateUi("号码"), dataIndex: "number" },
          { title: translateUi("数量"), render: (_, i) => i.review.quantity },
          { title: translateUi("金额"), render: (_, i) => `${i.currency} ${i.amount}` },
          {
            title: translateUi("核对状态"),
            render: (_, i) => (
              <Tag color={i.review.verified_at ? "green" : "orange"}>
                {i.review.verified_at
                  ? translateUiText("工廠已核對")
                  : translateUiText("已收到，待核對")}
              </Tag>
            ),
          },
          {
            title: translateUi("附件"),
            render: (_, i) => (
              <Space wrap>
                {i.files.map((f, n) => (
                  <a key={f.attachment_id} href={`/api/v1/attachments/${f.attachment_id}/download`}>
                    <LocalizedText text={"文件 "} />
                    {n + 1}
                  </a>
                ))}
              </Space>
            ),
          },
        ]}
      />
      {item.hk_confirmation && (
        <Alert
          type="success"
          showIcon
          message={translateUi("香港现场确认已完成，采购已关单")}
          description={translateValue(
            translateUiText(
              "確認人 #{value0} · {value1} · 所見版本 {value2} · {value3}。財務文件在線下交接。",
              {
                value0: item.hk_confirmation.actor_id,
                value1: formatDateTime(item.hk_confirmation.confirmed_at),
                value2: item.hk_confirmation.seen_version,
                value3: item.hk_confirmation.remarks,
              },
            ),
            translateUi,
          )}
        />
      )}
    </Space>
  );
}
