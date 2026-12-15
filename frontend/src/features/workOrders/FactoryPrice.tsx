import { Form } from "antd";
import { useTranslation } from "../../i18n/LocalizedText";
import type { Dict, Row } from "./domain";
import type { QuotationPacket } from "./InquiryQuotations";
import { referenceFactoryPrice } from "./referenceFactoryPrice";

export interface FactoryCalculation {
  price: string;
  coefficient: string;
  coefficient_version: number;
  precision: number;
}
export function QuoteFactoryPrice({
  quote,
  choice,
  pricing,
}: {
  quote?: Dict;
  choice?: Dict;
  pricing?: QuotationPacket["pricing"];
}) {
  const t = useTranslation();
  if (!quote || quote.supplier_private || choice?.supplier_private) return null;
  const price = referenceFactoryPrice(quote, choice, pricing);
  if (!price) return <>—</>;
  return (
    <span>
      <strong>
        {price} {String(quote.currency)}／{String(quote.unit)}
      </strong>
      <br />
      <small>
        {t("买价")} {String(quote.price)} ÷ 0.85
      </small>
    </span>
  );
}
export function FactoryPriceFields({
  quotes,
  unit,
  calculations,
}: {
  calculations: Record<string, FactoryCalculation>;
  quotes: Row[];
  unit: string;
}) {
  const t = useTranslation(),
    form = Form.useFormInstance();
  const id = Form.useWatch("quote_id", form) ?? form.getFieldValue("quote_id");
  const quote = quotes.find((q) => q.id === id);
  return quote ? (
    <div>
      <strong>{t("厂价")}</strong>
      <QuoteFactoryPrice
        quote={{ ...quote.data, unit: quote.data.unit || unit }}
        choice={{
          calculated_factory_currency: quote.data.currency,
          currency_precision: calculations[id]?.precision,
        }}
      />
    </div>
  ) : null;
}
export function FactoryPriceSummary({ choice }: { choice: Dict }) {
  const quote = (choice.quote_snapshot as Row | undefined)?.data;
  if (choice.supplier_private || quote?.supplier_private) return null;
  // Earlier submissions may only contain the approved amount and its own unit.
  if (!quote && choice.factory_price != null && choice.factory_currency && choice.factory_unit) {
    return (
      <strong>
        {String(choice.factory_price)} {String(choice.factory_currency)}／{String(choice.factory_unit)}
      </strong>
    );
  }
  return (
    <QuoteFactoryPrice
      choice={choice}
      quote={quote && { ...quote, unit: quote.unit || choice.factory_unit }}
    />
  );
}
