import { DetailsSummary } from "../../components/DetailsDisclosure";
import { QuoteFactoryPrice } from "./FactoryPrice";
import type { QuotationPacket } from "./InquiryQuotations";
import { supplierDisplay } from "./supplierDisplay";
import { DeleteOutlined } from "@ant-design/icons";
import { Button } from "../../components/ActionButton";
import { Alert, Tag, InputNumber, Select } from "antd";
import { newKey, type Dict } from "./domain";
import type { ApprovalDocument } from "./InquiryApprovals";
import { useTranslation } from "../../i18n/LocalizedText";
import { stoneSummary } from "./stoneSummary";
import { SupplierNameInput } from "./SimpleQuotation";
import { stoneUnitOptions } from "./quantity";

export type Quote = { id: string; status?: string; data: Dict };
export type ApprovalStone = {
  item: { id: string; stone_type: string; description: string; unit: string; data: Dict };
  quantity: string;
  choice: Dict;
  quotes?: Quote[];
  buyer_recommendation?: Dict;
  review_lead_selection?: Dict;
};
export const approvalStones = (d: ApprovalDocument) =>
  (d.data.snapshot as { lines?: ApprovalStone[] } | undefined)?.lines || [];
export const supplierSelectionRequired = (d: ApprovalDocument) =>
  ["A", "B"].includes(String(d.data.stage)) &&
  d.data.approval_order === "REVIEWER_THEN_BOSS" &&
  (d.data.snapshot as Dict)?.simple_quotation === true;
export function stoneQuotes(line: ApprovalStone): Quote[] {
  return line.quotes
    ? line.quotes.filter((q) => !q.status || q.status === "RECORDED")
    : [line.choice.quote_snapshot as Quote].filter(Boolean);
}
export function comparableQuotes(quotes: Quote[]) {
  return (
    quotes.length > 0 &&
    quotes.every(
      (q) =>
        q.data.currency === quotes[0].data.currency &&
        q.data.unit === quotes[0].data.unit &&
        Number.isFinite(Number(q.data.price)) &&
        Number(q.data.price) > 0,
    )
  );
}
export function sortedQuotes(line: ApprovalStone) {
  return [...stoneQuotes(line)].sort(
    (a, b) =>
      String(a.data.currency).localeCompare(String(b.data.currency)) ||
      String(a.data.unit).localeCompare(String(b.data.unit)) ||
      Number(a.data.price) - Number(b.data.price),
  );
}
export function defaultSupplierSelections(d: ApprovalDocument) {
  return Object.fromEntries(
    approvalStones(d).flatMap((line) =>
      comparableQuotes(stoneQuotes(line)) ? [[line.item.id, sortedQuotes(line)[0].id]] : [],
    ),
  );
}
export function selectionsComplete(d: ApprovalDocument, selections: Record<string, string>) {
  return (
    approvalStones(d).length > 0 &&
    approvalStones(d).every(
      (l) =>
        stoneQuotes(l).some((q) => q.id === selections[l.item.id]) &&
        stoneQuotes(l).every((q) => !q.id?.startsWith("new:") || validNewQuote(q)),
    )
  );
}
const show = (value: unknown) => (value == null || value === "" ? "—" : String(value));
export default function ApprovalSupplierLines({
  document,
  pricing,
  selections,
  onSelect,
  onAdd,
  onRemove,
  supplierNames = [],
  disabled = false,
}: {
  document: ApprovalDocument;
  pricing?: QuotationPacket["pricing"];
  selections?: Record<string, string>;
  onSelect?: (lineId: string, quoteId: string) => void;
  onAdd?: (lineId: string, quote: Quote) => void;
  onRemove?: (lineId: string, quoteId: string) => void;
  supplierNames?: string[];
  disabled?: boolean;
}) {
  const t = useTranslation();

  return (
    <>
      <div className="approval-stone-list">
        {approvalStones(document).map((line, index) => {
          const quotes = [
            ...sortedQuotes(line).filter((q) => !q.id?.startsWith("new:")),
            ...stoneQuotes(line).filter((q) => q.id?.startsWith("new:")),
          ];
          const comparable = comparableQuotes(quotes),
            lowest = comparable ? Math.min(...quotes.map((q) => Number(q.data.price))) : null;
          const recommendation = String(
            line.buyer_recommendation?.quote_id ||
              line.choice.buyer_recommended_quote_id ||
              line.choice.quote_id ||
              "",
          );
          const selected = onSelect ? selections?.[line.item.id] : String(line.choice.quote_id || "");
          const review_lead =
            document.data.stage === "B" ? line.review_lead_selection || line.choice : undefined;
          const review_leadId = review_lead ? String(review_lead.quote_id) : "";
          const different =
            !!selected &&
            (selected !== recommendation || (!!review_leadId && selected !== review_leadId));
          const buyerChoice = line.buyer_recommendation || line.choice;
          const buyerQuote = (buyerChoice.quote_snapshot as Quote | undefined)?.data || {};
          const review_leadQuote = (review_lead?.quote_snapshot as Quote | undefined)?.data || {};
          const sales = (line.choice.sales_snapshot as { data?: Dict } | undefined)?.data || {};
          return (
            <section className="approval-stone-row" key={line.item.id}>
              <details className="approval-stone-details">
                <DetailsSummary>
                  <span className="stone-summary">
                    {index + 1}. {stoneSummary({ ...line.item, quantity: line.quantity })}
                  </span>
                </DetailsSummary>
                <dl className="approval-stone-specs">
                  {[
                    ["石種", line.item.stone_type],
                    ["形狀", line.item.data.shape],
                    ["尺碼", line.item.data.size],
                    ["級別", line.item.data.grade],
                    ["品質說明", line.item.description],
                    ["需求數量", `${line.quantity} ${line.item.unit}`],
                    ["客名", line.item.data.customer],
                    ["款號", line.item.data.style],
                  ].map(([label, value]) => (
                    <div key={String(label)}>
                      <dt>{t(String(label))}</dt>
                      <dd>{show(value)}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              <p>
                {t("銷售價")}：
                <strong>
                  {show(sales.currency)} {show(sales.price)}／{show(sales.unit || line.item.unit)}
                </strong>
              </p>
              <div className="approval-choice-history">
                <p>
                  <strong>{t("買手建議")}</strong> ·{" "}
                  {show(buyerChoice.confirmed_name || buyerQuote.recorded_name)}
                  <br />
                  {show(supplierDisplay(buyerQuote.supplier_name))} · {show(buyerQuote.currency)}{" "}
                  {show(buyerQuote.price)}／{show(buyerQuote.unit)}
                </p>
                {review_lead && (
                  <p>
                    <strong>{t("審批主管選定")}</strong> · {show(review_lead.supplier_selected_name)}
                    <br />
                    {show(supplierDisplay(review_leadQuote.supplier_name))} ·{" "}
                    {show(review_leadQuote.currency)} {show(review_leadQuote.price)}／
                    {show(review_leadQuote.unit)}
                  </p>
                )}
              </div>
              {onSelect && <p>{t("點選一家供應商，隨本次審批確認採購選擇。")}</p>}
              {!comparable && quotes.length > 1 && (
                <Alert
                  type="warning"
                  showIcon
                  message={t("幣種或計價單位不同，不直接比較最低價，請核對後選擇。")}
                />
              )}
              {different && (
                <Alert
                  type="warning"
                  showIcon
                  message={t(
                    review_lead ? "目前選擇與買手建議或審批主管選定不同" : "目前選擇與買手建議不同",
                  )}
                  description={t("批准後將使用本次選定的供應商，買手原建議仍保留供對照。")}
                />
              )}
              <div className="approval-supplier-list">
                {quotes.map((quote) => {
                  const active = quote.id === selected;
                  const recommended = quote.id === recommendation;
                  const content = quote.data.supplier_private ? (
                    <span className="approval-supplier-name">{t("老闆已指定供應商")}</span>
                  ) : (
                    <>
                      <span className="approval-supplier-name">
                        {show(supplierDisplay(quote.data.supplier_name))}
                      </span>
                      <strong className="approval-supplier-price">
                        {show(quote.data.currency)} {show(quote.data.price)}／{show(quote.data.unit)}
                      </strong>
                      <span>
                        {t("厂价")}
                        <QuoteFactoryPrice quote={quote.data} choice={line.choice} pricing={pricing} />
                      </span>
                      <span className="approval-supplier-labels">
                        {!!quote.data.boss_added && <Tag color="gold">{t("老闆新增")}</Tag>}
                        {recommended && <Tag color="blue">{t("買手建議")}</Tag>}
                        {quote.id === review_leadId && <Tag color="purple">{t("審批主管選定")}</Tag>}
                        {lowest !== null && Number(quote.data.price) === lowest && (
                          <Tag color="green">{t("最低價")}</Tag>
                        )}
                        {active && (
                          <Tag color={different ? "orange" : "green"}>
                            {t(onSelect ? "本次選定" : "已選定")}
                          </Tag>
                        )}
                      </span>
                      <span className="approval-supplier-author">
                        {t("報價確認人")}：
                        {show(
                          quote.data.recorded_name ||
                            line.choice.confirmed_name ||
                            document.data.submitted_name,
                        )}
                      </span>
                    </>
                  );
                  const classes = `approval-supplier-row${active ? " is-selected" : ""}${active && different ? " is-different" : ""}`;
                  const row = onSelect ? (
                    <button
                      type="button"
                      key={quote.id}
                      className={classes}
                      aria-pressed={active}
                      disabled={disabled}
                      onClick={() => onSelect(line.item.id, quote.id)}
                    >
                      {content}
                    </button>
                  ) : (
                    <div key={quote.id} className={classes}>
                      {content}
                    </div>
                  );
                  return (
                    <div
                      key={quote.id}
                      className={`approval-supplier-entry${onRemove ? " has-remove" : ""}`}
                    >
                      {row}
                      {onAdd && quote.id?.startsWith("new:") && (
                        <div className="approval-quote-fields">
                          <label>
                            {t("供應商名稱")}
                            <SupplierNameInput
                              names={supplierNames}
                              value={String(quote.data.supplier_name || "")}
                              disabled={disabled}
                              onChange={(value) =>
                                onAdd(line.item.id, {
                                  ...quote,
                                  data: { ...quote.data, supplier_name: value },
                                })
                              }
                            />
                          </label>
                          <label>
                            {t("單價")}
                            <InputNumber
                              aria-label={t("單價")}
                              stringMode
                              min="0.0001"
                              precision={4}
                              value={String(quote.data.price || "")}
                              disabled={disabled}
                              onChange={(v) =>
                                onAdd(line.item.id, {
                                  ...quote,
                                  data: { ...quote.data, price: v || "" },
                                })
                              }
                            />
                          </label>
                          <label>
                            {t("幣種")}
                            <Select
                              aria-label={t("幣種")}
                              value={String(quote.data.currency)}
                              disabled={disabled}
                              options={["USD", "HKD", "CNY", "EUR", "JPY", "GBP"].map((value) => ({
                                value,
                                label: value,
                              }))}
                              onChange={(v) =>
                                onAdd(line.item.id, { ...quote, data: { ...quote.data, currency: v } })
                              }
                            />
                          </label>
                          <label>
                            {t("計價單位")}
                            <Select
                              aria-label={t("計價單位")}
                              value={String(quote.data.unit)}
                              disabled={disabled}
                              options={stoneUnitOptions}
                              onChange={(v) =>
                                onAdd(line.item.id, { ...quote, data: { ...quote.data, unit: v } })
                              }
                            />
                          </label>
                          {!validNewQuote(quote) && (
                            <span className="approval-quote-validation">
                              {t("請填寫供應商名稱及有效單價後再批准。")}
                            </span>
                          )}
                        </div>
                      )}
                      {onRemove && document.data.stage === "B" && (
                        <Button
                          type="text"
                          danger
                          className="approval-remove-supplier"
                          title={t("刪除供應商")}
                          icon={<DeleteOutlined />}
                          disabled={disabled}
                          aria-label={
                            t("刪除供應商") + " " + show(supplierDisplay(quote.data.supplier_name))
                          }
                          onClick={() => onRemove(line.item.id, quote.id)}
                        ></Button>
                      )}
                    </div>
                  );
                })}
              </div>
              {onAdd && document.data.stage === "B" && (
                <>
                  <Button
                    className="section-card"
                    disabled={disabled}
                    onClick={() =>
                      onAdd(line.item.id, {
                        id: "new:" + newKey(),
                        status: "RECORDED",
                        data: {
                          supplier_name: "",
                          price: "",
                          currency: quotes[0]?.data.currency || "USD",
                          unit: quotes[0]?.data.unit || line.item.unit,
                          boss_added: true,
                          recorded_name: t("老闆本次新增"),
                        },
                      })
                    }
                  >
                    {t("＋ 新增供應商報價")}
                  </Button>
                  <p>{t("新增及刪除將隨最終審批保存，買手與審批主管的歷史報價保留。")}</p>
                </>
              )}
              {!!line.choice.supplier_selected_name && (
                <p>
                  {t("供應商選定人")}：{show(line.choice.supplier_selected_name)}
                </p>
              )}
              {!!line.choice.selection_reason && (
                <p className="boss-exception">{show(line.choice.selection_reason)}</p>
              )}
              {!!line.choice.few_quote_reason && (
                <p className="boss-exception">{show(line.choice.few_quote_reason)}</p>
              )}
              {!!line.choice.comparison_basis && <p>{show(line.choice.comparison_basis)}</p>}
            </section>
          );
        })}
      </div>
    </>
  );
}

export function addApprovalQuote(
  document: ApprovalDocument,
  lineId: string,
  quote: Quote,
): ApprovalDocument {
  return {
    ...document,
    data: {
      ...document.data,
      snapshot: {
        ...(document.data.snapshot as Dict),
        lines: approvalStones(document).map((l) =>
          l.item.id === lineId
            ? {
                ...l,
                quotes: l.quotes?.some((q) => q.id === quote.id)
                  ? l.quotes.map((q) => (q.id === quote.id ? quote : q))
                  : [...(l.quotes || stoneQuotes(l)), quote],
              }
            : l,
        ),
      },
    },
  };
}
export function addedSupplierQuotes(document: ApprovalDocument) {
  return approvalStones(document).flatMap((line) =>
    stoneQuotes(line)
      .filter((q) => q.id?.startsWith("new:"))
      .map((q) => ({
        id: q.id,
        line_id: line.item.id,
        supplier_name: q.data.supplier_name,
        price: q.data.price,
        currency: q.data.currency,
        unit: q.data.unit,
      })),
  );
}

function validNewQuote(q: Quote) {
  return (
    !!String(q.data.supplier_name || "").trim() &&
    Number.isFinite(Number(q.data.price)) &&
    Number(q.data.price) > 0 &&
    !!q.data.currency &&
    !!q.data.unit
  );
}
export function removeApprovalQuote(
  document: ApprovalDocument,
  lineId: string,
  quoteId: string,
): ApprovalDocument {
  return {
    ...document,
    data: {
      ...document.data,
      snapshot: {
        ...(document.data.snapshot as Dict),
        lines: approvalStones(document).map((l) =>
          l.item.id === lineId
            ? {
                ...l,
                quotes: (l.quotes || stoneQuotes(l)).flatMap((q) =>
                  q.id !== quoteId
                    ? [q]
                    : q.id?.startsWith("new:")
                      ? []
                      : [{ ...q, status: "BOSS_REMOVED" }],
                ),
              }
            : l,
        ),
      },
    },
  };
}
export function removedSupplierQuotes(document: ApprovalDocument) {
  return approvalStones(document).flatMap((l) =>
    (l.quotes || []).filter((q) => q.status === "BOSS_REMOVED").map((q) => q.id),
  );
}
