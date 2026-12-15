export const stoneUnits = ["粒", "CT", "PCS", "KG", "G"] as const;
export const stoneUnitOptions = stoneUnits.map((value) => ({ value, label: value }));

export function stoneQuantityPrecision(_unit?: unknown): number {
  return 2;
}

/** Display-only rounding; never use this value in calculations or save payloads. */
export function formatStoneQuantity(value: unknown, _unit?: unknown): string {
  if (value == null || String(value).trim() === "") return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  return new Intl.NumberFormat("en-US", {
    useGrouping: false,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
    .format(number === 0 ? 0 : number)
    .replace(/^-0\.00$/, "0.00");
}
