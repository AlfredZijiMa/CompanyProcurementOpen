import { ReloadOutlined } from "@ant-design/icons";
import { Button } from "../../components/ActionButton";
import { useTranslation } from "../../i18n/LocalizedText";

export default function WorkMoreActions({
  onRefresh,
  disabled = false,
}: {
  onRefresh: () => void;
  disabled?: boolean;
}) {
  const t = useTranslation();
  return (
    <Button disabled={disabled} icon={<ReloadOutlined />} onClick={onRefresh}>
      {t("刷新")}
    </Button>
  );
}
