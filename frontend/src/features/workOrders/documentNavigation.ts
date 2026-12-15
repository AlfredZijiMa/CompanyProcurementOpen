import type { QuotationState } from "./InquiryQuotations";
import type { Line, Task } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import { canHandleApproval } from "./InquiryApprovals";
import { canHandleBilling } from "./InquiryBilling";
import { canHandleFulfilment } from "./InquiryFulfilment";

const titles: Record<string, string> = {
  CRYSTAL: "晶石訂購表",
  DIAMOND: "鑽石訂購表",
  GEMSTONE: "寶石訂購表",
  SEMIPRECIOUS: "半寶石訂購表",
};
export function documentTitle(lines: Pick<Line, "category">[]): string {
  const categories = [...new Set(lines.map((l) => l.category))];
  return categories.length === 1 ? titles[categories[0]] || "石類訂購表" : "石類訂購表";
}
export function taskSection(action: string): string {
  if (action.startsWith("combined_")) return "combined";
  if (action.startsWith("diamond_") || action.startsWith("diamond-")) return "diamond";
  if (action === "inquiry_edit") return "overview";
  if (action === "inquiry_close") return "adoption";
  if (action.startsWith("billing_") || action.startsWith("billing-")) return "billing";
  if (action.startsWith("supplement_")) return "supplement";
  if (action.startsWith("fulfil_") || action.startsWith("fulfil-")) return "fulfilment";
  if (action.startsWith("approval_") || action.startsWith("approval-")) return "approval";
  if (action === "external_quote" || action.startsWith("quotation_") || action.startsWith("quotation-"))
    return "quotation";
  if (action.startsWith("internal_") || action.startsWith("internal-")) return "internal";
  if (action.startsWith("external_") || action.startsWith("external-")) return "external";
  if (action.includes("adopt")) return "adoption";
  if (action.includes("inquiry") || action === "inventory_confirm") return "room";
  return "action";
}
export function documentUrl(id: string, query: Record<string, string | undefined> = {}): string {
  const params = new URLSearchParams(Object.entries(query).filter((p): p is [string, string] => !!p[1]));
  return `/work-orders/${encodeURIComponent(id)}/form${params.size ? "?" + params.toString() : ""}`;
}
export function taskDocumentUrl(task: Pick<Task, "order_id" | "action" | "target_id" | "room">): string {
  return processingUrl(task.order_id, {
    section: taskSection(task.action),
    action: task.action,
    target: task.target_id,
    room: task.room,
  });
}
export function processingUrl(id: string, query: Record<string, string | undefined> = {}): string {
  return documentUrl(id, query).replace("/form", "");
}

/** Includes a buyer's recall even after all editing tasks have completed. */
export function canHandleQuotation(state?: QuotationState): boolean {
  return !!(
    state?.can_confirm ||
    state?.packets.some((p) => p.can_edit_table || p.can_start || p.can_edit || p.can_recall_return)
  );
}

/** Reading a snapshot must never implicitly claim or enable a command. */
export function canProcessInquiry(order: InquiryOrder): boolean {
  const s = order.inquiry;
  if (
    s.diamond_case &&
    (s.diamond_case.can_record_offline ||
      s.diamond_case.can_approve ||
      s.diamond_case.can_proxy ||
      s.diamond_case.can_receive ||
      s.diamond_case.can_request ||
      s.diamond_case.can_print)
  )
    return true;
  return !!(
    (s.is_owner && ["DRAFT", "WITHDRAWN", "REVISION_DRAFT"].includes(order.status)) ||
    s.can_close ||
    s.can_recall ||
    s.reply_rooms.length ||
    s.supplement_rooms.length ||
    s.recall_reply_rooms?.length ||
    canHandleBilling(s.billing) ||
    canHandleFulfilment(s.fulfilment) ||
    canHandleApproval(s.approval) ||
    canHandleQuotation(s.quotation) ||
    (s.is_owner &&
      !!s.offers.length &&
      ["INQUIRY", "INQUIRY_REPLIED", "INQUIRY_TO_PURCHASE", "INQUIRY_READY_TO_CLOSE"].includes(
        order.status,
      ) &&
      !s.internal?.started) ||
    s.internal?.can_start ||
    s.internal?.can_cancel ||
    s.internal?.cases.some(
      (c) =>
        c.can_check ||
        c.can_ship ||
        c.can_receive ||
        c.can_complete ||
        c.can_return_check ||
        c.can_update_tracking ||
        c.can_request_purchase,
    ) ||
    (s.external?.can_amend && s.external.application?.status === "REVISING") ||
    s.external?.can_start ||
    s.external?.can_submit ||
    s.external?.can_revise ||
    s.external?.can_recall_application ||
    s.external?.signatures.some((s) => s.can_sign)
  );
}
