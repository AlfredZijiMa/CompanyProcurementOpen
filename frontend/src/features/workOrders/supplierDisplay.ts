import { translateUiText } from "../../i18n/LocalizedText";

// This is a system placeholder, not a supplier's business name. Keep API/filter
// values intact and translate only at the point of display.
export function supplierDisplay(value: unknown): string {
  const name = String(value ?? "");
  return ["老闆已指定供應商", "老板已指定供应商", "Supplier designated by the boss"].includes(name)
    ? translateUiText("老闆已指定供應商")
    : name;
}
