import { Alert } from "antd";
import { useTranslation } from "../../i18n/LocalizedText";
import type { Order } from "./domain";

export default function WorkArchive({
  order,
}: {
  order: Order & { inquiry?: { creator?: string } };
  reload: () => Promise<void>;
}) {
  const t = useTranslation();
  return order.archived ? (
    <Alert
      className="section-card"
      type="success"
      showIcon
      message={t("工单已归档")}
      description={t("已完成工單自動歸檔，請從全量工單查閱")}
    />
  ) : null;
}
