import { supplierDisplay } from "./supplierDisplay";
import { useEffect, useState } from "react";
import { Input, Select, Space, Table, Tag } from "antd";
import { api, errorMessage } from "../../api/client";
import { useTranslation } from "../../i18n/LocalizedText";
import SubmissionError from "../../components/SubmissionError";
type Candidate = {
  id: string;
  number: string;
  po: string;
  title: string;
  status: string;
  room: string;
  supplier: string;
  reviewer: string;
  reference_only: boolean;
  reason: string;
};
export default function SettlementPicker({
  orderId,
  value = [],
  onChange,
  disabled,
}: {
  orderId: string;
  value?: string[];
  onChange?: (v: string[]) => void;
  disabled?: boolean;
}) {
  const t = useTranslation();
  const [rows, setRows] = useState<Candidate[]>([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [query, setQuery] = useState(""),
    [mode, setMode] = useState("all");
  useEffect(() => {
    let live = true;
    api
      .get(`/work-inquiries/${orderId}/settlement-candidates`)
      .then((r) => {
        if (live) setRows(r.data.data.items);
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [orderId]);
  const filtered = rows.filter(
    (r) =>
      (mode === "all" || (mode === "closed") === r.reference_only) &&
      [r.po, r.number, r.title, r.supplier, r.room, r.reviewer]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      {error && <SubmissionError message={error} />}
      <Space wrap style={{ marginBottom: 12 }}>
        <Input.Search
          aria-label={t("搜索工单、PO或供应商")}
          placeholder={t("搜索工单、PO或供应商")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ width: 280 }}
        />
        <Select
          aria-label={t("关联类型")}
          value={mode}
          onChange={setMode}
          style={{ width: 210 }}
          options={[
            { value: "all", label: t("全部同类关联工单") },
            { value: "open", label: t("未办结工单") },
            { value: "closed", label: t("已办结（仅关联留存）") },
          ]}
        />
      </Space>
      <Table
        size="small"
        rowKey="id"
        loading={loading}
        dataSource={filtered}
        scroll={{ x: 850 }}
        pagination={{ pageSize: 10 }}
        rowSelection={{
          selectedRowKeys: value,
          preserveSelectedRowKeys: true,
          onChange: (keys) => onChange?.(keys.map(String)),
          getCheckboxProps: (r) => ({
            disabled: disabled || !!r.reason || (value.length >= 9 && !value.includes(r.id)),
          }),
        }}
        columns={[
          { title: "PO", dataIndex: "po" },
          {
            title: t("工单编号"),
            render: (_, r) => (
              <>
                <div>{r.number}</div>
                <small>{r.title}</small>
              </>
            ),
          },
          {
            title: t("供应商"),
            dataIndex: "supplier",
            render: (value: string) => supplierDisplay(value),
          },
          { title: t("石房"), dataIndex: "room" },
          { title: t("审核人"), dataIndex: "reviewer" },
          {
            title: t("关联类型"),
            render: (_, r) => (
              <>
                <Tag>{t(r.reference_only ? "已办结（仅关联留存）" : "结算来源")}</Tag>
                {r.reason && <div>{t(r.reason)}</div>}
              </>
            ),
          },
        ]}
      />
      <p>
        {t("已选择")} {value.length} / 9
      </p>
    </>
  );
}
