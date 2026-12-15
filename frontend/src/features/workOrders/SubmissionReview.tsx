import { DetailsCollapse } from "../../components/DetailsDisclosure";
import { stoneSummary } from "./stoneSummary";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Descriptions, Space } from "antd";
import { Button } from "../../components/ActionButton";
import { useTranslation } from "../../i18n/LocalizedText";
import { api, errorMessage } from "../../api/client";
import type { InquiryOrder } from "./Inquiry";
import { newKey, label, type Dict } from "./domain";

export type SavedReviews = Record<
  string,
  {
    values: Dict;
    saved_at: string;
    details?: { assignee: string; line_ids: string[]; gaps: Record<string, string> }[];
  }
>;
export function reviewKey(action: string, context: Dict = {}) {
  return [
    action,
    ...["case_id", "packet_id", "resource_id", "stage"].map((k) => String(context[k] ?? "")),
  ].join(":");
}
export function useSubmissionReview(
  order: InquiryOrder,
  action: string,
  context: Dict,
  reload: () => Promise<void>,
  claimToken?: unknown,
) {
  const saved = order.inquiry.submission_reviews?.[reviewKey(action, context)];
  const [editing, setEditing] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    setEditing(false);
    setError("");
  }, [saved?.saved_at]);
  async function save(values: Dict) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await api.post(
        "/work-inquiries/" + order.id + "/review-save",
        {
          expected_version: order.version,
          operation: action,
          values: { ...values, ...context },
          claim_token: claimToken,
        },
        { headers: { "Idempotency-Key": newKey() } },
      );
      await reload();
      setEditing(false);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return {
    details: saved?.details,
    values: saved?.values,
    visible: !!saved && !editing,
    busy,
    error,
    save,
    edit: () => setEditing(true),
  };
}

const fields: Record<string, string> = {
  purchase_date: "实际购买日期",
  purchase_confirmed: "已与买手确认开始购买",
  remarks: "确认说明",
  reference: "送交邮件参考",
  delivery_number: "送货单号",
  shipped_confirmed: "已确认实际寄出",
  tracking_number: "快递单号",
  transport_reference: "运输方式／交接参考",
  process_number: "晶石加工单号",
  room: "收货石房",
  route: "送货方式",
  route_reason: "直送原因",
};
const routes: Record<string, string> = {
  CUSTOMS: "报关",
  DIRECT: "供应商直送",
  MAINLAND: "大陆采购送货",
};

export function ReviewValues({ order, values }: { order: InquiryOrder; values: Dict }) {
  const t = useTranslation();
  return (
    <>
      <Descriptions
        className="section-card"
        bordered
        size="small"
        column={{ xs: 1, sm: 1, md: 2, lg: 2, xl: 2, xxl: 2 }}
        items={Object.entries(fields)
          .filter(([key]) => key in values)
          .map(([key, title]) => ({
            key,
            label: t(title),
            children: (
              <span style={{ whiteSpace: "pre-wrap" }}>
                {key === "purchase_confirmed"
                  ? t(values[key] ? "是" : "否")
                  : key === "room"
                    ? t(label(values[key]))
                    : key === "route"
                      ? t(routes[String(values[key])] || String(values[key]))
                      : String(values[key] || "—")}
              </span>
            ),
          }))}
      />
      {Array.isArray(values.items) && (
        <DetailsCollapse
          defaultActiveKey={["items"]}
          items={[
            {
              key: "items",
              label: t("石料明细"),
              children: (values.items as Dict[]).map((item, index) => {
                const line = order.lines.find((l) => l.id === item.line_id);
                return (
                  <p key={index}>
                    <strong
                      className="stone-summary"
                      title={
                        stoneSummary({ ...line, quantity: item.quantity ?? line?.quantity }) || t("石料")
                      }
                    >
                      {stoneSummary({ ...line, quantity: item.quantity ?? line?.quantity }) || t("石料")}
                    </strong>
                    <br />
                    {line?.description}
                    {item.reference_quantity != null && (
                      <>
                        <br />
                        {t("送貨參考（不作收貨或計價依據）")}：{String(item.reference_quantity)}{" "}
                        {String(item.reference_unit || "—")}
                      </>
                    )}
                  </p>
                );
              }),
            },
          ]}
        />
      )}
    </>
  );
}

export function SubmissionReview({
  order,
  values,
  title,
  busy,
  onEdit,
  onSubmit,
  children,
}: {
  order: InquiryOrder;
  values: Dict;
  title: string;
  busy: boolean;
  onEdit: () => void;
  onSubmit: () => void;
  children?: ReactNode;
}) {
  const t = useTranslation();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <section
      ref={ref}
      tabIndex={-1}
      className="section-card submission-review"
      aria-label={t("覆核已保存的内容")}
    >
      <h3>{title}</h3>
      <Alert
        className="section-card"
        type="success"
        showIcon
        message={t("内容已保存，尚未提交。请核对后确认提交。")}
      />
      {children}
      <ReviewValues order={order} values={values} />
      <Space wrap className="section-card">
        <Button disabled={busy} onClick={onEdit}>
          {t("返回编辑")}
        </Button>
        <Button intent="submit" type="primary" loading={busy} onClick={onSubmit}>
          {t("确认提交")}
        </Button>
      </Space>
    </section>
  );
}
