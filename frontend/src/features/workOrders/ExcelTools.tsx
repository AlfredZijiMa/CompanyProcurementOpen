import { DetailsSummary } from "../../components/DetailsDisclosure";
import type { ReactNode } from "react";
import { FileExcelOutlined } from "@ant-design/icons";
import { useTranslation } from "../../i18n/LocalizedText";
export default function ExcelTools({
  children,
  title = "使用 Excel 辅助填写（选用）",
  className = "",
  defaultOpen = false,
}: {
  children: ReactNode;
  title?: string;
  className?: string;
  defaultOpen?: boolean;
}) {
  const t = useTranslation();
  return (
    <details className={`section-card work-excel-tools ${className}`} open={defaultOpen || undefined}>
      <DetailsSummary>
        <span className="excel-disclosure-label">
          <FileExcelOutlined aria-hidden />
          {t(title)}
        </span>
      </DetailsSummary>
      {children}
    </details>
  );
}
