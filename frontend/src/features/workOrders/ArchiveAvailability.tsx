import { Button } from "../../components/ActionButton";
import { InboxOutlined, InfoCircleOutlined } from "@ant-design/icons";
import { useTranslation } from "../../i18n/LocalizedText";

export const archiveCompleted = (status: unknown) =>
  ["CLOSED", "CLOSED_STOCK", "CLOSED_INTERNAL", "CLOSED_PURCHASE"].includes(String(status));
export default function ArchiveAvailability({
  order,
  onArchive,
  busy = false,
}: {
  order: {
    id?: unknown;
    status?: unknown;
    archived?: unknown;
    can_archive?: unknown;
    can_unarchive?: unknown;
  };
  onArchive?: () => void;
  busy?: boolean;
}) {
  const t = useTranslation();
  const allowed = (order.archived ? order.can_unarchive : order.can_archive) === true;
  const reason = order.archived
    ? "已归档；由发起人取消归档"
    : archiveCompleted(order.status)
      ? "已办结；仅发起人可归档"
      : "整单尚未办结，暂不可归档";
  return (
    <div className="pool-archive-action">
      <Button icon={<InboxOutlined />} disabled={!allowed || busy} onClick={onArchive}>
        {t(order.archived ? "取消归档" : "归档")}
      </Button>
      {!allowed && (
        <div className="pool-archive-reason">
          <InfoCircleOutlined /> <span>{t(reason)}</span>
        </div>
      )}
    </div>
  );
}
