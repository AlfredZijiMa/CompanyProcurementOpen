import { DetailsTable } from "../../components/DetailsTable";
import { DetailsCollapse } from "../../components/DetailsDisclosure";
import { formatStoneQuantity } from "./quantity";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { useEffect, useState } from "react";
import { Alert, Card, Descriptions, Table } from "antd";
import { api, errorMessage } from "../../api/client";
import type { Envelope } from "../../types";
import { display, label } from "./domain";
import type { Dict } from "./domain";

export default function LegacyRecords({ id }: { id: string }) {
  const translateUi = useTranslation();

  const [data, setData] = useState<{ items: Dict[]; attachments: Dict[]; history: Dict[] }>();
  const [error, setError] = useState("");
  useEffect(() => {
    void api
      .get<Envelope<{ items: Dict[]; attachments: Dict[]; history: Dict[] }>>(
        `/procurement-requests/${id}/workflow`,
      )
      .then((r) => setData(r.data.data))
      .catch((e) => setError(errorMessage(e)));
  }, [id]);
  if (error) return <Alert type="error" message={translateValue(error, translateUi)} />;
  return (
    <Card title={translateUi("历史流程与原始证据（唯读）")} className="section-card" loading={!data}>
      <DetailsTable
        rowKey={(r) => String(r.item_id)}
        dataSource={data?.items}
        scroll={{ x: 650 }}
        columns={[
          { title: translateUi("石料"), dataIndex: "description" },
          { title: translateUi("历史阶段"), render: (_, r) => label((r.flow as Dict)?.stage) },
          {
            title: translateUi("数量"),
            dataIndex: "quantity",
            render: (value: unknown) => formatStoneQuantity(value),
          },
        ]}
        expandable={{
          expandedRowRender: (r) => (
            <DetailsCollapse
              items={[
                {
                  key: "history",
                  label: translateUi("查阅原始流程记录与历史批准"),
                  children: <pre className="v1-wrap">{JSON.stringify(r, null, 2)}</pre>,
                },
              ]}
            />
          ),
        }}
      />
      <Table
        rowKey={(r) => String(r.id)}
        dataSource={data?.attachments}
        scroll={{ x: 550 }}
        columns={[
          { title: translateUi("原始文件"), dataIndex: "original_name" },
          { title: translateUi("用途"), dataIndex: "purpose", render: label },
          {
            title: translateUi("下载"),
            render: (_, r) => (
              <a href={`/api/v1/attachments/${r.id}/download`}>
                <LocalizedText text={"下载原件"} />
              </a>
            ),
          },
        ]}
      />
      <DetailsCollapse
        items={[
          {
            key: "events",
            label: translateUi("完整历史事件"),
            children: data?.history.map((event, i) => (
              <Descriptions
                key={i}
                size="small"
                column={1}
                items={Object.entries(event).map(([key, v]) => ({
                  key,
                  label: key,
                  children: display(v),
                }))}
              />
            )),
          },
        ]}
      />
    </Card>
  );
}
