import { translateUiText } from "../../i18n/LocalizedText";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { useEffect, useState } from "react";
import { Alert, Spin } from "antd";
import { errorMessage } from "../../api/client";
import { get, type Order } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import PurchasePaper from "./PurchasePaper";
import OrderDocumentSheet from "./OrderDocumentSheet";
import PrintSummary from "./PrintSummary";

/** Fetch the authorized document projection, never a processing form or command. */
export default function DocumentPreview({
  id,
  onReady,
}: {
  id: string;
  onReady?: (ready: boolean) => void;
}) {
  const translateUi = useTranslation();

  const [order, setOrder] = useState<Order>();
  const [error, setError] = useState("");
  useEffect(() => {
    onReady?.(!!order && !error);
  }, [order, error, onReady]);
  useEffect(() => {
    let current = true;
    setOrder(undefined);
    setError("");
    void get<Order>(`/work-orders/${encodeURIComponent(id)}?document=1`)
      .then((value) => {
        if (current) setOrder(value);
      })
      .catch((e) => {
        if (current) setError(errorMessage(e));
      });
    return () => {
      current = false;
    };
  }, [id]);
  if (error)
    return (
      <Alert
        type="error"
        showIcon
        message={translateUi("完整工单暂时无法载入")}
        description={translateValue(
          translateUiText("{value0}。可關閉後重新開啟；本次作業輸入仍保留。", { value0: error }),
          translateUi,
        )}
      />
    );
  if (!order) return <Spin />;
  return (
    <div className="work-document-preview" aria-label={translateUi("完整工单唯读预览")}>
      <p>
        <LocalizedText text={"已保存版本 "} />
        {order.version} · {order.number}
      </p>
      {order.data.flow_kind === "STEP1_INQUIRY" ? (
        <PurchasePaper order={order as InquiryOrder} />
      ) : (
        <>
          <OrderDocumentSheet order={order} />
          <PrintSummary order={order} />
        </>
      )}
    </div>
  );
}
