import type { InquiryOrder } from "./Inquiry";
import { hasSupplementDraft, type SupplementState } from "./SupplierSupplements";

import { workflowPhaseGroups } from "./workflowPhaseGroups";

// Use the positions in this order's actual flow, not a second tab-order counter.
const nodeAreas: Record<string, string[]> = {
  石房查詢: ["room"],
  石房核查: ["room"],
  石房具名核查: ["room", "internal"],
  配石確認: ["adoption"],
  "具名核查／內調交收": ["internal"],
  缺口處理: ["internal", "external"],
  "配石／內調交收": ["adoption", "internal"],
  非外購結案: ["adoption"],
  外購申請派發: ["external"],
  必要石房簽回: ["external"],
  發起人提交外購: ["external"],
  確認外購並派買手: ["external"],
  待詢價: ["quotation"],
  "銷售賣價確認／詢價比較": ["quotation"],
  經辦回交價格: ["quotation"],
  "發起人核對／打印送審": ["approval"],
  審批主管預審: ["approval"],
  老闆審批確認: ["approval"],
  老闆最終確認: ["approval"],
  首級審批: ["approval"],
  第二級審批: ["approval"],
  老闆預審: ["approval"],
  審批主管審批: ["approval"],
  同版工單兩級批准: ["approval"],
  "詢價／指定採購": ["quotation", "diamond"],
  老闆指定批准: ["diamond"],
  "發起人代錄線下指定（跳過線上審批）": ["diamond"],
  "LF 收退貨及分石": ["diamond"],
  "正式購買／送貨": ["fulfilment", "diamond"],
  "石房驗收／上石": ["fulfilment", "diamond"],
  收發入倉: ["fulfilment", "diamond"],
  "選石／同批退貨": ["fulfilment", "diamond"],
  "核對留用量／待開票": ["fulfilment", "diamond"],
  發起人通知買手開票: ["billing"],
  買手通知開票: ["billing"],
  "收票员 登記發票": ["billing"],
  "核票员 核對／自動關單": ["billing"],
  買手核對線下單據及發票: ["billing"],
  發起人覆核及歸檔: ["billing"],
  正常询价及批准: ["quotation", "approval"],
  实际收货人验收: ["fulfilment"],
  各PO确认合并: ["billing"],
  填写原票资料: ["billing"],
  差异核对: ["billing"],
  验收结单: ["billing"],
  通知開票: ["billing"],
  "收票员收票／核票员帶廠": ["billing"],
  "發票登記／工廠核對": ["billing"],
  香港現場核對: ["billing"],
  "最終確認／歸檔": ["billing"],
  發票結算: ["billing"],
  發起人驗收結單: ["billing"],
};
function areaSteps(order: InquiryOrder, key: string): number[] {
  const nodes = order.inquiry.workflow_progress?.nodes || [];
  return nodes.flatMap((node, index) => ((nodeAreas[node] || []).includes(key) ? [index + 1] : []));
}
export function stepReference(steps: number[]): string {
  if (!steps.length) return "";
  return steps.length > 1 && steps.every((n, i) => !i || n === steps[i - 1] + 1)
    ? `${steps[0]}–${steps.at(-1)}`
    : steps.join("、");
}
export function areaCanAct(order: InquiryOrder, key: string): boolean {
  const s = order.inquiry;
  if (
    order.status.startsWith("CLOSED") ||
    ["DRAFT", "WITHDRAWN", "REVISION_DRAFT"].includes(order.status)
  )
    return false;
  switch (key) {
    case "room":
      return [...s.reply_rooms, ...s.supplement_rooms].some(
        (room) => !s.claims?.[room]?.locked || s.claims[room].is_mine,
      );
    case "adoption":
      return !!(
        s.is_owner &&
        (s.can_close ||
          (s.offers.length &&
            ["INQUIRY", "INQUIRY_REPLIED", "INQUIRY_TO_PURCHASE", "INQUIRY_READY_TO_CLOSE"].includes(
              order.status,
            ) &&
            !s.internal?.started))
      );
    case "internal":
      return !!(
        s.internal?.can_start ||
        s.internal?.cases.some(
          (c) =>
            c.can_check ||
            c.can_ship ||
            c.can_receive ||
            c.can_complete ||
            c.can_request_purchase ||
            c.can_update_tracking,
        )
      );
    case "external":
      return !!(
        s.external?.can_start ||
        s.external?.can_submit ||
        (s.external?.can_amend && s.external.application?.status === "REVISING") ||
        s.external?.signatures.some((r) => r.can_sign)
      );
    case "supplement":
      return !!s.fulfilment?.records.some(
        (r) =>
          hasSupplementDraft(r) ||
          (r.data.supplier_supplements as SupplementState | undefined)?.entries?.some(
            (e) => e.can_review,
          ),
      );
    case "quotation":
      return !!(
        s.quotation?.can_confirm ||
        s.quotation?.packets.some((p) => p.can_edit_table || p.can_start || p.can_edit)
      );
    case "approval":
      return !!s.approval?.packets.some(
        (p) =>
          p.can_submit_a ||
          p.can_submit_b ||
          p.can_revise ||
          p.documents.some((d) => d.can_start || d.can_decide),
      );
    case "fulfilment":
      return !!(
        s.fulfilment?.can_initialize || s.fulfilment?.records.some((r) => r.can_start || r.can_edit)
      );
    case "billing":
      return !!(s.billing?.can_initialize || s.billing?.records.some((r) => r.can_start || r.can_edit));
    case "diamond":
      return !!(
        s.diamond_case?.can_proxy ||
        s.diamond_case?.can_request ||
        s.diamond_case?.can_record_offline ||
        s.diamond_case?.can_approve ||
        s.diamond_case?.can_receive ||
        s.diamond_case?.can_finish
      );
    default:
      return false;
  }
}
export function workAreaProgress(order: InquiryOrder, key: string) {
  const steps = areaSteps(order, key),
    canAct = areaCanAct(order, key);
  const current = (order.inquiry.workflow_progress?.current ?? -1) + 1;
  let state: "action" | "complete" | "waiting" | "view" = "view";
  if (canAct) state = "action";
  else if (order.status.startsWith("CLOSED")) state = "complete";
  else if (key === "supplement")
    state = order.inquiry.fulfilment?.records.some((r) =>
      (r.data.supplier_supplements as SupplementState | undefined)?.entries?.some((e) =>
        ["REVIEW", "BOSS"].includes(e.status),
      ),
    )
      ? "waiting"
      : "complete";
  else if (
    key === "quotation" &&
    order.inquiry.fulfilment?.records.some((r) => r.kind === "INQUIRY_PURCHASE")
  )
    state = "complete";
  else if (key === "room" && (order.inquiry.reply_rooms.length || order.inquiry.supplement_rooms.length))
    state = "waiting";
  else if (key === "quotation" && order.inquiry.quotation?.packets.length)
    state = order.inquiry.quotation.packets.every((p) => p.status === "PRICED") ? "complete" : "waiting";
  else if (key === "external" && order.inquiry.external?.application?.status === "SUBMITTED")
    state = "complete";
  else if (key === "internal" && order.inquiry.internal?.cases.length) {
    state = order.inquiry.internal.cases.every((c) => c.handoff_complete || c.status === "RECEIVED")
      ? "complete"
      : "waiting";
  } else if (steps.length) state = current > Math.max(...steps) ? "complete" : "waiting";
  const groups = workflowPhaseGroups(order.inquiry.workflow_progress?.nodes || []);
  const phases = groups.flatMap((group, index) =>
    group.indices.some((i) => steps.includes(i + 1)) ? [index + 1] : [],
  );
  const currentPhase = groups.findIndex((group) => group.indices.includes(current - 1)) + 1;
  return {
    reference: stepReference(phases),
    state,
    current: steps.includes(current) ? currentPhase : undefined,
    lastNode: steps.at(-1) ?? 0,
  };
}
