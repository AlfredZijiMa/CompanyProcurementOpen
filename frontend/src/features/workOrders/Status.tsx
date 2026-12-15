import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { label } from "./domain";
import { useTranslation } from "../../i18n/LocalizedText";
import {
  EditOutlined,
  StopOutlined,
  ClockCircleOutlined,
  AuditOutlined,
  FlagOutlined,
  ShoppingCartOutlined,
  CheckCircleFilled,
  ExclamationCircleFilled,
} from "@ant-design/icons";

export type StatusTone =
  "draft" | "withdrawn" | "active" | "review" | "ready" | "purchase" | "complete" | "exception";

export function statusTone(value: string): StatusTone {
  if (value === "COMPLETED") return "complete";
  if (["PRE_APPROVAL_PENDING", "FINAL_APPROVAL_PENDING", "INVOICE_REVIEW"].includes(value))
    return "review";
  if (["FINAL_DOCUMENT", "INVOICE_WAITING"].includes(value)) return "ready";
  if (["QUOTATION", "RECEIVING"].includes(value)) return "purchase";
  if (value === "INVOICE_HK_REWORK") return "exception";
  if (["INVOICE_PROCESSING", "INVOICE_HK_REVIEW"].includes(value)) return "review";
  if (value === "STEP6_COMPLETE") return "ready";
  if (["PURCHASING", "GOODS_PROCESSING"].includes(value)) return "purchase";
  if (value === "APPROVAL_IN_PROGRESS") return "review";
  if (value === "PURCHASE_AUTHORIZED") return "ready";
  if (value.startsWith("CLOSED") || ["VERIFIED", "READY"].includes(value)) return "complete";
  if (["WITHDRAWN", "CANCELLED"].includes(value)) return "withdrawn";
  if (["HK_REWORK", "EXCEPTION"].includes(value) || value.includes("RETURNED")) return "exception";
  if (value === "INQUIRY_READY_TO_CLOSE") return "ready";
  if (value === "EXTERNAL_READY") return "ready";
  if (value === "EXTERNAL_SIGNING") return "review";
  if (["QUOTATION_READY", "QUOTING"].includes(value)) return "purchase";
  if (value === "QUOTATION_REVIEW") return "review";
  if (value === "PRE_APPROVAL_READY") return "ready";
  if (["INQUIRY_TO_PURCHASE", "PROCUREMENT"].includes(value)) return "purchase";
  if (["INQUIRY_REPLIED", "SUPPLY_REVIEW", "HK_REVIEW", "INTERNAL_REVIEW"].includes(value))
    return "review";
  if (["ACTIVE", "INQUIRY", "INVENTORY"].includes(value)) return "active";
  return "draft";
}

export default function Status({ value, text }: { value: string; text?: string }) {
  const translate = useTranslation();
  const tone = statusTone(value);
  const icons = {
    draft: <EditOutlined />,
    withdrawn: <StopOutlined />,
    active: <ClockCircleOutlined />,
    review: <AuditOutlined />,
    ready: <FlagOutlined />,
    purchase: <ShoppingCartOutlined />,
    complete: <CheckCircleFilled />,
    exception: <ExclamationCircleFilled />,
  };
  return (
    <Tag icon={icons[tone]} className={`work-stage-tag work-stage-${tone}`}>
      {translate(text || label(value))}
    </Tag>
  );
}
