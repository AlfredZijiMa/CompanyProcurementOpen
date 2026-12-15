import type { ReactNode } from "react";
import { RollbackOutlined } from "@ant-design/icons";
import { useTranslation } from "../../i18n/LocalizedText";

export default function RecallActions({ children }: { children: ReactNode }) {
  const t = useTranslation();
  return (
    <fieldset className="work-recall-actions">
      <legend>
        <RollbackOutlined aria-hidden /> {t("撤回操作（選用）")}
      </legend>
      {children}
    </fieldset>
  );
}
