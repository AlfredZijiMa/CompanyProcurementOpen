import { DetailsSummary } from "../../components/DetailsDisclosure";
import { supplierDisplay } from "./supplierDisplay";
import { formatDateTime } from "../../utils/dateFormat";
import type { Dict } from "./domain";
import { stoneCategoryLabel } from "./stoneCategories";
import { stateLabels, methodLabels } from "./PoolFilters";
import { Tag } from "antd";
import Status from "./Status";
const date = formatDateTime;
export function poolColumns(t: (s: string) => string, archived = false) {
  return [
    {
      title: t("人員"),
      width: 260,
      render: (_: unknown, r: Dict) => (
        <dl className="pool-cell-details">
          {[
            ["creator", "發起人"],
            ["handlers", "石房經辦人"],
            ["processors", "當前處理人"],
          ].map(([key, title]) => (
            <div key={key} className={key === "processors" ? "pool-current-person" : undefined}>
              <dt>{t(title)}</dt>
              <dd>{((r[key] as { label: string }[]) || []).map((p) => p.label).join("、") || "—"}</dd>
            </div>
          ))}
        </dl>
      ),
    },
    {
      title: t("工單狀態"),
      hidden: archived,
      width: 150,
      render: (_: unknown, r: Dict) => (
        <Status value={String(r.state)} text={stateLabels[String(r.state)] || "—"} />
      ),
    },
    {
      title: t("日期"),
      width: 210,
      render: (_: unknown, r: Dict) => (
        <dl className="pool-cell-details pool-dates">
          {[
            ["created_at", "建立日期"],
            ["closed_at", "辦結日期"],
          ].map(([key, title]) => {
            const value = date(r[key]);
            const [day, time] = value.split(" ");
            return (
              <div key={key}>
                <dt>{t(title)}</dt>
                <dd>
                  {value === "—" ? (
                    <span className="cell-meta">—</span>
                  ) : (
                    <time dateTime={String(r[key])} aria-label={value}>
                      <strong>{day}</strong>
                      <span className="pool-time">{time}</span>
                    </time>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      ),
    },
    {
      title: t("需求類型／採購方式"),
      width: 210,
      render: (_: unknown, r: Dict) => (
        <dl className="pool-cell-details">
          <div>
            <dt>{t("需求類型")}</dt>
            <dd>
              {((r.categories as string[]) || []).map((v) => stoneCategoryLabel(v, t)).join("、") || "—"}
            </dd>
          </div>
          <div>
            <dt>{t("採購方式")}</dt>
            <dd className="pool-methods">
              {((r.methods as string[]) || []).length
                ? (r.methods as string[]).map((v) => <Tag key={v}>{t(methodLabels[v] || v)}</Tag>)
                : "—"}
            </dd>
          </div>
        </dl>
      ),
    },
    {
      title: t("供應商"),
      width: 240,
      render: (_: unknown, r: Dict) => (
        <dl className="pool-cell-details">
          <div>
            <dt>{t("已選用")}</dt>
            <dd>{((r.selected_suppliers as string[]) || []).map(supplierDisplay).join("、") || "—"}</dd>
          </div>
          {((r.quoted_suppliers as string[]) || []).length > 0 && (
            <div>
              <dd>
                <details className="pool-supplier-history">
                  <DetailsSummary>
                    {t("曾報價")} · {(r.quoted_suppliers as string[]).length}
                  </DetailsSummary>
                  <ul>
                    {(r.quoted_suppliers as string[]).map((name) => (
                      <li key={name}>{supplierDisplay(name)}</li>
                    ))}
                  </ul>
                </details>
              </dd>
            </div>
          )}
        </dl>
      ),
    },
  ];
}
