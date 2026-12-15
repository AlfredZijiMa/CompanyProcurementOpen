/** Show exact submitted values, including zero, and readable select/evidence labels. */
export function confirmationValue(
  value: unknown,
  options?: { value: string | number; label: string }[],
): string {
  if (value === null || value === undefined || value === "") return "—";
  const label = options?.find((option) => String(option.value) === String(value))?.label;
  if (label) return label;
  if (typeof value === "boolean") return value ? "是" : "否";
  return String(value);
}
