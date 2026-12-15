import { formatStoneQuantity } from "./quantity";
import { useEffect, useState } from "react";
import { Table } from "antd";
import { api, errorMessage } from "../../api/client";
import SubmissionError from "../../components/SubmissionError";
import { useTranslation } from "../../i18n/LocalizedText";
export type PartialSource = {
  order_id: string;
  po: string;
  batch_id: string;
  line_id: string;
  warehouse_number: string;
  delivery_number: string;
  size?: string;
  retained: string;
  unit?: string;
  supplier: string;
  currency: string;
  unit_price: string;
};
export default function PartialSettlementSources({
  orderId,
  orderIds,
  current,
  value = [],
  onChange,
}: {
  orderId: string;
  orderIds: string[];
  current: PartialSource[];
  value?: string[];
  onChange?: (keys: string[]) => void;
}) {
  const t = useTranslation(),
    [others, setOthers] = useState<{ id: string; sources: PartialSource[] }[]>([]),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api
      .get(`/work-inquiries/${orderId}/settlement-candidates`)
      .then((r) => {
        if (live) setOthers(r.data.data.items);
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [orderId]);
  const rows = [
    ...current,
    ...others.filter((o) => orderIds.includes(o.id)).flatMap((o) => o.sources || []),
  ];
  return (
    <>
      {error && <SubmissionError message={error} />}
      <Table
        size="small"
        rowKey={(r) => r.batch_id + ":" + r.line_id}
        dataSource={rows}
        pagination={false}
        scroll={{ x: 800 }}
        rowSelection={{ selectedRowKeys: value, onChange: (keys) => onChange?.(keys.map(String)) }}
        columns={[
          { title: "PO", dataIndex: "po" },
          { title: t("石房入仓号"), dataIndex: "warehouse_number" },
          { title: t("送货单"), dataIndex: "delivery_number" },
          { title: t("尺寸"), dataIndex: "size" },
          { title: t("供应商"), dataIndex: "supplier" },
          { title: t("留用"), render: (_, r) => `${formatStoneQuantity(r.retained)} ${r.unit || "CT"}` },
          { title: t("批准单价"), render: (_, r) => `${r.currency} ${r.unit_price}/${r.unit || "CT"}` },
        ]}
      />
    </>
  );
}
