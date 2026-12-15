import { translateUiText } from "../../i18n/LocalizedText";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button } from "../../components/ActionButton";
import { useState } from "react";
import { Alert, App, Card, Descriptions, Form, Input, Popconfirm, Space } from "antd";
import { useNavigate } from "react-router-dom";
import { api, errorMessage, setCsrfToken } from "../../api/client";
import { useAuth } from "./AuthProvider";
import { PageHeader } from "../../components/PageHeader";
import type { Envelope, User } from "../../types";

export default function AccountPage() {
  const translateUi = useTranslation();

  const { user, refresh, logout } = useAuth();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [passwordForm] = Form.useForm();
  async function save(values: Record<string, string>, password: boolean) {
    setBusy(true);
    setError("");
    try {
      if (password) {
        const response = await api.post<Envelope<{ user: User; csrf_token: string }>>(
          "/auth/change-password",
          values,
        );
        setCsrfToken(response.data.data.csrf_token);
        passwordForm.resetFields();
      } else await api.patch("/auth/profile", values);
      await refresh();
      void message.success(
        password ? translateUiText("密碼已更改，其他登入已登出") : translateUiText("個人資料已更新"),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeader
        title={translateUi("我的帐户")}
        subtitle={translateUiText("管理個人資料、密碼及登入安全")}
      />
      {user?.must_change_password && (
        <Alert type="warning" showIcon message={translateUi("请先更改临时密码，才可使用其他功能")} />
      )}
      {error && (
        <Alert role="alert" type="error" showIcon message={translateValue(error, translateUi)} />
      )}
      <Space direction="vertical" size="large" style={{ width: "100%" }}>
        <Card title={translateUi("帐户资料")}>
          <Descriptions
            column={1}
            items={[
              { key: "username", label: translateUi("帐号"), children: user?.username },
              { key: "roles", label: translateUi("角色"), children: user?.roles.join(", ") },
            ]}
          />
          <Form
            layout="vertical"
            initialValues={{ display_name: user?.display_name }}
            onFinish={(v) => void save(v, false)}
            disabled={busy || user?.must_change_password}
            scrollToFirstError
          >
            <Form.Item
              name="display_name"
              label={translateUi("显示名称")}
              rules={[{ required: true, whitespace: true, max: 120 }]}
            >
              <Input autoComplete="name" />
            </Form.Item>
            <Button htmlType="submit" loading={busy}>
              <LocalizedText text={"储存个人资料"} />
            </Button>
          </Form>
        </Card>
        <Card title={translateUi("更改密码")}>
          <Form
            form={passwordForm}
            layout="vertical"
            onFinish={(v) => void save(v, true)}
            disabled={busy}
            scrollToFirstError
          >
            <Form.Item
              name="current_password"
              label={translateUi("目前密码")}
              rules={[{ required: true }]}
            >
              <Input.Password autoComplete="current-password" />
            </Form.Item>
            <Form.Item
              name="new_password"
              label={translateUi("新密码")}
              extra={translateUiText("12–256 個字元；更改後其他登入會立即失效")}
              rules={[{ required: true, min: 12, max: 256 }]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
            <Form.Item
              name="confirm_password"
              label={translateUi("确认新密码")}
              dependencies={["new_password"]}
              rules={[
                { required: true },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    return value === getFieldValue("new_password")
                      ? Promise.resolve()
                      : Promise.reject(new Error(translateUiText("兩次輸入的密碼不一致")));
                  },
                }),
              ]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={busy}>
              <LocalizedText text={"更改密码"} />
            </Button>
          </Form>
        </Card>
        <Card title={translateUi("登入安全")}>
          <Popconfirm
            title={translateUi("登出所有装置，包括目前登入？")}
            onConfirm={async () => {
              try {
                await api.post("/auth/logout-all");
                window.dispatchEvent(new Event("session-expired"));
                navigate("/login", { replace: true });
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
          >
            <Button danger disabled={busy || user?.must_change_password}>
              <LocalizedText text={"登出所有装置"} />
            </Button>
          </Popconfirm>
          <Button
            type="text"
            onClick={async () => {
              try {
                await logout();
                navigate("/login", { replace: true });
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
          >
            <LocalizedText text={"登出"} />
          </Button>
        </Card>
      </Space>
    </>
  );
}
