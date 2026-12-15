import { useLanguage } from "../../i18n/LanguageProvider";
import { useTranslation } from "../../i18n/LocalizedText";
import { documentTitle } from "./documentNavigation";
import type { Order } from "./domain";

type OrderInfo = Pick<Order, "number" | "version" | "lines">;

/** Preserve the traditional form name on Chinese stationery. */
export default function PaperLetterhead({ order }: { order: OrderInfo }) {
  const { t } = useLanguage();
  const translate = useTranslation();
  const title = documentTitle(order.lines);
  return (
    <div className="paper-letterhead">
      <span>{translate("FACET · 棱光珠宝")}</span>
      <h2>{t(title, translate(title))}</h2>
      <span>
        {t("单号", "Order")} {order.number} · {t("第", "Version")} {order.version}
        {t(" 版", "")}
      </span>
    </div>
  );
}
