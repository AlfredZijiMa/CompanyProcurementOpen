import { supplierDisplay } from "./supplierDisplay";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatDate } from "../../utils/dateFormat";
import { localizeText } from "../../i18n/LocalizedText";
import { readLanguage } from "../../i18n/LanguageProvider";
import { api } from "../../api/client";
import type { Envelope } from "../../types";
export type Dict = Record<string, unknown>;
export interface Row {
  id: string;
  created_at?: string;
  actor_id?: number;
  kind?: string;
  status: string;
  quantity?: string;
  unit?: string;
  line_id?: string;
  packet_id?: string;
  data: Dict;
}
export interface Line extends Row {
  category: string;
  stone_type: string;
  description: string;
  gap: string;
  supplied: string;
  buyer_id: number | null;
  revision: number;
}
export interface Packet extends Row {
  buyer_id: number;
  revision: number;
  snapshot: Dict | null;
  snapshot_hash: string | null;
}
export interface WorkFile {
  id: string;
  purpose: string;
  original_name: string;
  status: string;
  sha256: string;
  size: number;
  order_id?: string;
}
export interface Task {
  id: number;
  order_id: string;
  action: string;
  target_id: string;
  label: string;
  room: string;
  waiting_days?: number;
  overdue?: boolean;
  status: string;
  title?: string;
  number?: string;
  assignee?: string;
  task_items?: import("./TaskOperation").TaskItem[];
}
export interface Order {
  can_unarchive?: boolean;
  archived?: boolean;
  can_archive?: boolean;
  archive?: { by: number; name: string; at: string; status: string } | null;
  id: string;
  number: string;
  title: string;
  source_reference: string;
  status: string;
  version: number;
  policy: Dict;
  data: Dict;
  people: Record<string, string>;
  lines: Line[];
  packets: Packet[];
  resources: Row[];
  files: WorkFile[];
  tasks: Task[];
  actions: string[];
  room_scopes?: string[];
  approval_stages?: string[];
  events: {
    id: number;
    action: string;
    actor_id: number;
    at: string;
    version: number;
    data: Dict;
  }[];
  allocations: Dict[];
  invoice_lines?: Dict[];
}
export interface Field {
  name: string;
  label: string;
  type: string;
  required: boolean;
  resource?: string;
  options?: {
    value: string;
    label: string;
  }[];
  children?: Field[];
}
export interface Schema {
  label: string;
  fields: Field[];
}
export interface Binding {
  user_id: number;
  role: string;
  room: string;
  active: boolean;
  expires_at?: string | null;
}
export interface Metadata {
  step1_inquiry_version?: string;
  prd_version: string;
  legacy_read_only: boolean;
  rooms: string[];
  categories: string[];
  roles: string[];
  bindings: Binding[];
  forms: Record<string, Schema>;
  policy: Dict;
  is_admin: boolean;
  workspaces: Workspace[];
  can_create: boolean;
  account_set: "UAT" | "PRODUCTION";
}
export interface Workspace {
  id: string;
  group: string;
  label: string;
  description: string;
  commands: string[];
  read_only: boolean;
}
export const labels: Record<string, string> = {
  PURCHASING: "正式購買／待送貨",
  GOODS_PROCESSING: "收貨／選石／退貨處理中",
  STEP6_COMPLETE: "交收已核對，待開票",
  INVOICE_PROCESSING: "發票收件／核對中",
  INVOICE_HK_REVIEW: "待香港現場核對／確認",
  INVOICE_HK_REWORK: "香港退回修正",
  CLOSED_PURCHASE: "外購工單已關閉",
  billing_request_invoice: "通知買手開票",
  billing_buyer_notify: "買手確認開票通知",
  fulfil_confirm_batch: "核對石房收貨回執",
  fulfil_confirm_transport: "確認發往石房",
  billing_confirm_papers: "確認上石號",
  billing_submit_invoice: "核對發票",
  billing_finish_check: "覆核及辦結",
  billing_notify: "通知供應商開票",
  billing_receive: "發票收件",
  billing_transfer: "發票帶廠交接",
  billing_register: "登記發票明細",
  billing_verify: "發票核對",
  billing_hk_review: "香港現場核對",
  billing_correct_hk: "修正香港核對問題",
  billing_close: "香港確認關單",
  fulfil_purchase: "正式購買",
  fulfil_dispatch: "登記送貨通知",
  fulfil_receive: "石房驗收",
  fulfil_identify: "登記上石號",
  fulfil_warehouse: "開立入倉單",
  fulfil_select: "本批選石",
  fulfil_return: "安排同批退石",
  fulfil_return_confirm: "確認供應商收退",
  fulfil_no_return: "通知全數留用",
  fulfil_reconcile: "確認收貨差異",
  fulfil_settle: "核對本批留用量",
  APPROVAL_IN_PROGRESS: "審批主管審批／老闆最終確認中",
  APPROVAL_RETURNED: "審批退回待修訂",
  approval_submit_a: "提交審批主管審批",
  approval_submit_b: "提交老闆最終確認",
  approval_a: "審批主管審批",
  approval_b: "老闆最終確認",
  approval_revise: "審批退回修訂",
  EXTERNAL_SIGNING: "外購申請待簽回",
  EXTERNAL_RETURNED: "外購簽回退回",
  EXTERNAL_READY: "簽回完成，待提交",
  QUOTATION_READY: "申購已提交，待詢價",
  QUOTING: "銷售定價／詢價比較中",
  QUOTATION_REVIEW: "詢價已回交，待發起人核對",
  PRE_APPROVAL_READY: "價格已核對，待打印送審",
  REVISION_DRAFT: "需求修訂草稿",
  external_signoff: "外購申請逐項簽回",
  external_quote: "確認銷售賣價及詢價選商",
  quotation_review: "核對詢價資料並打印送審",
  external_review: "外購簽回退回待修訂",
  external_submit: "簽回已齊備，提交外購申請",
  INTERNAL_REVIEW: "具名找料／內調核對中",
  internal_check: "具名找料與內調",
  internal_receive: "內調實收核對",
  internal_complete: "發料人確認驗收並辦結交收",
  DRAFT: "草稿",
  INQUIRY: "石房查詢中",
  INQUIRY_REPLIED: "待確認可用／改造配石",
  INQUIRY_READY_TO_CLOSE: "需求已覆蓋，待結案",
  INQUIRY_TO_PURCHASE: "仍有缺口，待採購",
  WITHDRAWN: "已撤回",
  inquiry_reply: "逐項回覆石料查詢",
  INVENTORY: "四地查石／簽回",
  SUPPLY_REVIEW: "供料與缺口",
  PROCUREMENT: "正式外購處理",
  HK_REVIEW: "待香港現場確認",
  HK_REWORK: "香港退回補件",
  CLOSED: "香港確認結案",
  CLOSED_STOCK: "庫存供料完成",
  CLOSED_INTERNAL: "晶石內調完成",
  CANCELLED: "已取消",
  QUOTATION: "詢價及選商",
  PRE_APPROVAL_PENDING: "待老闆預審",
  PRE_APPROVAL_RETURNED: "老闆預審退回修訂",
  FINAL_DOCUMENT: "待提交審批主管審批",
  FINAL_APPROVAL_PENDING: "待審批主管審批",
  FINAL_APPROVAL_RETURNED: "審批主管審批退回修訂",
  PURCHASE_AUTHORIZED: "雙審通過，待訂購",
  RECEIVING: "到貨／選石／退石",
  INVOICE_WAITING: "等待發票",
  INVOICE_REVIEW: "工廠核票中",
  COMPLETED: "已完成",
  CRYSTAL: "晶石",
  DIAMOND: "鑽石",
  GEMSTONE: "寶石",
  SEMIPRECIOUS: "半寶石",
  PEARL: "珍珠",
  OTHER: "其他（待指派）",
  LF: "嵐楓飾品廠",
  PY: "璞雲",
  GEM_FACTORY: "嵐楓寶石廠",
  HK: "香港",
  OPEN: "待處理",
  CONFIRMED: "已確認",
  PENDING: "待需求石房驗收",
  IN_TRANSIT: "退貨運送中",
  VERIFIED: "工廠已核對",
  EXCEPTION: "有差異",
  QUARANTINED: "隔離待檢查",
  READY: "已檢查可使用",
  REJECTED: "已拒絕",
  SUPERSEDED: "原版已保留",
  VOID: "已受控沖銷",
  UPLOADED: "已登記待核對",
  RECEIVED: "已接收",
  TRANSFERRED: "已帶廠",
  RETURNED: "已退回",
  APPROVED: "已批准",
  RESOLVED: "差異已結清",
  ACTIVE: "有效分攤",
  SOURCE: "生產單原件",
  SUPPLY: "供料分配",
  A: "A訂購資料",
  B: "B正式訂購單",
  QUOTE: "微信報價",
  DELIVERY: "送貨單",
  RECEIPT: "實收行",
  WAREHOUSE: "入倉單",
  RETURN: "退石單",
  INVOICE: "發票",
  SUPPLEMENT: "補充文件",
  INTERNAL_FINDING: "晶石找料",
  APPROVAL: "整單審批",
  PURCHASE: "購買指令",
  QC: "品質選石",
  SETTLEMENT: "有效留用核銷",
  NOTICE: "通知供應商",
  DIFFERENCE: "差異案件",
  NOTE: "備註更正",
  REQUESTER: "需求建立人",
  ROOM: "石房本人",
  INTERNAL_TRANSFER: "晶石內調經辦",
  BUYER_CRYSTAL: "晶石／橄欖石／海藍寶買手",
  BUYER_DIAMOND: "鑽石買手",
  BUYER_GEMS: "寶石／珍珠買手",
  BOSS_APPROVER: "老闆最終確認本人",
  FINAL_APPROVER: "審批主管審批本人",
  WAREHOUSE_CLERK: "收發入倉人",
  RETURN_LF: "LF退石責任人",
  RETURN_PY: "PY退石責任人",
  INVOICE_RECEIVER: "發票收件人",
  INVOICE_TRANSFER: "發票帶廠人",
  INVOICE_UPLOADER: "發票登記人",
  INVOICE_VERIFIER: "工廠發票核對人",
  HK_CLOSER: "香港最終確認本人",
  AUDITOR: "只讀稽核人",
  RETURN_PENDING: "待供應商收退確認",
  PARTIALLY_CONFIRMED: "供應商部分收退",
  VOID_PENDING: "待工廠覆核沖銷",
  REVERSED: "已受控沖銷",
};
export const fieldLabels: Record<string, string> = {
  room: "石房",
  supplier_name: "供應商",
  price: "買價",
  currency: "幣種",
  evidence_id: "附件ID",
  quantity: "數量",
  unit: "單位",
  received_date: "實收日",
  weight: "重量",
  weight_unit: "重量單位",
  remarks: "說明",
  receipt_id: "原實收行",
  delivery_id: "送貨單ID",
  delivery_note_number: "送貨單號",
  shipped_quantity: "送貨量",
  shipped_unit: "送貨單位",
  number: "單據號碼",
  term_days: "帳期天數",
  due_date: "參考到期日（非付款）",
  invoice_date: "發票日",
  amount: "金額",
  expected_amount: "快照核對金額",
  received_by: "收票人ID",
  transferred_by: "帶廠人ID",
  uploaded_by: "登記人ID",
  verified_by: "工廠核對人ID",
  quality_result: "品質結果",
  source: "來源",
  line_revision: "明細版次",
  stage: "批准階段",
  decision: "結果",
  selection_reason: "選商原因",
  coefficient: "廠價係數",
  factory_price: "計算廠價",
  selling_price: "銷售賣價",
  selling_currency: "賣價幣種",
  sales_provider: "賣價提供人",
  sales_date: "賣價日期",
  few_quote_reason: "少家報價原因",
  quality_assessment: "品質判斷",
  policy_version: "配置版次",
  revision: "訂購單版次",
  snapshot_hash: "批准快照指紋",
  reference: "參考",
  method: "通知方式",
  process_number: "內調流程單",
  delivery_number: "內調對貨單",
  notification_chain: "通知鏈",
};
export function label(value: unknown): string {
  return typeof value === "string"
    ? labels[value]
      ? localizeText(labels[value], readLanguage())
      : supplierDisplay(value)
    : String(value ?? "—");
}
export function display(value: unknown): string {
  return value == null || value === ""
    ? "—"
    : typeof value === "object"
      ? JSON.stringify(value)
      : formatDate(label(value));
}
export async function get<T>(path: string): Promise<T> {
  return (await api.get<Envelope<T>>(path)).data.data;
}
export function newKey(): string {
  return [...crypto.getRandomValues(new Uint8Array(24))]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("");
}
export function localDateTime(value: string): string {
  const source = /(Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : value + "Z";
  const parsed = new Date(source);
  if (Number.isNaN(parsed.getTime())) return "";
  const local = new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}
export function referenceOptions(resource: string, order: Order) {
  if (resource === "lines")
    return order.lines.map((l) => ({
      value: l.id,
      label: `${l.description} · ${l.quantity} ${l.unit} · ${l.id.slice(0, 6)}`,
    }));
  if (resource === "packets")
    return order.packets.map((p) => ({
      value: p.id,
      label: translateUiText("正式單 {value0} · 版{value1} · {value2}", {
        value0: p.id.slice(0, 8),
        value1: p.revision,
        value2: label(p.status),
      }),
    }));
  if (resource === "files")
    return order.files
      .filter((f) => f.status === "READY")
      .map((f) => ({
        value: f.id,
        label: `${label(f.purpose)} · ${f.original_name} · ${f.id.slice(0, 6)}`,
      }));
  return order.resources
    .filter((r) => r.kind === resource)
    .map((r) => ({
      value: r.id,
      label: `${display(r.data.number || r.data.delivery_note_number || r.data.supplier_name || r.data.room || r.kind)} · ${r.quantity || ""} ${r.unit || ""} · ${label(r.status)} · ${r.id.slice(0, 8)}`,
    }));
}
