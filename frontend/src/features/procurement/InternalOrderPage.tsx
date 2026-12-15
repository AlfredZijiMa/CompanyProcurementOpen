import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "../workOrders/quantity";
import { formatDate } from "../../utils/dateFormat";
import { formatDateTime } from "../../utils/dateFormat";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button } from "../../components/ActionButton";
import { useCallback } from "react";
import { Alert, Card, Descriptions, Space, Spin, Table } from "antd";
import { useParams } from "react-router-dom";
import { procurementApi, workflowApi } from "../../api/resources";
import { useLoad } from "../../hooks/useLoad";
import { categories } from "../../constants/domain";
import { BrandLogo } from "../../components/BrandLogo";

export default function InternalOrderPage() {
  const translateUi = useTranslation();

  const { id = "" } = useParams();
  const loader = useCallback(
    async () => ({ request: await procurementApi.get(id), workflow: await workflowApi.get(id) }),
    [id],
  );
  const { data, error } = useLoad(loader);
  if (error) return <Alert type="error" message={translateValue(error, translateUi)} />;
  if (!data) return <Spin />;
  return (
    <div className="document-shell">
      <div className="document-toolbar no-print">
        <Button onClick={() => window.history.back()}>
          <LocalizedText text={"返回工单"} />
        </Button>
        <Button type="primary" onClick={() => window.print()}>
          <LocalizedText text={"列印申购资料"} />
        </Button>
      </div>
      <Card className="internal-order-document">
        <header className="internal-document-header">
          <BrandLogo />
          <span>
            <LocalizedText text={"FACET · 内部采购文件"} />
          </span>
        </header>
        <h1>
          <LocalizedText text={"石料申购资料"} />
        </h1>
        <Descriptions
          column={2}
          items={[
            { key: "number", label: translateUi("工单"), children: data.request.number },
            {
              key: "production",
              label: translateUi("生产单"),
              children: data.request.production_order_reference,
            },
            {
              key: "form",
              label: translateUi("原表参考"),
              children: data.request.source_form_reference,
            },
            {
              key: "date",
              label: translateUi("要求交期"),
              children: data.request.required_delivery_date || "未指定",
            },
          ]}
        />
        <Table
          size="small"
          scroll={{ x: 700 }}
          pagination={false}
          rowKey={(i) => String(i.id)}
          dataSource={data.request.items}
          columns={[
            {
              title: translateUi("石类"),
              dataIndex: "category",
              render: (v: keyof typeof categories) => categories[v],
            },
            { title: translateUi("描述"), dataIndex: "description" },
            { title: translateUi("形状"), dataIndex: "shape" },
            { title: translateUi("尺码"), dataIndex: "size" },
            { title: translateUi("级别"), dataIndex: "grade" },
            {
              title: translateUi("数量"),
              render: (_, i) => `${formatStoneQuantity(i.quantity)} ${i.unit}`,
            },
          ]}
        />
        {data.workflow.items.map((i) => (
          <Space key={i.item_id} direction="vertical" style={{ width: "100%", marginTop: 24 }}>
            <h2>{i.description}</h2>
            <Table
              size="small"
              scroll={{ x: 600 }}
              pagination={false}
              rowKey="id"
              dataSource={i.checks}
              columns={[
                { title: translateUi("石房"), dataIndex: "location" },
                { title: translateUi("确认人"), dataIndex: "checker" },
                {
                  title: translateUi("库存"),
                  dataIndex: "stock_exists",
                  render: (v) => (v ? "有" : "無"),
                },
                {
                  title: translateUi("可改"),
                  dataIndex: "alternative_usable",
                  render: (v) => (v ? "有" : "無"),
                },
                { title: translateUi("备注"), dataIndex: "remarks" },
              ]}
            />
            <p>
              <LocalizedText text={"经手签名："} />
              {i.signatures
                .map((s) => `${s.site} ${s.signer} ${formatDate(s.signed_at).slice(0, 10)}`)
                .join("；") || translateUiText("待簽名")}
            </p>
            <p>
              <LocalizedText text={"文件 两级："} />
              {i.approvals
                .map((a) =>
                  translateUiText("{value0} {value1}／版本{value2}／{value3}", {
                    value0: a.stage,
                    value1: a.status,
                    value2: a.document_version || "歷史未提供",
                    value3: a.approver,
                  }),
                )
                .join("；") || translateUiText("待審批")}
            </p>
          </Space>
        ))}
        <p>
          <LocalizedText text={"列印时间："} />
          {formatDateTime(new Date().toISOString())}
          <LocalizedText text={"。本资料不代表财务收件、入帐或付款。"} />
        </p>
      </Card>
    </div>
  );
}
