import { translateUiText } from "../i18n/LocalizedText";
import { translateValue } from "../i18n/LocalizedText";
import { useTranslation } from "../i18n/LocalizedText";
import { LocalizedText } from "../i18n/LocalizedText";
import { LanguageSwitch, useLanguage } from "../i18n/LanguageProvider";
import { isQuickApprover } from "../features/workOrders/bossApproval";
import { Button } from "../components/ActionButton";
import { useEffect, useState } from "react";
import { Layout, Menu, Avatar, App, Space, Drawer, Grid, Tooltip } from "antd";
import {
  AppstoreOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  LinkOutlined,
  LogoutOutlined,
  MenuOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  UnorderedListOutlined,
  SolutionOutlined,
  UserOutlined,
  ReadOutlined,
} from "@ant-design/icons";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../features/auth/AuthProvider";
import { api, errorMessage } from "../api/client";
import type { Envelope } from "../types";
import { confirmLeaveUnsaved } from "../hooks/useUnsavedChanges";
import { BrandLogo } from "../components/BrandLogo";
import { NotificationBell } from "../components/NotificationBell";
import { useMetadata } from "../features/workOrders/WorkMetadata";
import { navigationLocation } from "../features/workOrders/navigation";

const workflow = (key: string, label: string) => ({
  key: `/modules/${key}`,
  label,
});
export default function InternalLayout() {
  const translateUi = useTranslation();

  const { language } = useLanguage();
  const { user, can, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { message, modal } = App.useApp();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [companyName, setCompanyName] = useState("棱光珠宝有限公司");
  const { meta, error: navError } = useMetadata();
  useEffect(() => {
    if (!user?.must_change_password)
      void api
        .get<Envelope<{ company_name: string }>>("/system-info")
        .then((response) => {
          setCompanyName(response.data.data.company_name);
        })
        .catch(() => undefined);
  }, [user?.id, user?.must_change_password]);
  const screens = Grid.useBreakpoint();
  const mobile = !screens.lg;
  useEffect(() => {
    setMobileOpen(false);
    document.getElementById("main-content")?.focus({ preventScroll: true });
  }, [location.pathname]);
  const items = [
    ...(can("dashboard.read")
      ? [
          {
            key: isQuickApprover(meta) ? "/approvals" : "/",
            icon: <AppstoreOutlined />,
            label: translateUi(isQuickApprover(meta) ? "我的审批" : "我的待办"),
          },
        ]
      : []),
    ...(can("procurement.read")
      ? [
          { key: "/work-orders", icon: <UnorderedListOutlined />, label: translateUi("我的工單") },
          { key: "/work-orders?scope=all", icon: <FileTextOutlined />, label: translateUi("全量工單") },
          { key: "/po-associations", icon: <LinkOutlined />, label: translateUi("多PO关联") },
        ]
      : []),
    ...(meta?.is_admin
      ? [{ key: "/work-monitor", label: translateUi("业务监控"), icon: <SolutionOutlined /> }]
      : []),
    ...(can("admin.users")
      ? [
          {
            key: "administration",
            icon: <DatabaseOutlined />,
            label: translateUi("系统管理"),
            children: [
              workflow("users", translateUi("帳戶生命週期")),
              workflow("roles", translateUi("權限模型（唯讀）")),
              workflow("audit", translateUi("稽核監控與匯出")),
              { key: "/supplier-directory", label: translateUi("供應商審核管理") },
              { key: "/work-configuration", label: translateUi("流程责任与派单") },
            ],
          },
        ]
      : []),
  ].filter((item) => !("children" in item) || !!item.children?.length);
  const { selected, group: currentGroup } = navigationLocation(
    location.pathname,
    location.search,
    meta?.workspaces || [],
  );
  async function signOut() {
    if (!(await confirmLeaveUnsaved(modal))) return;
    try {
      await logout();
      navigate("/login");
    } catch (e) {
      void message.error(errorMessage(e));
    }
  }
  const compact = collapsed && !mobile;
  const toggleLabel = mobile ? "收合作業導覽" : collapsed ? "展開作業導覽" : "收合作業導覽";
  async function openAccount() {
    if (location.pathname === "/account") {
      setMobileOpen(false);
      return;
    }
    if (await confirmLeaveUnsaved(modal)) navigate("/account");
  }
  const navigation = (
    <div className={`sidebar-shell${compact ? " is-collapsed" : ""}`}>
      <div className="sidebar-brand">
        <BrandLogo compact={compact} />
        <div className="sidebar-heading">
          <Tooltip title={translateValue(toggleLabel, translateUi)} placement="right">
            <Button
              className="sidebar-toggle"
              aria-label={translateValue(toggleLabel, translateUi)}
              aria-expanded={mobile ? mobileOpen : !collapsed}
              aria-controls="primary-navigation"
              icon={compact ? <MenuUnfoldOutlined aria-hidden /> : <MenuFoldOutlined aria-hidden />}
              onClick={() => (mobile ? setMobileOpen(false) : setCollapsed((v) => !v))}
            />
          </Tooltip>
          {!compact && (
            <div className="sidebar-product">
              <strong>
                <LocalizedText text={"石料工单平台"} />
              </strong>
              <small>
                {translateUi(
                  meta?.is_admin
                    ? "全域管理"
                    : meta?.account_set === "UAT"
                      ? "UAT 测试工作空间"
                      : "依职责显示作业",
                )}
              </small>
            </div>
          )}
        </div>
      </div>
      <div className="sidebar-scroll">
        {navError && (
          <p className="navigation-error" role="alert">
            {navError}
          </p>
        )}
        <nav id="primary-navigation" aria-label={translateUi("主要导览")}>
          <Menu
            key={`${user?.id}-${currentGroup || "home"}`}
            theme="dark"
            mode="inline"
            items={items}
            selectedKeys={[location.pathname === "/approvals" ? "/approvals" : selected]}
            defaultOpenKeys={currentGroup ? [currentGroup] : []}
            onClick={async ({ key }) => {
              if (key !== location.pathname + location.search && (await confirmLeaveUnsaved(modal)))
                navigate(key, { state: { poolFrom: location.pathname + location.search } });
            }}
          />
        </nav>
        {!compact && <div className="sidebar-landscape" aria-hidden="true" />}
      </div>
      <section className="sidebar-account" aria-label={translateUi("帐号操作")}>
        <Tooltip
          title={translateValue(
            compact ? translateUiText("{value0} · 我的帳戶", { value0: user?.display_name }) : undefined,
            translateUi,
          )}
          placement="right"
        >
          <Button
            className="sidebar-account-button"
            type="text"
            aria-label={translateUi("我的帐户")}
            title={translateValue(user?.display_name, translateUi)}
            onClick={() => void openAccount()}
          >
            <Avatar className="user-avatar" size={32}>
              {user?.display_name.replace(/^\[UAT\]\s*/i, "").slice(0, 1) || (
                <UserOutlined aria-hidden />
              )}
            </Avatar>
            {!compact && (
              <span className="sidebar-account-info">
                <span className="sidebar-account-name">{user?.display_name}</span>
                <span className="sidebar-account-caption">
                  <LocalizedText text={"我的帐户"} />
                </span>
              </span>
            )}
          </Button>
        </Tooltip>
        <Tooltip title={translateValue(compact ? "登出" : undefined, translateUi)} placement="right">
          <Button
            className="sidebar-logout"
            type="text"
            icon={<LogoutOutlined aria-hidden />}
            aria-label={translateUi("登出")}
            onClick={() => void signOut()}
          >
            {!compact && translateUiText("登出")}
          </Button>
        </Tooltip>
      </section>
    </div>
  );
  return (
    <Layout className="application">
      <a className="skip-link" href="#main-content">
        <LocalizedText text={"跳至主要内容"} />
      </a>
      {!mobile && (
        <Layout.Sider
          width={236}
          theme="light"
          collapsible
          trigger={null}
          collapsed={collapsed}
          onCollapse={setCollapsed}
        >
          {navigation}
        </Layout.Sider>
      )}
      {mobile && (
        <Drawer
          title={translateUi("石料工单 · 作业导览")}
          placement="left"
          open={mobileOpen}
          onClose={() => setMobileOpen(false)}
          width={280}
          className="mobile-navigation"
          styles={{ body: { padding: 0 } }}
        >
          {navigation}
        </Drawer>
      )}
      <Layout>
        <Layout.Header className="topbar">
          <Space>
            {mobile && (
              <>
                <Button
                  aria-label={translateUi("开启作业导览")}
                  aria-expanded={mobileOpen}
                  icon={<MenuOutlined />}
                  onClick={() => setMobileOpen(true)}
                />
                <BrandLogo compact className="topbar-logo" />
              </>
            )}
            <span className="topbar-title">
              <LocalizedText text={"石料工单平台 "} />
              <span className="topbar-divider">／</span>{" "}
              <span className="muted">
                <LocalizedText text={"内部协作"} />
              </span>
            </span>
          </Space>
          <Space>
            <LanguageSwitch />
            <Button
              className="manual-header-link"
              icon={
                <span className="manual-header-icon">
                  <ReadOutlined aria-hidden />
                </span>
              }
              href={
                language === "zh-CN" ? "/assets/user-manual.html" : "/assets/user-manual.html#english"
              }
              target="_blank"
              rel="noopener noreferrer"
              aria-label={translateUi("使用手册（另开分页）")}
            >
              {screens.sm ? translateUiText("使用手冊") : translateUiText("手冊")}
            </Button>
            {!user?.must_change_password && can("procurement.read") && (
              <NotificationBell key={user?.id} />
            )}
          </Space>
        </Layout.Header>
        <Layout.Content id="main-content" tabIndex={-1} role="main" className="main-content">
          <Outlet />
        </Layout.Content>
        <Layout.Footer className="app-footer">
          <span className="footer-wordmark">FACET</span>
          <span>
            <LocalizedText text={"棱光珠宝 · 石料工单平台"} />
          </span>
          <small>
            <LocalizedText text={companyName} />
            <LocalizedText text={" · 内部使用"} />
          </small>
        </Layout.Footer>
      </Layout>
    </Layout>
  );
}
