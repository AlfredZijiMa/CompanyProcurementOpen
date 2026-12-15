/** Sort copies only: paper documents and the API's original ordering remain intact. */
export function prioritizeTasks<
  T extends { id: string; can_start?: boolean; can_edit?: boolean; can_recall_stage?: boolean },
>(records: T[], target?: string | null): T[] {
  return records
    .map((record, index) => ({ record, index }))
    .sort((a, b) => {
      const rank = (r: T) =>
        r.id === target ? 0 : r.can_edit || r.can_start || r.can_recall_stage ? 1 : 2;
      return rank(a.record) - rank(b.record) || a.index - b.index;
    })
    .map(({ record }) => record);
}

/** Routine, explicitly labelled submissions are confirmed on the form itself. */
export function needsActionReview(intent: string, action: string): boolean {
  return (
    intent === "recall" || intent === "delete" || ["close", "release", "adopt-start"].includes(action)
  );
}

export const fulfilHandoff: Record<string, string> = {
  purchase: "確認購買後，由採購人登記送貨。",
  dispatch: "登記送貨後，交收貨石房驗收本批。",
  receive: "實收一致時繼續登記上石號；有差異時先交採購人核對。",
  reconcile: "確認差異後，繼續按實收量登記上石號。",
  identify: "登記上石號後，由本人核對收發資料並確認入倉。",
  warehouse: "入倉確認後，由本人繼續填寫本批選石結果。",
  select: "有待退量時安排退石；全數留用時確認已通知供應商。",
  return: "寄出後，仍須另行確認供應商實際收妥。",
  "return-confirm": "尚有待退量時安排下一輪；全部收退完成後核對留用量。",
  "no-return": "記錄供應商通知後，核對本批最終留用量。",
  settle: "確認本批留用量；全部批次完成後才能進入開票。",
};
export const billingHandoff: Record<string, string> = {
  "request-invoice": "通知本工單對應買手，待買手確認後交會計。",
  "buyer-notify": "所有對應買手確認後，由 收票员 登記發票、核票员 核對。",
  "submit-invoice": "交 核票员 核對發票；全部齊備後自動關單。",
  "finish-check": "核對完成，系統關閉工單。",
  notify: "通知開票後等待收票；零留用按既有規則直接進入香港核對。",
  receive: "登記本票收件後，交帶廠人員確認交接。",
  transfer: "確認帶廠後，交工廠登記票據明細。",
  register: "提交本票明細後，交工廠核票人員核對。",
  verify: "通過後按整單票據齊備情況進入香港核對；退回則重新補正。",
  "hk-review": "記錄香港現場核對；通過後仍須正式關單，退回則由相應人員修正。",
  "correct-hk": "修正後重新進入所需核對，不沿用失效確認。",
  close: "關單後整張工單唯讀，仍可查看、下載及打印。",
};

export const sectionGuidance: Record<string, { title: string; description: string }> = {
  room: {
    title: "填寫本石房查料結果",
    description: "對照需求填寫庫存與候選石料；提交後由發起人確認採用。",
  },
  adoption: { title: "確認配石與需求缺口", description: "核對來源及採用量；已覆蓋的需求不再重複申購。" },
  internal: {
    title: "處理具名核查與內調交收",
    description: "按本人獲派的核查、發料或驗收任務填寫；每次交接保留實際確認人。",
  },
  external: {
    title: "確認外購申請",
    description: "核對未覆蓋的需求及本石房簽回；所需確認齊備後交買手詢價。",
  },
  quotation: {
    title: "定價、比價與選商",
    description: "對照石料規格填寫價格與品質；回交後由發起人核對，再送兩級審批。",
  },
  approval: {
    title: "處理訂購子單審批",
    description: "依本次版本核對及簽認；全部子單完成兩級批准後才授權購買。",
  },
  fulfilment: {
    title: "處理購買與石料交收",
    description: "按送貨批次核對實際數量與單據；本人的待辦優先顯示，其他批次仍可查閱。",
  },
  billing: {
    title: "處理發票與關單",
    description: "依本人任務登記或核對票據；各經手人分別確認，齊備後才可關單。",
  },
};
