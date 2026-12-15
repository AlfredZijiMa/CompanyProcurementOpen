import { translateUiText } from "../../i18n/LocalizedText";
import { formatDate } from "../../utils/dateFormat";
import { stages } from "./domain";

export const workQueues = [
  {
    key: "inventory",
    label: "查庫與供料",
    stages: [
      "INVENTORY",
      "SIGNOFF",
      "HANDOFF",
      "INTERNAL_REVIEW",
      "FACTORY_SELECTION",
      "INTERNAL_SETTLEMENT",
      "STOCK_HOLD",
      "SETTLEMENT_HOLD",
    ],
  },
  { key: "quotations", label: "詢價與選商", stages: ["QUOTATION"] },
  {
    key: "approvals",
    label: "文件審批",
    stages: ["BOSS_APPROVAL", "FINAL_DOCUMENT", "HK_APPROVAL", "APPROVAL_BLOCKED"],
  },
  { key: "purchases", label: "安排購買", stages: ["PURCHASE"] },
  { key: "arrivals", label: "收貨與退石", stages: ["ARRIVAL", "RECEIVING", "SELECTION"] },
  { key: "invoices", label: "核銷與發票", stages: ["INVOICE"] },
  { key: "archive", label: "香港確認", stages: ["HK_REVIEW", "ARCHIVE"] },
] as const;

export const blockedStages = new Set([
  "STOCK_HOLD",
  "INTERNAL_SETTLEMENT",
  "SETTLEMENT_HOLD",
  "APPROVAL_BLOCKED",
]);

const guidance: Record<string, { actor: string; next: string }> = {
  INVENTORY: { actor: "獲授權石房", next: "填寫本石房查石結果，保留確認人與時間。" },
  SIGNOFF: { actor: "必要簽回石房", next: "完成本項所需的石房簽回；各石房可並行處理。" },
  HANDOFF: { actor: "採購經辦", next: "核對已簽回的資料後接收申購。" },
  INTERNAL_REVIEW: { actor: "內部調料經辦／寶石廠", next: "登記找料結果與交收證據。" },
  FACTORY_SELECTION: { actor: "石房選石人員", next: "記錄內部到料的品質與實際使用數量。" },
  QUOTATION: { actor: "採購經辦", next: "保存賣價、多家買價與選商依據，準備文件 A。" },
  BOSS_APPROVAL: { actor: "老闆預審人", next: "核對文件 A 及本次資料版本後決定。" },
  FINAL_DOCUMENT: { actor: "採購經辦", next: "A 已批准，提交相同資料版本的文件 B。" },
  HK_APPROVAL: { actor: "審批主管／終審人", next: "核對文件 B；兩級同版批准後才可購買。" },
  PURCHASE: { actor: "採購經辦", next: "依有效審批資料建立正式購買記錄。" },
  ARRIVAL: { actor: "收貨石房", next: "登記實際到廠日期、數量、運送資料及適用的上石號。" },
  RECEIVING: { actor: "收貨／選石人員", next: "逐批記錄到貨、選用和退石，核對留用量。" },
  SELECTION: { actor: "石房選石人員", next: "核對實際選用與需退數量，保存證據。" },
  INVOICE: { actor: "發票上傳／工廠核對人", next: "等待或登記發票，完成留用數量與金額核對。" },
  HK_REVIEW: { actor: "香港現場確認人", next: "完成現場文件核對，再由授權帳號確認關單。" },
  ARCHIVE: { actor: "歷史流程經辦", next: "此項使用舊版歸檔流程，按原記錄處理。" },
  COMPLETED: { actor: "已完成", next: "可查閱單據與處理歷程。" },
  STOCK_HOLD: {
    actor: "需求石房／系統流程待補齊",
    next: "PRD 已定義配石確認結案；目前系統尚未提供此操作，資料維持保留。",
  },
  INTERNAL_SETTLEMENT: {
    actor: "內部調料經辦／系統流程待補齊",
    next: "PRD 已定義內調交收結案；目前系統尚未提供完成操作。",
  },
  SETTLEMENT_HOLD: { actor: "採購經辦", next: "本項零留用；目前系統尚未提供後續結算與關單操作。" },
  APPROVAL_BLOCKED: {
    actor: "採購經辦／系統流程待補齊",
    next: "原審批結果已保留；PRD 要求修訂重送，目前系統尚未提供重送操作。",
  },
};

export function stageContext(stage: string) {
  return {
    label: stages[stage] || stage,
    color: blockedStages.has(stage)
      ? "volcano"
      : stage === "COMPLETED"
        ? "green"
        : ["BOSS_APPROVAL", "HK_APPROVAL", "HK_REVIEW"].includes(stage)
          ? "gold"
          : "cyan",
    blocked: blockedStages.has(stage),
    ...(guidance[stage] || { actor: "對應授權人員", next: "查看工單現有記錄及可用操作。" }),
  };
}

export function taskLink(requestId: number | string, itemId: number) {
  return `/procurement/${requestId}?item=${itemId}`;
}

export function deliveryTiming(
  date: string | undefined,
  status: string,
  today = new Date().toLocaleDateString("sv-SE"),
) {
  if (!date) return { label: "未指定交期", overdue: false };
  const overdue = !["CLOSED", "CANCELLED"].includes(status) && date < today;
  return {
    label: overdue
      ? translateUiText("交期已過 · {value0}", { value0: formatDate(date) })
      : formatDate(date),
    overdue,
  };
}

export function workflowPath(route: string | undefined, stage: string, legacy: boolean) {
  if (route === "STOCK")
    return { current: stage === "COMPLETED" ? 2 : 1, labels: ["查庫確認", "配石交收", "供料完成"] };
  if (route === "FACTORY_CART" && !["SIGNOFF", "HANDOFF"].includes(stage)) {
    return {
      current: stage === "COMPLETED" ? 3 : stage === "INTERNAL_REVIEW" ? 1 : 2,
      labels: ["查庫確認", "內部找料", "選石與交收", "供料完成"],
    };
  }
  const group = workQueues.findIndex((queue) => (queue.stages as readonly string[]).includes(stage));
  return {
    current: stage === "COMPLETED" ? 7 : Math.max(0, group),
    labels: [
      "查庫與簽回",
      "詢價與選商",
      "雙文件審批",
      "正式購買",
      "收貨與退石",
      "核銷與發票",
      legacy ? "歷史歸檔" : "香港確認",
      "完成",
    ],
  };
}
