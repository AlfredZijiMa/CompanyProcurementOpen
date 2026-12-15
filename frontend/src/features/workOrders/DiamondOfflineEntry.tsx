import { Alert } from "antd";
import { Button } from "../../components/ActionButton";
import { useTranslation } from "../../i18n/LocalizedText";

export default function DiamondOfflineEntry({ onOpen }: { onOpen: () => void }) {
  const t = useTranslation();
  return (
    <Alert
      className="section-card diamond-offline-entry"
      type="info"
      showIcon
      message={t("老板已在线下指定供应商并批准价格？")}
      description={t(
        "请先与老板确认，再由发起人登记批准内容及备注。此路径会跳过老板线上审批；尚未取得批准，请继续询价。",
      )}
      action={
        <Button type="primary" onClick={onOpen}>
          {t("前往登记老板线下批准")}
        </Button>
      }
    />
  );
}
