export const stages: Record<string, string> = {
  FINAL_DOCUMENT: "提交文件 B",
  RECEIVING: "批次到貨／選石／退貨",
  HK_REVIEW: "香港現場確認",
  STOCK_HOLD: "配石交收暫停",
  SETTLEMENT_HOLD: "零留用待處理",
  APPROVAL_BLOCKED: "審批退回，流程暫停",
  SIGNOFF: "石房簽署訂購單",
  HANDOFF: "採購接收簽署訂購單",
  INVENTORY: "庫存確認",
  QUOTATION: "詢價比較",
  BOSS_APPROVAL: "老闆預審",
  HK_APPROVAL: "審批主管審批",
  PURCHASE: "安排購買",
  ARRIVAL: "到廠核對",
  SELECTION: "選石與退石",
  INVOICE: "等待／核對發票",
  ARCHIVE: "歷史財務歸檔",
  COMPLETED: "已完成",
  INTERNAL_REVIEW: "寶石廠找料車",
  FACTORY_SELECTION: "內調到料選石",
  INTERNAL_SETTLEMENT: "內調交收暫停",
};
export const purposes: Record<string, string> = {
  SIGNATURE: "石房簽署訂購單",
  WECHAT: "微信詢價記錄",
  APPROVAL: "審批申請／預審資料",
  FINAL_ORDER: "最終簽署訂購單",
  TRANSPORT: "運送／報關資料",
  RETURN: "退石記錄",
  INVOICE: "供應商發票",
  WAREHOUSE: "入倉單",
  SUPPORT: "其他支持資料",
};
export const actionLabels: Record<string, string> = {
  SUBMIT_FINAL: "提交文件 B",
  RETURN: "批次退貨",
  SETTLE_USAGE: "確認留用量與外部通知",
  ADJUST_USAGE: "授權留用差異調整",
  INVOICE_UPLOAD: "登錄收到的發票",
  INVOICE_FILE: "補充發票附件",
  INVOICE_VERIFY: "工廠核對發票",
  FINISH_INVOICES: "工廠核對完成",
  HK_CONFIRM: "香港現場確認及關單",
};
export const modules: Record<string, { title: string; subtitle: string }> = {
  inventory: { title: "查庫與供料佇列", subtitle: "查閱石房確認、必要簽回及待處理的供料分支。" },
  quotations: { title: "詢價與選商佇列", subtitle: "保留微信報價，核對買價、賣價與選商理由。" },
  approvals: {
    title: "文件審批佇列",
    subtitle: "文件 A 老闆預審 → 文件 B 審批主管審批；進入工單核對版本及證據。",
  },
  purchases: { title: "安排購買佇列", subtitle: "雙文件審批完成後，依批准資料記錄正式購買。" },
  arrivals: { title: "收貨批次佇列", subtitle: "核對運送資料、數量與寶石 G／鑽石 D 號碼。" },
  selection: { title: "選石與退石", subtitle: "按生產要求確認實際用量，退回未用石頭並通知開票。" },
  returns: { title: "退石記錄", subtitle: "查看已完成選石的申請；詳細退石記錄保存在申請內。" },
  invoices: { title: "供應商發票", subtitle: "供應商收到退石後，按實際用量核對開票。" },
  archive: { title: "香港確認與關單", subtitle: "工廠核對完成後，香港授權人現場確認；財務在線下交接。" },
};
export const phaseIndex = (stage: string) => {
  if (stage === "INVENTORY") return 0;
  if (["INTERNAL_REVIEW", "SIGNOFF", "HANDOFF"].includes(stage)) return 1;
  if (
    ["QUOTATION", "BOSS_APPROVAL", "FINAL_DOCUMENT", "HK_APPROVAL", "APPROVAL_BLOCKED"].includes(stage)
  )
    return 2;
  if (["PURCHASE", "ARRIVAL", "RECEIVING"].includes(stage)) return 3;
  if (["SELECTION", "FACTORY_SELECTION", "INTERNAL_SETTLEMENT", "INVOICE"].includes(stage)) return 4;
  return 5;
};
