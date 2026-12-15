import { SupplementSelection } from "./SupplementSelection";
import { stoneSummary } from "./stoneSummary";
import { supplierDisplay } from "./supplierDisplay";
import { useState } from "react";
import { Alert, App, Card, Form, Input, InputNumber, Modal, Select, Space } from "antd";
import { Button, actionConfirmation } from "../../components/ActionButton";
import { api, errorMessage } from "../../api/client";
import { useTranslation } from "../../i18n/LocalizedText";
import { newKey } from "./domain";
import type { Dict } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import type { FulfilRecord } from "./InquiryFulfilment";

type Quote = {
  current?: boolean;
  supplier_private?: boolean;
  quote_id?: string;
  supplier_name: string;
  price: string;
  currency: string;
  unit: string;
};
type Supplement = {
  id: string;
  line_id: string;
  status: string;
  reason: string | null;
  quantity: string | null;
  quote: Quote;
  candidates?: Quote[];
  can_review: boolean;
  can_recall?: boolean;
  can_delete?: boolean;
  review_started?: boolean;
  review_snapshot?: Dict;
  previous_quote?: Quote;
};
export type SupplementState = {
  buyer: boolean;
  supplier_names?: string[];
  supplier_pending_names?: string[];
  lines: {
    id: string;
    label: string;
    quotes: Quote[];
    draft?: {
      step?: "quote" | "saved";
      source_id?: string;
      approved_id?: string;
      candidates: Quote[];
      recommended_index: number | null;
    } | null;
  }[];
  entries: Supplement[];
};
export function hasSupplementDraft(record: FulfilRecord) {
  const state = record.data.supplier_supplements as SupplementState | undefined;
  return state?.buyer && state.lines.some((l) => !!l.draft);
}
const statuses: Record<string, string> = {
  REVIEW: "待審批主管審批",
  BOSS: "待老闆審批",
  APPROVED: "已批准",
  RETURNED: "已退回",
  RECALLED: "已撤回",
};

function QuoteFields({ lockName = false }: { lockName?: boolean }) {
  const t = useTranslation();
  return (
    <Space wrap>
      <Form.Item name="supplier_name" label={t("供應商")} rules={[{ required: true, whitespace: true }]}>
        <Input readOnly={lockName} maxLength={200} />
      </Form.Item>
      <Form.Item name="price" label={t("單價")} rules={[{ required: true }]}>
        <InputNumber stringMode min="0.0001" precision={4} />
      </Form.Item>
      <Form.Item name="currency" label={t("幣種")} rules={[{ required: true }]}>
        <Select options={["HKD", "CNY", "USD", "EUR", "JPY", "GBP"].map((value) => ({ value }))} />
      </Form.Item>
      <Form.Item name="unit" label={t("計價單位")} rules={[{ required: true }]}>
        <Select options={["CT", "粒", "PCS", "KG", "G"].map((value) => ({ value }))} />
      </Form.Item>
    </Space>
  );
}

export default function SupplierSupplements({
  order,
  record,
  state,
  reload,
  onPurchased,
  onSubmitted,
}: {
  order: InquiryOrder;
  record: FulfilRecord;
  state: SupplementState;
  reload: () => Promise<void>;
  onPurchased?: () => void;
  onSubmitted?: () => void;
}) {
  const t = useTranslation();
  const describe = (q: Quote) =>
    supplierDisplay(q.supplier_name) +
    " · " +
    (q.supplier_private
      ? t("已批報價保密，無需填寫單價。")
      : q.currency + " " + q.price + " / " + q.unit);
  const [lineId, setLineId] = useState((state.lines.find((l) => l.draft) || state.lines[0])?.id);
  const { modal } = App.useApp();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  async function send(action: string, values: Record<string, unknown>) {
    setError("");
    setBusy(true);
    try {
      const response = await api.post<{ data: InquiryOrder }>(
        "/work-inquiries/" + order.id + "/fulfil-supplement-" + action,
        { ...values, resource_id: record.id, expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      const updated = response.data.data.inquiry.fulfilment?.records.find((r) => r.id === record.id)
        ?.data.supplier_supplements as SupplementState | undefined;
      const submitted = updated?.entries.find(
        (entry) => !state.entries.some((previous) => previous.id === entry.id),
      );

      await reload();
      window.dispatchEvent(new Event("notifications-updated"));
      if (action === "submit" && submitted?.status === "APPROVED") onPurchased?.();
      else if (action === "submit" && submitted) onSubmitted?.();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const editing = state.buyer && !!onPurchased;
  function confirmRecall(entry: Supplement) {
    modal.confirm(
      actionConfirmation(
        {
          centered: true,
          title: t("撤回此補充申請？"),
          content: <p>{describe(entry.quote)}</p>,
          okText: t("撤回申請"),
          cancelText: t("取消"),
          onOk: () => send("recall", { supplement_id: entry.id }),
        },
        "recall",
      ),
    );
  }
  const pendingEntries = state.entries.filter((e) => e.status === "REVIEW" || e.status === "BOSS");
  const pendingLineIds = new Set(pendingEntries.map((e) => e.line_id));
  const selectedPending = pendingEntries.filter((e) => e.line_id === lineId);
  const editingSource =
    editing && !pendingLineIds.has(lineId)
      ? state.lines.find((l) => l.id === lineId)?.draft?.source_id
      : undefined;
  const approvalStages = [
    ...new Set(
      selectedPending.map((e) =>
        e.review_started && e.status === "REVIEW" ? "審批主管審批中" : statuses[e.status],
      ),
    ),
  ];
  if (!editing && !state.entries.length) return null;
  return (
    <Card
      size="small"
      title={t("補充供應商")}
      extra={
        editing &&
        !pendingLineIds.has(lineId) && (
          <Button danger disabled={busy} onClick={() => setCancelOpen(true)}>
            {t("取消新增")}
          </Button>
        )
      }
    >
      <Modal
        open={cancelOpen}
        centered
        title={t("取消新增供應商？")}
        okText={t("清除草稿並返回供貨")}
        cancelText={t("繼續編輯")}
        confirmLoading={busy}
        okButtonProps={{ danger: true }}
        onCancel={() => {
          if (!busy) setCancelOpen(false);
        }}
        onOk={async () => {
          if (busy) return;
          if (!state.lines.some((l) => l.draft) || (await send("cancel", {}))) onPurchased?.();
          setCancelOpen(false);
        }}
      >
        {t("將清除此採購子單所有石料已保存及未保存的補充報價草稿，並返回供貨頁。")}
      </Modal>
      {error && <Alert type="error" showIcon message={error} />}
      {editing && (
        <>
          {(state.lines.length > 1 || !pendingLineIds.has(lineId)) && (
            <label>
              {t("石料項目")}
              <Select
                style={{ width: "100%" }}
                aria-label={t("石料項目")}
                value={lineId}
                disabled={busy}
                onChange={setLineId}
                options={state.lines.map((l) => ({
                  value: l.id,
                  label: stoneSummary(order.lines?.find((item) => item.id === l.id)) || l.label,
                }))}
              />
            </label>
          )}
          <Alert
            type="info"
            showIcon
            message={
              approvalStages.length
                ? approvalStages.map((stage) => t(stage)).join(" / ")
                : t("同一石料同時只可提交一批報價審批。")
            }
            description={
              <>
                {selectedPending.length > 0 && (
                  <div>
                    {t(
                      "此石料的在審申請全部結束後，才可提交下一批。老闆批准或審批人退回，即結束該批審批。",
                    )}
                  </div>
                )}
                {selectedPending.some((e) => e.can_recall) && (
                  <div>{t("審批主管尚未開始的申請也可撤回，撤回即結束該批審批。")}</div>
                )}
                {t("其他石料可分別提交審批。")}
              </>
            }
          />
        </>
      )}
      {state.entries
        .filter((e) => !editing || (e.line_id === lineId && e.id !== editingSource))
        .map((e) => (
          <Card
            size="small"
            key={e.id}
            title={state.lines.find((l) => l.id === e.line_id)?.label}
            extra={
              <Space wrap>
                {t(e.status === "REVIEW" && e.review_started ? "審批主管審批中" : statuses[e.status])}
                {e.can_recall && (
                  <Button intent="recall" disabled={busy} onClick={() => confirmRecall(e)}>
                    {t("撤回申請")}
                  </Button>
                )}
                {editing &&
                  e.can_delete &&
                  !pendingLineIds.has(e.line_id) &&
                  !state.lines.find((l) => l.id === e.line_id)?.draft && (
                    <Button disabled={busy} onClick={() => send("edit", { supplement_id: e.id })}>
                      {t("繼續編輯")}
                    </Button>
                  )}
              </Space>
            }
          >
            <p>
              {describe(e.quote)}
              {e.quantity && (
                <>
                  {" "}
                  · {t("擬補數量")} {e.quantity}
                </>
              )}
              {e.reason && <> · {e.reason}</>}
            </p>
            {!!e.candidates?.length && (
              <ul>
                {e.candidates.map((q, i) => (
                  <li key={i}>{describe(q)}</li>
                ))}
              </ul>
            )}
            {e.can_review && e.status === "REVIEW" && !e.review_started && (
              <Button
                type="primary"
                disabled={busy}
                onClick={() => send("start", { supplement_id: e.id })}
              >
                {t("開始審批主管審批")}
              </Button>
            )}
            {e.can_review && (e.status === "BOSS" || e.review_started) && (
              <Form
                layout="vertical"
                disabled={busy}
                initialValues={e.quote}
                onFinish={(v) => send("decide", { ...v, supplement_id: e.id, decision: "APPROVED" })}
              >
                {e.status === "BOSS" && <QuoteFields />}
                <Space>
                  <Button htmlType="submit" type="primary">
                    {t("批准報價")}
                  </Button>
                  <Button onClick={() => send("decide", { supplement_id: e.id, decision: "RETURNED" })}>
                    {t("退回")}
                  </Button>
                </Space>
              </Form>
            )}
          </Card>
        ))}
      {editing && (
        <>
          {state.lines
            .filter((l) => !pendingLineIds.has(l.id))
            .map((l) => (
              <div key={l.id} hidden={lineId !== l.id}>
                {l.quotes.some((q) => q.current) ? (
                  <SupplementSelection
                    key={l.draft?.source_id || l.id}
                    line={l}
                    unit={order.lines?.find((item) => item.id === l.id)?.unit || "CT"}
                    names={state.supplier_names || []}
                    pendingNames={state.supplier_pending_names || []}
                    busy={busy}
                    submit={(v) => send("submit", v)}
                    saveDraft={(v) =>
                      l.draft?.source_id && Array.isArray(v.candidates) && v.candidates.length === 0
                        ? send("delete", { supplement_id: l.draft.source_id })
                        : send("draft", v)
                    }
                  />
                ) : (
                  <Alert
                    type="warning"
                    showIcon
                    message={t("尚未取得目前採用的報價，請於服務更新後重新整理。")}
                  />
                )}
              </div>
            ))}
        </>
      )}
    </Card>
  );
}
