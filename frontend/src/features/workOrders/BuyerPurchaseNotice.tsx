import { ToggleAction } from "../../components/DetailsDisclosure";
import { useEffect, useRef, useState } from "react";
import { Alert } from "antd";
import { Button } from "../../components/ActionButton";
import { useTranslation } from "../../i18n/LocalizedText";
import { useLocation } from "react-router-dom";
import type { InquiryOrder } from "./Inquiry";
import type { FulfilRecord } from "./InquiryFulfilment";

type ApprovedLine = {
  stone: string;
  specification: string;
  quantity: string;
  unit: string;
  supplier: string;
  purchase_supplier_name?: string;
  price: string;
  currency: string;
  price_unit: string;
};

export default function BuyerPurchaseNotice({
  order,
  record,
  targeted,
}: {
  order: InquiryOrder;
  record: FulfilRecord;
  targeted: boolean;
}) {
  const t = useTranslation();
  const notice = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const detailsId = `purchase-details-${record.id}`;
  const location = useLocation();
  useEffect(() => {
    if (targeted) notice.current?.scrollIntoView?.({ block: "center" });
  }, [targeted, location.key]);
  const lines = record.data.approved_purchase_lines as ApprovedLine[];
  return (
    <div ref={notice} className="section-card">
      <Alert
        type="success"
        showIcon
        message={
          <strong>
            {t(
              record.data.awaiting_supplement_dispatch
                ? "補充供應商已批准，待買手安排送貨"
                : record.status === "READY"
                  ? "審批已通過，可以購買"
                  : "審批已通過，已登記購買",
            )}
          </strong>
        }
        description={t(
          record.data.can_dispatch_direct
            ? "由指定買手聯絡供應商，登記購買並發往石房。"
            : "購買步驟由工單發起人檢查及驗收。",
        )}
        action={
          <Button
            type="text"
            className="details-action-button"
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={() => setExpanded((open) => !open)}
          >
            <ToggleAction expanded={expanded} />
          </Button>
        }
      />
      <article id={detailsId} className="buyer-purchase-details" hidden={!expanded}>
        <h2>
          {t("已批准購買資料")} · {order.number}
        </h2>
        <p>
          {order.title} · {t("發起人")} {order.inquiry.creator}
        </p>
        {order.source_reference && <p>PO · {order.source_reference}</p>}
        <table>
          <thead>
            <tr>
              {["石料／規格", "供應商", "外購數量", "買價"].map((label) => (
                <th key={label}>{t(label)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>
                  {l.stone} {l.specification}
                </td>
                <td>{l.purchase_supplier_name ?? l.supplier}</td>
                <td>
                  {l.quantity} {l.unit}
                </td>
                <td>{l.price ? `${l.price} ${l.currency} / ${l.price_unit}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </article>
    </div>
  );
}
