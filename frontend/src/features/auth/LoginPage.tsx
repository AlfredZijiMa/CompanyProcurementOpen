import { useState } from "react";
import { Alert, Button, Form, Input } from "antd";
import { ArrowRightOutlined, LockOutlined, UserOutlined } from "@ant-design/icons";
import { Navigate } from "react-router-dom";
import { LanguageSwitch, useLanguage } from "../../i18n/LanguageProvider";
import { useAuth } from "./AuthProvider";
import { errorMessage } from "../../api/client";
import { BrandLogo } from "../../components/BrandLogo";
import "./login.css";

type Credentials = { username: string; password: string };

export default function LoginPage() {
  const { t } = useLanguage();
  const { user, login, loading, can } = useAuth();
  const [form] = Form.useForm<Credentials>();
  const username = Form.useWatch("username", form);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to={can("admin.users") ? "/work-monitor" : "/"} replace />;

  async function submit(values: Credentials) {
    setBusy(true);
    setError("");
    try {
      await login(values.username.trim(), values.password);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const roles = [
    ["requester", t("申请人", "Requester")],
    ["diamond", t("买手", "Buyer")],
    ["final", t("审批人", "Reviewer")],
    ["admin", t("管理员", "Admin")],
  ];
  const passwordFile = username === "demo_admin" ? "admin" : "demo";

  return (
    <main className="login-shell">
      <aside className="login-art" aria-hidden="true">
        <div className="silk-frame">
          <img className="pendant" src="/assets/brand/pendant.svg" alt="" />
          <div className="art-caption" lang="zh-CN">
            <span>棱光珠宝</span>
            <small lang="en">FACET FINE JEWELLERY</small>
          </div>
        </div>
      </aside>
      <section className="login-panel">
        <div className="login-language">
          <LanguageSwitch />
        </div>
        <div className="login-card">
          <BrandLogo />
          <h1>{t("登录采购工作台", "Procurement sign in")}</h1>
          <p className="login-description">
            {t("查询石料、跟进采购与审批进度。", "Check stock, track orders and review approvals.")}
          </p>
          {error && <Alert type="error" role="alert" message={error} showIcon />}
          <Form
            form={form}
            initialValues={{ username: "demo_requester" }}
            layout="vertical"
            requiredMark={false}
            onFinish={submit}
            disabled={busy || loading}
          >
            <Form.Item
              name="username"
              label={t("账号", "Username")}
              rules={[
                { required: true, whitespace: true, message: t("请输入账号", "Enter your username") },
              ]}
            >
              <Input
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                prefix={<UserOutlined />}
                size="large"
              />
            </Form.Item>
            <Form.Item
              name="password"
              label={t("密码", "Password")}
              rules={[{ required: true, message: t("请输入密码", "Enter your password") }]}
            >
              <Input.Password
                autoComplete="current-password"
                size="large"
                prefix={<LockOutlined />}
                placeholder={t("请输入密码", "Enter your password")}
              />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={busy} block size="large">
              {t("登录", "Sign in")} <ArrowRightOutlined />
            </Button>
          </Form>
          <div className="demo-roles">
            <p>{t("选择演示角色", "Choose a demo role")}</p>
            <div role="group" aria-label={t("演示角色", "Demo role")}>
              {roles.map(([role, label]) => (
                <button
                  key={role}
                  type="button"
                  disabled={busy}
                  aria-pressed={username === "demo_" + role}
                  onClick={() => {
                    setError("");
                    form.setFieldsValue({ username: "demo_" + role, password: "" });
                    form.getFieldInstance("password")?.focus();
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <small aria-live="polite">
              {t("本地密码文件", "Local password file")}{" "}
              <code>instance/facet/{passwordFile}-password.txt</code>
            </small>
          </div>
        </div>
      </section>
    </main>
  );
}
