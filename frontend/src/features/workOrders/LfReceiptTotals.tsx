import { translateUiText } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
type Lot = {
  received?: string;
  returned?: string;
  received_pieces?: number | null;
  returned_pieces?: number | null;
  splits?: { weight?: string }[];
};
export default function LfReceiptTotals({ lots }: { lots: Lot[] }) {
  const t = useTranslation();
  const received = lots.reduce((n, l) => n + Number(l.received || 0), 0);
  const returned = lots.reduce((n, l) => n + Number(l.returned || 0), 0);
  const split = lots.reduce(
    (n, l) => n + (l.splits || []).reduce((s, p) => s + Number(p.weight || 0), 0),
    0,
  );
  const hasPieces = lots.some((l) => l.received_pieces != null || l.returned_pieces != null);
  const complete = (key: "received_pieces" | "returned_pieces") => lots.every((l) => l[key] != null);
  const pieces = (key: "received_pieces" | "returned_pieces") =>
    lots.reduce((n, l) => n + Number(l[key] || 0), 0);
  const rows = [
    {
      label: translateUiText("收货合计"),
      weight: received,
      count: complete("received_pieces") ? pieces("received_pieces") : null,
    },
    {
      label: translateUiText("退货合计"),
      weight: returned,
      count: complete("returned_pieces") ? pieces("returned_pieces") : null,
    },
    {
      label: translateUiText("最终留用"),
      weight: received - returned,
      count:
        complete("received_pieces") && complete("returned_pieces")
          ? pieces("received_pieces") - pieces("returned_pieces")
          : null,
    },
    { label: translateUiText("分石合计"), weight: split, count: undefined },
  ];
  return (
    <section className="lf-receipt-totals" aria-label={t("本张收退货汇总")} aria-live="polite">
      <h4>{t("本张收退货汇总")}</h4>
      <table>
        <thead>
          <tr>
            <th scope="col">{t("统计项目")}</th>
            <th scope="col">{t("重量（CT）")}</th>
            {hasPieces && <th scope="col">{t("粒数")}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.label} className={i === 2 ? "lf-receipt-retained" : undefined}>
              <th scope="row">{t(r.label)}</th>
              <td>{r.weight.toFixed(2)}</td>
              {hasPieces && (
                <td>{r.count === undefined ? "—" : r.count === null ? t("未填齐") : r.count}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {hasPieces && (!complete("received_pieces") || !complete("returned_pieces")) && (
        <p>{t("粒数未填齐时不显示总数，避免将未填值计为零。")}</p>
      )}
    </section>
  );
}
