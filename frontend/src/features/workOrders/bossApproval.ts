import { translateUiText } from "../../i18n/LocalizedText";
import type { Metadata } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import type { ApprovalDocument } from "./InquiryApprovals";
import type { SupplementState } from "./SupplierSupplements";
export const isBossApprover = (meta?: Metadata) =>
  !!meta && !meta.is_admin && meta.bindings.some((b) => b.role === "BOSS_APPROVER");
export const isQuickApprover = (meta?: Metadata) =>
  !!meta &&
  !meta.is_admin &&
  meta.bindings.some((b) => ["BOSS_APPROVER", "FINAL_APPROVER"].includes(b.role));
export function approvalDocuments(order: InquiryOrder, stage?: string) {
  const packets = order.inquiry?.approval?.packets || [];
  const standard = packets.flatMap((packet) =>
    packet.documents
      .filter(
        (document) =>
          document.is_current &&
          ["A", "B"].includes(String(document.data.stage)) &&
          (!stage || document.data.stage === stage) &&
          (document.can_start || document.can_decide),
      )
      .map((document) => ({ packet, document })),
  );
  const supplements = (order.inquiry?.fulfilment?.records || []).flatMap((record) => {
    const state = record.data.supplier_supplements as SupplementState | undefined;
    const packet = packets.find((p) => p.id === record.packet_id);
    if (!packet || !state) return [];
    return state.entries.flatMap((entry) => {
      const level = entry.status === "BOSS" ? "B" : "A";
      if (!entry.can_review || !entry.review_snapshot || (stage && level !== stage)) return [];
      const document: ApprovalDocument = {
        id: entry.id,
        status: "PENDING",
        is_current: true,
        can_start: level === "A" && !entry.review_started,
        can_decide: true,
        can_remind: false,
        data: {
          stage: level,
          approval_order: "REVIEWER_THEN_BOSS",
          snapshot: entry.review_snapshot,
          supplement_resource: record.id,
          previous_quote: entry.previous_quote,
          supplier_names: state.supplier_names,
        },
      };
      return [{ packet, document }];
    });
  });
  return [...standard, ...supplements];
}
export const bossDocuments = (order: InquiryOrder) => approvalDocuments(order, "A");
export function approvalOutcome(order: InquiryOrder, stage: string, decision: string): string {
  const legacy = order.inquiry.approval?.packets.some((p) => p.legacy_sequence);
  if (decision === "RETURNED")
    return legacy
      ? "已退回買手修訂，修訂後須重新通過老闆預審，再送審批主管審批。"
      : "已退回買手修訂，修訂後須重新通過審批主管預審，再交由老闆審批確認。";
  if (stage === "A")
    return legacy ? "老闆預審已通過，交回經辦送審批主管審批。" : "審批主管預審已通過，待老闆審批確認。";
  const state = order.inquiry.approval;
  if (state?.purchase_authorized) return "全部訂購子單已通過最終審批，已授權購買並派發發起人購買任務。";
  const remaining = state?.packets.filter((p) => p.status !== "APPROVED").length;
  return translateUiText("本張已通過最終審批，{value0}，整單尚未授權購買。", {
    value0: remaining == null ? "其他子單仍待完成" : `尚有 ${remaining} 張子單未完成兩級審批`,
  });
}
