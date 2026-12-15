import type { Dict } from "./domain";
const meaningful = (row: Dict) =>
  [
    "id",
    "supplier_name",
    "price",
    "contact",
    "reference",
    "remarks",
    "valid_until",
    "delivery_terms",
  ].some((key) => String(row[key] ?? "").trim());
const supplierKey = (row: Dict) =>
  String(row.supplier_name ?? "")
    .trim()
    .toLocaleLowerCase();
/** Same saved ID (or supplier/currency/unit for new rows) updates in place; new suppliers append. */
export function mergeQuotationImports(current: Dict[], incoming: Dict[]): Dict[] {
  const result = current.filter(meaningful).map((row) => ({ ...row }));
  for (const row of incoming.filter(meaningful)) {
    const index = result.findIndex((old) =>
      row.id
        ? old.id === row.id
        : !!supplierKey(row) &&
          supplierKey(old) === supplierKey(row) &&
          old.currency === row.currency &&
          old.unit === row.unit,
    );
    if (index < 0) result.push({ ...row });
    else result[index] = { ...result[index], ...row, id: row.id || result[index].id || "" };
  }
  return result;
}
