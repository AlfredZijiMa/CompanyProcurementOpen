import type { Dict } from "./domain";
import type { QuotationPacket } from "./InquiryQuotations";

export function referenceFactoryPrice(quote: Dict, choice?: Dict, pricing?: QuotationPacket["pricing"]) {
  if (quote.supplier_private || !quote.price || !quote.currency || !quote.unit) return;
  const price = String(quote.price);
  const precision = Number(
    pricing?.precisions?.[String(quote.currency)] ??
      (quote.currency === (choice?.calculated_factory_currency ?? choice?.factory_currency)
        ? choice?.currency_precision
        : undefined) ??
      pricing?.precision ??
      2,
  );
  if (!/^\d+(\.\d+)?$/.test(price) || !Number.isInteger(precision) || precision < 0 || precision > 10)
    return;
  // Scale both decimals to integers so half-way values round like the server's ROUND_HALF_UP.
  const [whole, fraction = ""] = price.split(".");
  // Dividing by 0.85 is multiplying by 100/85.
  const numerator = BigInt(whole + fraction) * 100n * 10n ** BigInt(precision);
  const denominator = 85n * 10n ** BigInt(fraction.length);
  const digits = ((2n * numerator + denominator) / (2n * denominator))
    .toString()
    .padStart(precision + 1, "0");
  return precision ? digits.slice(0, -precision) + "." + digits.slice(-precision) : digits;
}
