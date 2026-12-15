import type { InquiryOrder } from "./Inquiry";
import type { Dict } from "./domain";
import { label } from "./domain";
import { internalStatusLabel, internalPendingLabels } from "./InternalSourcing";

export interface NodeEntry {
  id: string;
  name: string;
  detail: string;
  action?: string;
  payload?: Dict;
  releaseRoom?: string;
}
export function workflowNodeDetails(order: InquiryOrder): NodeEntry[][] {
  const s = order.inquiry,
    nodes = s.workflow_progress?.nodes || [],
    result: NodeEntry[][] = nodes.map(() => []);
  const closed =
    order.status.startsWith("CLOSED") ||
    ["DRAFT", "WITHDRAWN", "REVISION_DRAFT", "DELETED"].includes(order.status);
  const add = (titles: string[], entry: NodeEntry) => {
    const index = nodes.findIndex((n) => titles.includes(n));
    if (index >= 0) result[index].push(closed ? { ...entry, action: undefined } : entry);
  };
  for (const title of [
    "儲存工單",
    "正式提交",
    "配石確認",
    "缺口處理",
    "非外購結案",
    "外購申請派發",
    "發起人提交外購",
    "確認外購並派買手",
    "發起人核對／打印送審",
  ])
    add([title], { id: title, name: s.creator, detail: "" });
  for (const p of s.progress) {
    const claim = s.claims?.[p.room];
    const names = s.completed_rooms.includes(p.room)
      ? [
          ...new Set(
            s.replies
              .filter((r) => r.data.room === p.room)
              .map((r) => order.people?.[String(r.actor_id)])
              .filter(Boolean),
          ),
        ]
      : claim?.locked
        ? [claim.handler]
        : p.members || [];
    add(["石房查詢", "石房核查", "石房具名核查"], {
      id: p.room,
      name: names.join("、") || label(p.room),
      detail: label(p.room) + " · " + p.status,
      action: p.can_remind ? "remind" : undefined,
      payload: { room: p.room },
      releaseRoom: claim?.can_admin_release ? p.room : undefined,
    });
  }
  for (const c of s.internal?.cases || [])
    add(["具名核查／內調交收", "配石／內調交收", "石房具名核查"], {
      id: c.id,
      name: c.pending_handlers?.length
        ? [...new Set(c.pending_handlers.map((h) => h.name))].join("、")
        : c.assignee,
      detail:
        internalStatusLabel(c) +
        (c.pending_handlers?.length
          ? " · " +
            [
              ...new Set(c.pending_handlers.map((h) => internalPendingLabels[h.action] || h.action)),
            ].join("、")
          : ""),
      action: c.can_remind ? "internal-remind" : undefined,
      payload: { case_id: c.id },
    });
  for (const room of new Set(s.external?.signatures.map((r) => String(r.data.room)) || [])) {
    const rows = s.external!.signatures.filter((r) => r.data.room === room),
      pending = rows.filter((r) => r.status === "PENDING");
    add(["必要石房簽回"], {
      id: room,
      name:
        [...new Set(rows.flatMap((r) => (r.signer ? [r.signer] : r.handlers || [])))].join("、") ||
        label(room),
      detail: label(room) + " · " + (pending.length ? "等待处理" : "已完成"),
      action: pending.length && s.external?.can_remind ? "external-remind" : undefined,
      payload: { room },
    });
  }
  for (const p of s.quotation?.packets || [])
    add(["銷售賣價確認／詢價比較", "詢價／指定採購", "待詢價"], {
      id: p.id,
      name: p.assignee,
      detail: p.status === "PRICED" ? "已回交" : "等待处理",
      action: p.can_remind ? "quotation-remind" : undefined,
      payload: { packet_id: p.id },
    });
  for (const p of s.quotation?.packets || [])
    add(["經辦回交價格"], {
      id: p.id,
      name: p.assignee,
      detail: p.status === "PRICED" ? "已回交" : "尚未进行",
    });
  for (const p of s.quotation?.packets || [])
    add(["待詢價"], { id: p.id + ":assigned", name: p.assignee, detail: "" });
  for (const p of s.approval?.packets || [])
    for (const d of p.documents.filter((d) => d.is_current))
      add(
        [
          String(
            d.data.stage_label ||
              p.stage_labels?.[String(d.data.stage)] ||
              (d.data.stage === "A" ? "審批主管審批" : "老闆最終確認"),
          ),
          d.data.stage === "A" ? "首級審批" : "第二級審批",
          "同版工單兩級批准",
        ],
        {
          id: d.id,
          name: String(d.data.approver_name || "尚未指派"),
          detail:
            String(d.data.stage) +
            " · " +
            (d.status === "APPROVED" ? "已完成" : d.status === "PENDING" ? "等待处理" : d.status),
          action: d.can_remind ? "approval-remind" : undefined,
          payload: { packet_id: p.id, stage: d.data.stage },
        },
      );
  const fulfil: Record<string, string[]> = {
    purchase: ["正式購買／送貨"],
    dispatch: ["正式購買／送貨"],
    receive: ["石房驗收／上石"],
    identify: ["石房驗收／上石"],
    warehouse: ["收發入倉"],
    select: ["選石／同批退貨"],
    return: ["選石／同批退貨"],
    "return-confirm": ["選石／同批退貨"],
    settle: ["核對留用量／待開票"],
    reconcile: ["核對留用量／待開票"],
    "no-return": ["核對留用量／待開票"],
  };
  const billing: Record<string, string[]> = {
    notify: ["通知開票", "發票結算"],
    receive: ["收票员收票／核票员帶廠", "發票結算"],
    transfer: ["收票员收票／核票员帶廠", "發票結算"],
    register: ["發票登記／工廠核對", "發票結算"],
    verify: ["發票登記／工廠核對", "發票結算"],
    "hk-review": ["香港現場核對"],
    "correct-hk": ["香港現場核對"],
    close: ["最終確認／歸檔", "發起人驗收結單"],
  };
  Object.assign(billing, {
    "request-invoice": ["發起人通知買手開票"],
    "buyer-notify": ["買手通知開票"],
    "submit-invoice": ["收票员 登記發票"],
    "finish-check": ["核票员 核對／自動關單"],
    "auto-close": ["核票员 核對／自動關單"],
  });
  if (s.billing?.workflow === "TWO_PERSON") billing.verify = ["核票员 核對／自動關單"];
  if (s.billing?.workflow === "BUYER_OFFLINE") {
    billing["confirm-papers"] = billing["submit-invoice"] = ["買手核對線下單據及發票"];
    billing["finish-check"] = ["發起人覆核及歸檔"];
  }
  for (const [state, mapping, prefix] of [
    [s.fulfilment, fulfil, "fulfil"],
    [s.billing, billing, "billing"],
  ] as const)
    for (const r of state?.records || []) {
      if (r.action)
        add(mapping[r.action] || [], {
          id: r.id,
          name: r.handlers?.join("、") || String((r.data.claim as Dict | undefined)?.name || "尚未指派"),
          detail: r.label,
          action: r.can_remind ? prefix + "-remind" : undefined,
          payload: { resource_id: r.id },
        });
      for (const [index, h] of ((r.data.history || []) as Dict[]).entries())
        if (mapping[String(h.action)])
          add(mapping[String(h.action)], {
            id: r.id + ":history:" + index,
            name: String(h.name),
            detail: "已完成",
          });
    }
  return result;
}
