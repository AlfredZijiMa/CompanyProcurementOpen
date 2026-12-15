import { Table } from "antd";
import { useTranslation } from "../../i18n/LocalizedText";
import type { Dict } from "./domain";

export function sumSheetQuantity(values: unknown[]): string {
  const text = values.map((v) => String(v ?? ""));
  if (text.some((v) => !/^\d+(?:\.\d+)?$/.test(v))) return "—";
  const scale = Math.max(2, ...text.map((v) => (v.split(".")[1] || "").length));
  const total = text.reduce((sum, v) => {
    const [whole, fraction = ""] = v.split(".");
    return sum + BigInt(whole + fraction.padEnd(scale, "0"));
  }, 0n);
  const digits = total.toString().padStart(scale + 1, "0");
  const fraction = digits.slice(-scale).replace(/0+$/, "").padEnd(2, "0");
  return digits.slice(0, -scale) + "." + fraction;
}

export default function LfSheetTotals({ sheets }: { sheets: readonly { data: Dict }[] }) {
  const t = useTranslation();
  return (
    <Table.Summary>
      <Table.Summary.Row className="lf-sheet-totals">
        <Table.Summary.Cell index={0} colSpan={2}>
          <strong>{t("合计")}</strong>
        </Table.Summary.Cell>
        {(["received", "returned", "retained"] as const).map((field, index) => (
          <Table.Summary.Cell key={field} index={index + 2} align="right">
            <strong>{sumSheetQuantity(sheets.map((sheet) => sheet.data[field]))}</strong>
          </Table.Summary.Cell>
        ))}
      </Table.Summary.Row>
    </Table.Summary>
  );
}
