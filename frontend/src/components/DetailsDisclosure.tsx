import type { ReactNode } from "react";
import { Collapse, type CollapseProps } from "antd";
import { DownOutlined, UpOutlined } from "@ant-design/icons";
import { useTranslation } from "../i18n/LocalizedText";

export function ToggleAction({ expanded }: { expanded: boolean }) {
  const t = useTranslation();
  return (
    <span className="preview-toggle-action">
      {expanded ? <UpOutlined /> : <DownOutlined />}
      {t(expanded ? "收起详情" : "展开详情")}
    </span>
  );
}

export function DetailsCollapse({ className = "", ...props }: CollapseProps) {
  return (
    <Collapse
      {...props}
      className={`details-collapse ${className}`}
      expandIconPosition="end"
      expandIcon={({ isActive }) => <ToggleAction expanded={!!isActive} />}
    />
  );
}

export function DetailsSummary({ children }: { children: ReactNode }) {
  return (
    <summary className="details-summary">
      <span className="details-title">{children}</span>
      <span className="when-closed">
        <ToggleAction expanded={false} />
      </span>
      <span className="when-open">
        <ToggleAction expanded />
      </span>
    </summary>
  );
}
