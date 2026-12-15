import axios from "axios";
import { api } from "../../api/client";
import type { Envelope, Page } from "../../types";

export interface Audit {
  id: number;
  user_id: number | null;
  username: string | null;
  display_name: string | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  timestamp: string;
  previous_value: unknown;
  new_value: unknown;
}
export interface AuditOptions {
  actions: string[];
  entity_types: string[];
  users: { id: number; username: string; display_name: string }[];
}
export const auditRestartMessage =
  "目前後端仍是舊版本，稽核記錄可查閱；帳號／日期等完整篩選及 Excel 匯出需重新啟動服務後才可使用。請關閉原服務並用原啟動方式重新啟動，再按「重新整理」。";

export async function loadAuditPage(params: Record<string, unknown>) {
  let options: AuditOptions = { actions: [], entity_types: [], users: [] };
  let currentBackend = true;
  try {
    options = (await api.get<Envelope<AuditOptions>>("/admin/audit-options")).data.data;
  } catch (error) {
    if (!axios.isAxiosError(error) || error.response?.status !== 404) throw error;
    currentBackend = false;
  }
  // Older processes expose the list but do not support the new filters. Keep
  // history readable without presenting silently ignored filters as applied.
  const result = await api.get<Envelope<Page<Audit>>>("/admin/audit-logs", {
    params: currentBackend ? params : { page: params.page },
  });
  return { page: result.data.data, options, currentBackend };
}
