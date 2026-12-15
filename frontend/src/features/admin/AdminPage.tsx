import { useMetadata } from "../workOrders/WorkMetadata";
import { DetailsTable } from "../../components/DetailsTable";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatDateTime } from "../../utils/dateFormat";
import Input from "../../components/DateInput";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button } from "../../components/ActionButton";
import { useCallback, useEffect, useState } from "react";
import { Alert, App, Card, Form, Modal, Popconfirm, Select, Space, Switch, Table } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { DownloadOutlined } from "@ant-design/icons";
import { api, errorMessage } from "../../api/client";
import { PageHeader } from "../../components/PageHeader";
import { useAuth } from "../auth/AuthProvider";
import type { Envelope, Page, User } from "../../types";
import { label } from "../workOrders/domain";
import { auditRestartMessage, loadAuditPage } from "./audit";
import type { Audit, AuditOptions } from "./audit";

interface Role {
  id: number;
  code: string;
  name: string;
  permissions: string[];
  is_system: boolean;
}
interface Setting {
  key: string;
  value: unknown;
  description: string;
}
interface Session {
  created_at: string;
  expires_at: string;
  address: string;
  user_agent: string;
  is_current: boolean;
}
type Section = "users" | "roles" | "audit" | "settings";
const titles: Record<Section, string> = {
  users: "帳戶管理",
  roles: "角色與權限",
  audit: "稽核記錄",
  settings: "系統設定",
};

export default function AdminPage({ section }: { section: Section }) {
  const translateUi = useTranslation();

  const { user } = useAuth();
  const { message } = App.useApp();
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const { meta } = useMetadata();
  const flowRoles = meta?.roles ?? [];
  const [auditOptions, setAuditOptions] = useState<AuditOptions>({
    actions: [],
    entity_types: [],
    users: [],
  });
  const [auditBackendReady, setAuditBackendReady] = useState<boolean | null>(null);
  const [exporting, setExporting] = useState(false);
  const [settings, setSettings] = useState<Setting[]>([]);
  const [logs, setLogs] = useState<Audit[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string>();
  const [auditUser, setAuditUser] = useState<number>();
  const [auditAction, setAuditAction] = useState<string>();
  const [auditEntity, setAuditEntity] = useState<string>();
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<{
    kind: "user" | "password" | "setting";
    row?: User | Setting;
  } | null>(null);
  const [sessions, setSessions] = useState<{ user: User; items: Session[] } | null>(null);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (section === "users") {
        const [accounts, roleList] = await Promise.all([
          api.get<Envelope<Page<User>>>("/admin/users", { params: { page, q: query, active } }),
          api.get<Envelope<Role[]>>("/admin/roles"),
        ]);
        setUsers(accounts.data.data.items);
        setTotal(accounts.data.data.total);
        setRoles(roleList.data.data);
      } else if (section === "roles") {
        const roleList = await api.get<Envelope<Role[]>>("/admin/roles");
        setRoles(roleList.data.data);
      } else if (section === "audit") {
        const params = {
          page,
          user_id: auditUser,
          action: auditAction,
          entity_type: auditEntity,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
        };
        const result = await loadAuditPage(params);
        setLogs(result.page.items);
        setTotal(result.page.total);
        setAuditOptions(result.options);
        setAuditBackendReady(result.currentBackend);
      } else setSettings((await api.get<Envelope<Setting[]>>("/admin/settings")).data.data);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [section, page, query, active, auditUser, auditAction, auditEntity, dateFrom, dateTo]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    setPage(1);
    setQuery("");
    setActive(undefined);
    setAuditUser(undefined);
    setAuditAction(undefined);
    setAuditEntity(undefined);
    setDateFrom("");
    setDateTo("");
    setDialog(null);
    setSessions(null);
  }, [section]);

  function open(kind: "user" | "password" | "setting", row?: User | Setting) {
    setError("");
    form.resetFields();
    form.setFieldsValue(
      kind === "setting" && row
        ? {
            value:
              typeof (row as Setting).value === "string"
                ? (row as Setting).value
                : JSON.stringify((row as Setting).value, null, 2),
          }
        : row || { is_active: true, roles: ["WORK_USER"] },
    );
    setDialog({ kind, row });
  }
  async function save(values: Record<string, unknown>) {
    if (!dialog) return;
    setSaving(true);
    setError("");
    try {
      const row = dialog.row;
      if (dialog.kind === "user") {
        if (row) await api.patch(`/admin/users/${(row as User).id}`, values);
        else await api.post("/admin/users", values);
      } else if (dialog.kind === "password")
        await api.post(`/admin/users/${(row as User).id}/reset-password`, values);
      else {
        const setting = row as Setting;
        let value = values.value;
        if (["identification_category_mapping", "phase1_routing"].includes(setting.key)) {
          try {
            value = JSON.parse(String(value));
          } catch {
            throw new Error("JSON");
          }
        }
        await api.put(`/admin/settings/${setting.key}`, { value });
      }
      setDialog(null);
      form.resetFields();
      void message.success(translateUiText("已儲存"));
      await load();
    } catch (e) {
      setError(
        e instanceof Error && e.message === "JSON"
          ? translateUiText("請輸入有效的 JSON 物件")
          : errorMessage(e),
      );
    } finally {
      setSaving(false);
    }
  }
  async function action(path: string, method: "post" | "delete" = "post") {
    setSaving(true);
    setError("");
    try {
      await api[method](path);
      void message.success(translateUiText("操作已完成"));
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }
  const account = dialog?.row as User | undefined;
  const paging = { current: page, total, pageSize: 20, showSizeChanger: false, onChange: setPage };
  const auditParams = new URLSearchParams();
  if (auditUser) auditParams.set("user_id", String(auditUser));
  if (auditAction) auditParams.set("action", auditAction);
  if (auditEntity) auditParams.set("entity_type", auditEntity);
  if (dateFrom) auditParams.set("date_from", dateFrom);
  if (dateTo) auditParams.set("date_to", dateTo);
  const auditExport = `/api/v1/admin/audit-logs.xlsx${auditParams.size ? `?${auditParams}` : ""}`;
  async function downloadAudit() {
    setExporting(true);
    setError("");
    try {
      const response = await api.get<Blob>(auditExport.replace("/api/v1", ""), { responseType: "blob" });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `FACET-audit-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setExporting(false);
    }
  }
  return (
    <>
      <PageHeader
        title={titles[section]}
        subtitle={translateUiText("管理員專用 · 所有變更均記錄於稽核歷史")}
        actions={
          <Space wrap>
            <Button onClick={() => void load()} loading={loading}>
              <LocalizedText text={"刷新"} />
            </Button>
            {section === "users" && (
              <Button type="primary" onClick={() => open("user")}>
                <LocalizedText text={"新增帐户"} />
              </Button>
            )}
            {section === "audit" && (
              <Button
                icon={<DownloadOutlined />}
                disabled={!auditBackendReady || loading}
                loading={exporting}
                onClick={() => void downloadAudit()}
              >
                <LocalizedText text={"汇出目前筛选结果（Excel）"} />
              </Button>
            )}
          </Space>
        }
      />
      {error && !dialog && (
        <Alert type="error" role="alert" message={translateValue(error, translateUi)} showIcon />
      )}
      {section === "audit" && auditBackendReady === false && (
        <Alert
          type="warning"
          showIcon
          message={translateUi("后端更新尚未载入")}
          description={translateValue(auditRestartMessage, translateUi)}
        />
      )}
      <Card>
        {section === "users" && (
          <Space wrap style={{ marginBottom: 16 }}>
            <Input.Search
              aria-label={translateUi("搜寻帐号或名称")}
              placeholder={translateUi("搜寻帐号或名称")}
              allowClear
              onSearch={(value) => {
                setQuery(value);
                setPage(1);
              }}
            />
            {section === "users" && (
              <Select
                aria-label={translateUi("启用状态")}
                placeholder={translateUi("所有启用状态")}
                allowClear
                style={{ minWidth: 160 }}
                value={active}
                onChange={(value) => {
                  setActive(value);
                  setPage(1);
                }}
                options={[
                  { value: "true", label: translateUi("启用") },
                  { value: "false", label: translateUi("停用") },
                ]}
              />
            )}
          </Space>
        )}
        {section === "audit" && (
          <Form component={false} disabled={!auditBackendReady || loading}>
            <Space wrap style={{ marginBottom: 16 }}>
              <Select
                aria-label={translateUi("筛选操作帐号")}
                placeholder={translateUi("所有操作帐号")}
                allowClear
                showSearch
                optionFilterProp="label"
                style={{ minWidth: 220 }}
                value={auditUser}
                onChange={(value) => {
                  setAuditUser(value);
                  setPage(1);
                }}
                options={auditOptions.users.map((u) => ({
                  value: u.id,
                  label: `${u.display_name}（${u.username}）`,
                }))}
              />
              <Select
                aria-label={translateUi("筛选动作")}
                placeholder={translateUi("所有动作")}
                allowClear
                showSearch
                style={{ minWidth: 220 }}
                value={auditAction}
                onChange={(value) => {
                  setAuditAction(value);
                  setPage(1);
                }}
                options={auditOptions.actions.map((v) => ({ value: v, label: v }))}
              />
              <Select
                aria-label={translateUi("筛选记录类型")}
                placeholder={translateUi("所有记录类型")}
                allowClear
                showSearch
                style={{ minWidth: 190 }}
                value={auditEntity}
                onChange={(value) => {
                  setAuditEntity(value);
                  setPage(1);
                }}
                options={auditOptions.entity_types.map((v) => ({ value: v, label: v }))}
              />
              <Input
                aria-label={translateUi("开始日期")}
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
              />
              <Input
                aria-label={translateUi("结束日期")}
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
              />
            </Space>
          </Form>
        )}
        {section === "users" && (
          <Table<User>
            rowKey="id"
            dataSource={users}
            loading={loading}
            pagination={paging}
            scroll={{ x: 1000 }}
            columns={[
              { title: translateUi("帐号"), dataIndex: "username" },
              { title: translateUi("显示名称"), dataIndex: "display_name" },
              {
                title: translateUi("角色"),
                render: (_, row) => row.roles.map((code) => <Tag key={code}>{code}</Tag>),
              },
              {
                title: translateUi("状态"),
                render: (_, row) => (
                  <Space direction="vertical">
                    <Tag color={row.is_active ? "green" : "default"}>
                      {row.is_active ? translateUiText("啟用") : translateUiText("停用")}
                    </Tag>
                    {row.must_change_password && (
                      <Tag color="gold">
                        <LocalizedText text={"须更改密码"} />
                      </Tag>
                    )}
                  </Space>
                ),
              },
              {
                title: translateUi("最近登入"),
                render: (_, row) =>
                  row.last_login_at
                    ? formatDateTime(
                        row.last_login_at +
                          (row.last_login_at.endsWith("Z") || row.last_login_at.includes("+")
                            ? ""
                            : "Z"),
                      )
                    : "尚未登入",
              },
              {
                title: translateUi("操作"),
                render: (_, row) => (
                  <Space wrap>
                    <Button onClick={() => open("user", row)}>
                      <LocalizedText text={"编辑"} />
                    </Button>
                    <Button disabled={row.id === user?.id} onClick={() => open("password", row)}>
                      <LocalizedText text={"重设密码"} />
                    </Button>
                    <Button
                      onClick={async () => {
                        try {
                          const response = await api.get<Envelope<Page<Session>>>(
                            `/admin/users/${row.id}/sessions`,
                            { params: { per_page: 100 } },
                          );
                          setSessions({ user: row, items: response.data.data.items });
                        } catch (e) {
                          setError(errorMessage(e));
                        }
                      }}
                    >
                      <LocalizedText text={"登入记录"} />
                    </Button>
                    <Popconfirm
                      title={translateUi("使此帐户的所有登入立即失效？")}
                      onConfirm={() => action(`/admin/users/${row.id}/revoke-sessions`)}
                    >
                      <Button danger disabled={saving}>
                        <LocalizedText text={"强制登出"} />
                      </Button>
                    </Popconfirm>
                    {row.is_active && (
                      <Popconfirm
                        title={translateUi("停用帐户并立即撤销所有登入？历史及稽核记录会保留。")}
                        onConfirm={() => action(`/admin/users/${row.id}`, "delete")}
                      >
                        <Button danger disabled={row.id === user?.id || saving}>
                          <LocalizedText text={"停用帐户"} />
                        </Button>
                      </Popconfirm>
                    )}
                  </Space>
                ),
              },
            ]}
          />
        )}
        {section === "roles" && (
          <>
            <Alert
              type="info"
              showIcon
              message={translateUi("权限模型依最新流程图固定")}
              description={translateUi(
                "帐户平台身份只有 ADMIN 与 WORK_USER。石房、买手、审批、收发、发票及香港结案属流程责任，须在「流程责任与派单」绑定具名帐号；ADMIN只负责治理、查阅及重派，不能代做业务确认。",
              )}
            />
            <Table<Role>
              rowKey="id"
              dataSource={roles}
              loading={loading}
              pagination={false}
              scroll={{ x: 700 }}
              columns={[
                { title: translateUi("平台身份"), dataIndex: "code" },
                { title: translateUi("名称"), dataIndex: "name" },
                {
                  title: translateUi("用途"),
                  render: (_, row) =>
                    row.code === "ADMIN"
                      ? "帳號生命週期、流程配置、受控重派、附件檢查及稽核"
                      : "登入及查閱工單；實際操作由具名流程責任、石房、案件指派及狀態共同決定",
                },
                {
                  title: translateUi("平台权限"),
                  render: (_, row) => (
                    <Space wrap>
                      {row.permissions.map((code) => (
                        <Tag key={code}>{code}</Tag>
                      ))}
                    </Space>
                  ),
                },
              ]}
            />
            <Card size="small" title={translateUi("流程责任（不可自订权限）")} className="section-card">
              <Space wrap>
                {flowRoles.map((code) => (
                  <Tag key={code}>
                    {label(code)}（{code}）
                  </Tag>
                ))}
              </Space>
            </Card>
          </>
        )}
        {section === "audit" && (
          <DetailsTable<Audit>
            rowKey="id"
            dataSource={logs}
            loading={loading}
            pagination={paging}
            scroll={{ x: 800 }}
            expandable={{
              expandedRowRender: (row) => (
                <div>
                  <strong>
                    <LocalizedText text={"变更前"} />
                  </strong>
                  <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                    {JSON.stringify(row.previous_value, null, 2)}
                  </pre>
                  <strong>
                    <LocalizedText text={"变更后"} />
                  </strong>
                  <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                    {JSON.stringify(row.new_value, null, 2)}
                  </pre>
                </div>
              ),
            }}
            columns={[
              {
                title: translateUi("时间（香港）"),
                render: (_, row) =>
                  formatDateTime(
                    row.timestamp +
                      (row.timestamp.endsWith("Z") || row.timestamp.includes("+") ? "" : "Z"),
                  ),
              },
              {
                title: translateUi("操作帐号"),
                render: (_, row) =>
                  row.username
                    ? `${row.display_name || row.username}（${row.username}）`
                    : row.user_id
                      ? translateUiText("帳號 ID：{value0}", { value0: row.user_id })
                      : "系統／未登入",
              },
              { title: translateUi("动作"), dataIndex: "action" },
              { title: translateUi("记录类型"), dataIndex: "entity_type" },
              { title: translateUi("记录 ID"), dataIndex: "entity_id" },
            ]}
          />
        )}
        {section === "settings" && (
          <Table<Setting>
            rowKey="key"
            dataSource={settings}
            loading={loading}
            pagination={false}
            scroll={{ x: 600 }}
            columns={[
              { title: translateUi("设定"), dataIndex: "description" },
              { title: translateUi("代码"), dataIndex: "key" },
              {
                title: translateUi("值"),
                render: (_, row) =>
                  typeof row.value === "string" ? row.value : JSON.stringify(row.value),
              },
              {
                title: translateUi("操作"),
                render: (_, row) => (
                  <Button onClick={() => open("setting", row)}>
                    <LocalizedText text={"编辑"} />
                  </Button>
                ),
              },
            ]}
          />
        )}
      </Card>
      <Modal
        title={translateValue(
          dialog?.kind === "password"
            ? translateUiText("重設密碼：{value0}", { value0: account?.username })
            : dialog?.kind === "setting"
              ? "編輯系統設定"
              : dialog?.row
                ? "編輯"
                : "新增",
          translateUi,
        )}
        open={!!dialog}
        onCancel={() => {
          if (!saving) {
            setDialog(null);
            setError("");
            form.resetFields();
          }
        }}
        footer={null}
        destroyOnClose
        maskClosable={!saving}
      >
        {error && dialog && (
          <Alert type="error" role="alert" message={translateValue(error, translateUi)} showIcon />
        )}
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => void save(values)}
          disabled={saving}
          scrollToFirstError
        >
          {dialog?.kind === "user" && (
            <>
              {!dialog.row && (
                <Form.Item
                  name="username"
                  label={translateUi("帐号")}
                  rules={[{ required: true, max: 80, pattern: /^[A-Za-z0-9][A-Za-z0-9_.@-]*$/ }]}
                >
                  <Input autoComplete="off" />
                </Form.Item>
              )}
              <Form.Item
                name="display_name"
                label={translateUi("显示名称")}
                rules={[{ required: true, whitespace: true, max: 120 }]}
              >
                <Input />
              </Form.Item>
              <Form.Item
                name="roles"
                label={translateUi("平台身份")}
                extra={translateUiText("業務角色、石房及節點責任請到「流程責任與派單」設定。")}
                rules={[{ required: true }]}
                getValueProps={(value: string[]) => ({ value: Array.isArray(value) ? value[0] : value })}
                getValueFromEvent={(value: string) => [value]}
              >
                <Select
                  disabled={account?.id === user?.id}
                  options={roles.map((r) => ({ value: r.code, label: `${r.name} (${r.code})` }))}
                />
              </Form.Item>
              <Form.Item name="is_active" label={translateUi("启用帐户")} valuePropName="checked">
                <Switch disabled={account?.id === user?.id} />
              </Form.Item>
              {!dialog.row && (
                <Form.Item
                  name="password"
                  label={translateUi("临时密码")}
                  extra={translateUiText("請透過公司核准的方式交付。首次登入必須更改。")}
                  rules={[{ required: true, min: 12, max: 256 }]}
                >
                  <Input.Password autoComplete="new-password" />
                </Form.Item>
              )}
            </>
          )}
          {dialog?.kind === "password" && (
            <Form.Item
              name="new_password"
              label={translateUi("新的临时密码")}
              extra={translateUiText("所有登入會立即失效，下一次登入必須更改密碼。")}
              rules={[{ required: true, min: 12, max: 256 }]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          )}
          {dialog?.kind === "setting" && (
            <Form.Item
              name="value"
              label={translateValue((dialog.row as Setting).description, translateUi)}
              rules={[{ required: true }]}
            >
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} />
            </Form.Item>
          )}
          <Space>
            <Button type="primary" htmlType="submit" loading={saving}>
              <LocalizedText text={"储存"} />
            </Button>
            <Button
              onClick={() => {
                setDialog(null);
                setError("");
                form.resetFields();
              }}
            >
              <LocalizedText text={"取消"} />
            </Button>
          </Space>
        </Form>
      </Modal>
      <Modal
        title={translateValue(
          translateUiText("登入工作階段：{value0}", { value0: sessions?.user.username }),
          translateUi,
        )}
        open={!!sessions}
        onCancel={() => setSessions(null)}
        footer={
          <Button onClick={() => setSessions(null)}>
            <LocalizedText text={"关闭"} />
          </Button>
        }
        width={800}
      >
        <Table<Session>
          rowKey="created_at"
          dataSource={sessions?.items || []}
          pagination={{ pageSize: 10 }}
          scroll={{ x: 600 }}
          columns={[
            {
              title: translateUi("登入时间 (UTC)"),
              dataIndex: "created_at",
              render: (v) => formatDateTime(v, "UTC"),
            },
            {
              title: translateUi("到期时间 (UTC)"),
              dataIndex: "expires_at",
              render: (v) => formatDateTime(v, "UTC"),
            },
            { title: translateUi("来源"), dataIndex: "address" },
            { title: translateUi("浏览器"), dataIndex: "user_agent" },
            { title: translateUi("目前"), render: (_, row) => (row.is_current ? "是" : "否") },
          ]}
        />
      </Modal>
    </>
  );
}
