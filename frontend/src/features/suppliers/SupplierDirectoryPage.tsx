import { useCallback, useState } from "react";
import { Alert, App, Card, DatePicker, Form, Input, Modal, Select, Space, Table, Tag } from "antd";
import { Button } from "../../components/ActionButton";
import { api, errorMessage } from "../../api/client";
import { useLoad } from "../../hooks/useLoad";
import { useTranslation } from "../../i18n/LocalizedText";
import { useSearchParams } from "react-router-dom";

type Supplier = {
  id: number;
  name: string;
  scope: string;
  status: string;
  submitted_by: string;
  approved_by: string;
  created_at: string;
  approved_at: string | null;
};
export default function SupplierDirectoryPage() {
  const t = useTranslation(),
    { modal, message } = App.useApp(),
    [search] = useSearchParams();
  const [filters, setFilters] = useState<Record<string, string>>({
    status: search.get("status") === "PENDING" ? "PENDING" : "",
  });
  const [page, setPage] = useState(1),
    [selected, setSelected] = useState<React.Key[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const loader = useCallback(
    async () =>
      (await api.get("/supplier-directory", { params: { ...filters, page, per_page: 20 } })).data
        .data as { items: Supplier[]; total: number },
    [filters, page],
  );
  const { data, loading, error: loadError, reload } = useLoad(loader);
  function filter(values: Record<string, string>) {
    setFilters((f) => ({ ...f, ...values }));
    setPage(1);
    setSelected([]);
  }
  async function batch(action: "approve" | "delete", ids: React.Key[]) {
    setBusy(true);
    setError("");
    try {
      await api.post("/supplier-directory/batch", { action, ids });
      setSelected([]);
      await reload();
      void message.success(t("操作完成"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function remove(ids: React.Key[]) {
    modal.confirm({
      title: t("刪除所選供應商？"),
      content: t("刪除後不再提供名稱建議，歷史報價內容保持不變。"),
      okText: t("刪除"),
      cancelText: t("取消"),
      okButtonProps: { danger: true },
      onOk: () => batch("delete", ids),
    });
  }
  async function add() {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.post("/supplier-directory", values);
      setOpen(false);
      form.resetFields();
      setSelected([]);
      await reload();
      void message.success(t("已新增並批准供應商"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const date = (value: string | null) =>
    value
      ? new Date(
          value.endsWith("Z") || /[+-]\d\d:\d\d$/.test(value) ? value : value + "Z",
        ).toLocaleString("zh-HK", { timeZone: "Asia/Hong_Kong", hour12: false })
      : "—";
  const pending =
    selected.length > 0 &&
    selected.every((id) => data?.items.some((r) => r.id === id && r.status === "PENDING"));
  return (
    <>
      <h1>{t("供應商審核管理")}</h1>
      <Alert
        showIcon
        type="info"
        message={t(
          "批准後的供應商名稱才會加入買手的搜尋建議。Admin 新增的名稱直接視為已批准；刪除名錄不影響歷史報價。",
        )}
        className="section-card"
      />
      {(error || loadError) && (
        <Alert showIcon type="error" message={t(error || loadError)} className="section-card" />
      )}
      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Input.Search
            aria-label={t("供應商名稱")}
            placeholder={t("搜尋供應商名稱")}
            allowClear
            onSearch={(name) => filter({ name })}
            style={{ width: 240 }}
          />
          <Select
            aria-label={t("審核狀態")}
            value={filters.status}
            style={{ width: 140 }}
            onChange={(status) => filter({ status })}
            options={[
              { value: "", label: t("全部狀態") },
              { value: "PENDING", label: t("待審核") },
              { value: "APPROVED", label: t("已批准") },
            ]}
          />
          <Select
            aria-label={t("工作環境")}
            value={filters.scope || ""}
            style={{ width: 140 }}
            onChange={(scope) => filter({ scope })}
            options={[
              { value: "", label: t("全部環境") },
              { value: "UAT", label: "UAT" },
              { value: "PRODUCTION", label: t("正式環境") },
            ]}
          />
          <label>
            {t("提交時間")}{" "}
            <DatePicker.RangePicker
              onChange={(_, dates) => filter({ created_at_from: dates[0], created_at_to: dates[1] })}
            />
          </label>
          <label>
            {t("審批完成時間")}{" "}
            <DatePicker.RangePicker
              onChange={(_, dates) => filter({ approved_at_from: dates[0], approved_at_to: dates[1] })}
            />
          </label>
        </Space>
        <Space wrap style={{ marginBottom: 16, display: "flex" }}>
          <Button
            type="primary"
            disabled={busy}
            onClick={() => {
              setError("");
              setOpen(true);
            }}
          >
            {t("新增供應商")}
          </Button>
          <Button disabled={busy || !pending} onClick={() => void batch("approve", selected)}>
            {t("批量審批")}
          </Button>
          <Button danger disabled={busy || !selected.length} onClick={() => remove(selected)}>
            {t("多選刪除")}
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setSelected([]);
              void reload();
            }}
          >
            {t("刷新")}
          </Button>
        </Space>
        <Table<Supplier>
          rowKey="id"
          loading={loading || busy}
          dataSource={data?.items || []}
          scroll={{ x: 1050 }}
          rowSelection={{
            selectedRowKeys: selected,
            onChange: (keys) => setSelected(keys),
            getCheckboxProps: () => ({ disabled: busy }),
          }}
          pagination={{
            current: page,
            pageSize: 20,
            total: data?.total || 0,
            showSizeChanger: false,
            onChange: (p) => {
              setPage(p);
              setSelected([]);
            },
          }}
          onChange={(_, __, sorter, extra) => {
            if (extra.action === "sort" && !Array.isArray(sorter))
              filter({
                sort: String(sorter.field || "created_at"),
                direction: sorter.order === "ascend" ? "asc" : "desc",
              });
          }}
          columns={[
            { title: t("供應商名稱"), dataIndex: "name", sorter: true },
            { title: t("工作環境"), dataIndex: "scope" },
            {
              title: t("審核狀態"),
              dataIndex: "status",
              render: (s) => (
                <Tag color={s === "APPROVED" ? "green" : "orange"}>
                  {t(s === "APPROVED" ? "已批准" : "待審核")}
                </Tag>
              ),
            },
            { title: t("提交人"), dataIndex: "submitted_by" },
            { title: t("提交時間"), dataIndex: "created_at", sorter: true, render: date },
            { title: t("審批人"), dataIndex: "approved_by" },
            { title: t("審批完成時間"), dataIndex: "approved_at", sorter: true, render: date },
            {
              title: t("操作"),
              render: (_, row) => (
                <Space>
                  {row.status === "PENDING" && (
                    <Button disabled={busy} onClick={() => void batch("approve", [row.id])}>
                      {t("審批通過")}
                    </Button>
                  )}
                  <Button danger disabled={busy} onClick={() => remove([row.id])}>
                    {t("刪除")}
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>
      <Modal
        title={t("新增供應商")}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void add()}
        confirmLoading={busy}
        okText={t("新增並批准")}
        cancelText={t("取消")}
      >
        {error && <Alert type="error" message={t(error)} />}
        <Form form={form} layout="vertical" initialValues={{ scope: "PRODUCTION" }}>
          <Form.Item
            name="name"
            label={t("供應商名稱")}
            rules={[{ required: true, whitespace: true, message: t("請填寫供應商名稱") }]}
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item name="scope" label={t("工作環境")} rules={[{ required: true }]}>
            <Select
              options={[
                { value: "PRODUCTION", label: t("正式環境") },
                { value: "UAT", label: "UAT" },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
