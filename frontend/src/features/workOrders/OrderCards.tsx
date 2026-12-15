import { Checkbox, Empty, Pagination, Spin } from "antd";
import { Link, useLocation } from "react-router-dom";
import phases from "../../../../backend/app/workflow_phases.json";
import { useTranslation } from "../../i18n/LocalizedText";
import { formatDateTime } from "../../utils/dateFormat";
import type { Dict } from "./domain";
import DocumentAccess from "./DocumentAccess";
import PoReference from "./PoReference";
import Status from "./Status";

interface CardProps {
  items: Dict[];
  loading: boolean;
  archived: boolean;
  selected: string[];
  selectable: boolean;
  onSelect: (ids: string[]) => void;
  page: number;
  total: number;
  onPage: (page: number) => void;
  emptyText: string;
}

export function OrderCards({
  items,
  loading,
  archived,
  selected,
  selectable,
  onSelect,
  page,
  total,
  onPage,
  emptyText,
}: CardProps) {
  const t = useTranslation();
  const { pathname, search } = useLocation();
  const state = { workOrderFrom: pathname + search };

  return (
    <Spin spinning={loading}>
      <div className="order-cards">
        {!items.length && !loading && <Empty description={emptyText} />}
        {items.map((order) => {
          const id = String(order.id);
          const link = "/work-orders/" + id + (order.read_only ? "/form" : "");
          const processors = order.processors as { label: string }[] | undefined;
          const phase = phases.find((p) => p.id === order.phase);
          return (
            <article key={id} className="order-card">
              <div className="order-card-row">
                <Link to={link} state={state}>
                  <PoReference value={order.source_reference || order.number} />
                </Link>
                {selectable && order.can_delete === true && (
                  <Checkbox
                    aria-label={t("选取工单 {number}", { number: order.number })}
                    disabled={loading}
                    checked={selected.includes(id)}
                    onChange={(event) =>
                      onSelect(
                        event.target.checked
                          ? [...selected, id]
                          : selected.filter((other) => other !== id),
                      )
                    }
                  />
                )}
              </div>
              <h2>
                <Link to={link} state={state}>
                  {String(order.title || order.number)}
                </Link>
              </h2>
              <div className="cell-meta">{String(order.number)}</div>
              {!archived && <Status value={String(order.status)} text={phase?.label} />}
              <dl>
                <div>
                  <dt>{t("石料明细")}</dt>
                  <dd>{String(order.line_count ?? "—")}</dd>
                </div>
                {archived ? (
                  <div>
                    <dt>{t("办结日期")}</dt>
                    <dd>{formatDateTime(order.closed_at)}</dd>
                  </div>
                ) : (
                  <div>
                    <dt>{t("当前处理人")}</dt>
                    <dd>{processors?.map((p) => p.label).join("、") || "—"}</dd>
                  </div>
                )}
              </dl>
              <div className="order-card-row">
                <Link className="work-action-link primary" to={link} state={state}>
                  {t("打开工单")}
                </Link>
                <DocumentAccess id={id} />
              </div>
            </article>
          );
        })}
      </div>
      <Pagination
        simple
        current={page}
        total={total}
        pageSize={20}
        hideOnSinglePage
        showSizeChanger={false}
        onChange={onPage}
      />
    </Spin>
  );
}
