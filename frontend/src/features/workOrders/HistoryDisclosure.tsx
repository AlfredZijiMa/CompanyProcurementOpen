import { DetailsSummary } from "../../components/DetailsDisclosure";
import type { ReactNode } from "react";
import { HistoryOutlined } from "@ant-design/icons";
import { useTranslation } from "../../i18n/LocalizedText";

export default function HistoryDisclosure({ children }: { children: ReactNode }) {
  const t = useTranslation();
  return (
    <details className="section-card work-history-disclosure">
      <DetailsSummary>
        <span className="history-disclosure-title">
          <HistoryOutlined aria-hidden />
          {t("查看具名确认及交接历史")}
        </span>
      </DetailsSummary>
      <div className="history-disclosure-content">{children}</div>
    </details>
  );
}
