export function formatDateTime(value: unknown, timeZone = "Asia/Hong_Kong"): string {
  if (value == null || value === "") return "—";
  const raw = String(value);
  const date = new Date(/Z$|[+-]\d\d:\d\d$/.test(raw) ? raw : raw + "Z");
  if (Number.isNaN(date.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}/${part("month")}/${part("day")} ${part("hour")}:${part("minute")}:${part("second")}`;
}
export function formatDate(value: unknown): string {
  if (value == null || value === "") return "—";
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(text)
    ? text.replaceAll("-", "/")
    : /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text)
      ? formatDateTime(text)
      : text;
}
