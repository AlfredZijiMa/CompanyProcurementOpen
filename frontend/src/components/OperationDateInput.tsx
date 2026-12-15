import { forwardRef } from "react";
import { Tag, type InputProps, type InputRef } from "antd";
import Input from "./DateInput";
import { useTranslation } from "../i18n/LocalizedText";

type Reference = { label: string; date: unknown };
type Props = { label?: string; value?: unknown; references?: Reference[] };
const hkDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Hong_Kong",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function OperationDateHint({ value, label, references = [] }: Props) {
  const t = useTranslation();
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const messages: string[] = [];
  if (value > hkDay.format(new Date())) messages.push(t("日期晚於今天"));
  for (const { label, date } of references) {
    if (typeof date === "string" && value < date.slice(0, 10))
      messages.push(t("早於{label}（{date}）", { label: t(label), date: date.slice(0, 10) }));
  }
  return messages.length ? (
    <small role="status" style={{ display: "block", marginTop: 4 }}>
      <Tag color="orange" style={{ whiteSpace: "normal" }}>
        {label && t(label) + " " + value + " · "}
        {messages.join(" · ")}
        {!label && " · " + t("可繼續提交")}
      </Tag>
    </small>
  ) : null;
}

export default forwardRef<InputRef, InputProps & Pick<Props, "references">>(function OperationDateInput(
  { references, ...props },
  ref,
) {
  return (
    <>
      <Input {...props} type="date" ref={ref} />
      <OperationDateHint value={props.value} references={references} />
    </>
  );
});
