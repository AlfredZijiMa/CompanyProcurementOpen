import { label } from "./domain";

export function stoneCategoryLabel(value: string, t: (key: string) => string) {
  if (value === "NATURAL") return t("天然鑽石");
  if (value === "LAB_GROWN") return t("培育鑽石");
  return label(value);
}

export function stoneCategoryOptions(categories: string[], t: (key: string) => string) {
  return categories
    .flatMap((value) => (value === "DIAMOND" ? ["NATURAL", "LAB_GROWN"] : [value]))
    .map((value) => ({ value, label: stoneCategoryLabel(value, t) }));
}
