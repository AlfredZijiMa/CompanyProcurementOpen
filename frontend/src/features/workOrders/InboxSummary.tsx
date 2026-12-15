import { PlusOutlined, LineChartOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { useLanguage } from "../../i18n/LanguageProvider";
import type { Dict, Metadata } from "./domain";

interface SummaryProps {
  items: Dict[];
  orderCount: number;
  meta?: Metadata;
  monitor: boolean;
  busy: boolean;
}

export default function InboxSummary({ items, orderCount, meta, monitor, busy }: SummaryProps) {
  const { t } = useLanguage();
  const overdueCount = items.filter((item) => item.overdue === true).length;
  const values = [
    [t("待办工单", "Open orders"), orderCount],
    [t("待办事项", "Tasks"), items.length],
    [t("到期提醒", "Overdue tasks"), overdueCount],
  ] as const;
  return (
    <section className="inbox-summary" aria-label={t("待办概览", "Inbox overview")} aria-busy={busy}>
      <dl>
        {values.map(([label, count]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{busy && !items.length ? "–" : count}</dd>
          </div>
        ))}
      </dl>
      {meta?.can_create && !meta.is_admin && (
        <Link to="/work-orders/new">
          <PlusOutlined />
          {t("新建工单", "New work order")}
        </Link>
      )}
      {meta?.is_admin && !monitor && (
        <Link to="/work-monitor">
          <LineChartOutlined />
          {t("业务监控", "Work monitor")}
        </Link>
      )}
    </section>
  );
}
