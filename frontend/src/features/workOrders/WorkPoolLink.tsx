import { ArrowLeftOutlined, ArrowRightOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { useTranslation } from "../../i18n/LocalizedText";

/** A navigation link with a consistent, visible secondary-button affordance. */
export default function WorkPoolLink({ back = false }: { back?: boolean }) {
  const t = useTranslation();
  return (
    <Link to="/work-orders" className="work-action-link work-pool-link">
      {back ? <ArrowLeftOutlined aria-hidden /> : <ArrowRightOutlined aria-hidden />}
      {t(back ? "返回我的工單" : "前往我的工單")}
    </Link>
  );
}
