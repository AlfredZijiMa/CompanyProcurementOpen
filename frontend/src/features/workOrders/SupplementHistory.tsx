import { DetailsCollapse } from "../../components/DetailsDisclosure";
import { useTranslation } from "../../i18n/LocalizedText";
import { formatDateTime } from "../../utils/dateFormat";
import { supplierDisplay } from "./supplierDisplay";

const steps = {
  submitted: "买手提交，待审批主管审批",
  adopted: "买手沿用已批报价",
  review_started: "审批主管开始审批",
  review_approved: "审批主管批准，待老板审批",
  boss_approved: "老板批准，交买手安排送货",
  review_returned: "审批主管退回",
  boss_returned: "老板退回",
  recalled: "买手撤回",
  deleted: "买手删除已撤回申请",
  draft: "暂存补充供应商草稿",
  edited: "重新编辑已撤回申请",
  cancelled: "取消补充供应商草稿",
};
type HistoryEvent = { step: keyof typeof steps; actor: string; at: string };
export type SupplementOperation = HistoryEvent & { stone: string; round: number | null };
export interface SupplementHistoryItem {
  id: string;
  stone: string;
  supplier_name: string;
  events: HistoryEvent[];
}

export function SupplementOperationLog({ items = [] }: { items?: SupplementOperation[] }) {
  const t = useTranslation();
  if (!items.length) return null;
  return (
    <section>
      <h2 className="purchase-paper-section">{t("补充供应商操作记录")}</h2>
      <ol>
        {items.map((e, i) => (
          <li key={i}>
            {[
              e.round && "#" + e.round,
              e.stone,
              t(steps[e.step]),
              e.actor,
              formatDateTime(e.at) + " HKT",
            ]
              .filter(Boolean)
              .join(" · ")}
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function SupplementHistory({ items = [] }: { items?: SupplementHistoryItem[] }) {
  const t = useTranslation();
  if (!items.length) return null;
  return (
    <DetailsCollapse
      items={[
        {
          key: "history",
          label: t("已批准的补充供应商") + " (" + items.length + ")",
          children: items.map((item, i) => (
            <section key={item.id}>
              <strong>
                #{items.length - i} · {item.stone} · {supplierDisplay(item.supplier_name)}
              </strong>
              <ol>
                {item.events.map((e, j) => (
                  <li key={j}>
                    {t(steps[e.step])} · {e.actor} · {formatDateTime(e.at)} HKT
                  </li>
                ))}
              </ol>
            </section>
          )),
        },
      ]}
    />
  );
}
