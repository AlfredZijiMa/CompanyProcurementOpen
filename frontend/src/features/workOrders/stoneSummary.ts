import { formatStoneQuantity } from "./quantity";

/** Business-entered stone values are preserved verbatim, including their language. */
export function stoneSummary(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const stone = value as Record<string, unknown>;
  const data =
    stone.data && typeof stone.data === "object" ? (stone.data as Record<string, unknown>) : {};
  const quantity = stone.quantity;
  return [
    stone.stone_type,
    stone.shape ?? data.shape,
    stone.size ?? data.size,
    stone.grade ?? data.grade,
    quantity == null || String(quantity).trim() === "" ? "" : formatStoneQuantity(quantity),
    stone.unit,
  ]
    .filter((part) => part != null && String(part).trim() !== "")
    .join(" · ");
}
