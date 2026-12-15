import { formatStoneQuantity } from "./quantity";

/** Consistent, non-interactive emphasis for stone amounts and their units. */
export default function StoneQuantity({ value, unit }: { value: unknown; unit?: unknown }) {
  return (
    <span className="stone-quantity">
      <span className="stone-quantity-value">{formatStoneQuantity(value, unit)}</span>
      {unit != null && String(unit) !== "" && (
        <span className="stone-quantity-unit"> {String(unit)}</span>
      )}
    </span>
  );
}
