import { translateUiText } from "../../i18n/LocalizedText";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button } from "../../components/ActionButton";
import { useCallback, useState } from "react";
import { Alert, App, Form, Input, Modal, Popconfirm, Space, Switch, Table, Card } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { suppliersApi } from "../../api/resources";
import { errorMessage } from "../../api/client";
import { useLoad } from "../../hooks/useLoad";
import { useAuth } from "../auth/AuthProvider";
import { PageHeader } from "../../components/PageHeader";
import type { Supplier, SupplierInput } from "../../types";

export default function SupplierListPage() {
  const translateUi = useTranslation();

  const [page, setPage] = useState(1);
  const loader = useCallback(() => suppliersApi.list(page), [page]);
  const { data, loading, error, reload } = useLoad(loader);
  const { can } = useAuth();
  const { message } = App.useApp();
  const [form] = Form.useForm<SupplierInput>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier>();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  function edit(row?: Supplier) {
    setEditing(row);
    setSaveError("");
    form.resetFields();
    form.setFieldsValue(row || { is_active: true });
    setOpen(true);
  }
  async function save() {
    let values: SupplierInput;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setBusy(true);
    setSaveError("");
    try {
      if (editing) await suppliersApi.update(editing.id, values);
      else await suppliersApi.create(values);
      setOpen(false);
      void message.success(translateUiText("供應商資料已儲存"));
      await reload();
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: number) {
    try {
      await suppliersApi.remove(id);
      void message.success(translateUiText("供應商已停用"));
      await reload();
    } catch (e) {
      void message.error(errorMessage(e));
    }
  }
  const required = [{ required: true, message: translateUi("请填写此栏位") }];
  return (
    <>
      <PageHeader
        title={translateUi("供应商管理")}
        subtitle={translateUiText("維護供應商及聯絡資料，保留停用記錄以便追溯。")}
        actions={
          can("suppliers.write") && (
            <Button type="primary" onClick={() => edit()}>
              <LocalizedText text={"新增供应商"} />
            </Button>
          )
        }
      />
      {error && <Alert type="error" message={translateValue(error, translateUi)} />}
      <Card>
        <Table
          rowKey="id"
          loading={loading}
          dataSource={data?.items}
          scroll={{ x: 800 }}
          pagination={{
            current: page,
            pageSize: 20,
            total: data?.total,
            showSizeChanger: false,
            onChange: setPage,
          }}
          columns={[
            { title: translateUi("供应商"), dataIndex: "name" },
            { title: translateUi("文件名称（英文）"), dataIndex: "english_name" },
            { title: translateUi("联络人"), dataIndex: "contact_person" },
            { title: translateUi("电邮"), dataIndex: "email" },
            {
              title: translateUi("状态"),
              dataIndex: "is_active",
              render: (v: boolean) => (
                <Tag color={v ? "green" : undefined}>
                  {v ? translateUiText("啟用") : translateUiText("停用")}
                </Tag>
              ),
            },
            ...(can("suppliers.write")
              ? [
                  {
                    title: translateUi("操作"),
                    key: "actions",
                    render: (_: unknown, row: Supplier) => (
                      <Space>
                        <Button type="link" onClick={() => edit(row)}>
                          <LocalizedText text={"编辑"} />
                        </Button>
                        {row.is_active && (
                          <Popconfirm
                            title={translateUi("确定停用此供应商？")}
                            description={translateUi("现有资料及相关记录会保留。")}
                            onConfirm={() => remove(row.id)}
                          >
                            <Button type="link" danger>
                              <LocalizedText text={"停用"} />
                            </Button>
                          </Popconfirm>
                        )}
                      </Space>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Card>
      <Modal
        title={translateValue(editing ? "編輯供應商" : "新增供應商", translateUi)}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void save()}
        confirmLoading={busy}
        okText={translateUi("储存")}
        cancelText={translateUi("取消")}
        width={620}
      >
        {saveError && <Alert type="error" message={translateValue(saveError, translateUi)} />}
        <Form form={form} layout="vertical">
          <Form.Item label={translateUi("供应商名称")} name="name" rules={required}>
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item
            label={translateUi("供应商文件名称（英文）")}
            name="english_name"
            rules={[...required, { pattern: /^[\x20-\x7E]+$/, message: translateUi("请使用英文填写") }]}
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item label={translateUi("联络人")} name="contact_person">
            <Input maxLength={120} />
          </Form.Item>
          <Form.Item
            label={translateUi("文件联络人（英文）")}
            name="english_contact_person"
            rules={[{ pattern: /^[\x20-\x7E]*$/, message: translateUi("请使用英文填写") }]}
          >
            <Input maxLength={120} />
          </Form.Item>
          <Form.Item
            label={translateUi("电邮")}
            name="email"
            rules={[{ type: "email", message: translateUi("请输入有效电邮") }]}
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item label={translateUi("电话")} name="phone">
            <Input maxLength={60} />
          </Form.Item>
          <Form.Item label={translateUi("内部备注")} name="remarks">
            <Input.TextArea maxLength={4000} />
          </Form.Item>
          <Form.Item label={translateUi("启用")} name="is_active" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
