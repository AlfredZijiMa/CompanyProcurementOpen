import { useTranslation } from "../i18n/LocalizedText";
import { Spin, Result } from "antd";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../features/auth/AuthProvider";
export function ProtectedRoute({ permission }: { permission?: string }) {
  const translateUi = useTranslation();

  const { user, loading, can } = useAuth();
  const location = useLocation();
  if (loading) return <Spin fullscreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.must_change_password && location.pathname !== "/account")
    return <Navigate to="/account" replace />;
  if (permission && !can(permission))
    return (
      <Result
        status="403"
        title={translateUi("没有操作权限")}
        subTitle={translateUi("请联络系统管理员。")}
      />
    );
  return <Outlet />;
}
