import { translateUiText } from "../i18n/LocalizedText";
import { useTranslation } from "../i18n/LocalizedText";
import { Result } from "antd";
import { useParams } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../features/auth/AuthProvider";
const titles: Record<string, string> = {
  inventory: "庫存確認",
  quotations: "詢價比較",
  approvals: "審批記錄",
  purchases: "採購單",
  arrivals: "到廠記錄",
  selection: "選石記錄",
  returns: "退貨記錄",
  invoices: "供應商發票",
  archive: "財務歸檔",
  materials: "石料資料",
  users: "使用者",
  roles: "角色與權限",
  settings: "系統設定",
};
export default function PlaceholderPage() {
  const translateUi = useTranslation();

  const { module = "" } = useParams();
  const { user } = useAuth();
  if (["users", "roles", "settings"].includes(module) && !user?.roles.includes("ADMIN"))
    return <Result status="403" title={translateUi("没有操作权限")} />;
  return (
    <>
      <PageHeader title={titles[module] || translateUiText("功能規劃")} />
      <Result
        status="info"
        title={translateUi("此功能将分阶段开放")}
        subTitle="目前可使用採購申請、供應商管理及英文詢價單預覽。"
      />
    </>
  );
}
