import { beforeEach, describe, expect, it, vi } from "vitest";
import { AxiosError } from "axios";
import { api } from "../../api/client";
import { loadAuditPage } from "./audit";

vi.mock("../../api/client", () => ({ api: { get: vi.fn() } }));
const get = vi.mocked(api.get);
const page = { items: [{ id: 1, user_id: 3, action: "LOGIN" }], total: 1, page: 1, per_page: 20 };
const options = { actions: ["LOGIN"], entity_types: ["user"], users: [] };
function httpError(status: number) {
  return new AxiosError("Request failed", undefined, undefined, undefined, { status } as never);
}

describe("稽核頁的後端版本相容性", () => {
  beforeEach(() => get.mockReset());
  it("舊後端缺少選項 API 時仍顯示歷史，且不送出未支援的篩選", async () => {
    get.mockRejectedValueOnce(httpError(404)).mockResolvedValueOnce({ data: { data: page } });
    const result = await loadAuditPage({ page: 1, user_id: 3, date_from: "2026-10-21" });
    expect(result.page.items).toEqual(page.items);
    expect(result.currentBackend).toBe(false);
    expect(get).toHaveBeenLastCalledWith("/admin/audit-logs", { params: { page: 1 } });
  });
  it("新版後端使用完整篩選並啟用匯出", async () => {
    get
      .mockResolvedValueOnce({ data: { data: options } })
      .mockResolvedValueOnce({ data: { data: page } });
    const params = { page: 2, user_id: 3, action: "LOGIN", date_from: "2026-10-21" };
    const result = await loadAuditPage(params);
    expect(result.currentBackend).toBe(true);
    expect(result.options).toEqual(options);
    expect(get).toHaveBeenLastCalledWith("/admin/audit-logs", { params });
  });
  it("不把權限拒絕或記錄讀取失敗當作舊版相容", async () => {
    get.mockRejectedValueOnce(httpError(403));
    await expect(loadAuditPage({ page: 1 })).rejects.toMatchObject({ response: { status: 403 } });
    expect(get).toHaveBeenCalledTimes(1);
    get.mockReset();
    get.mockResolvedValueOnce({ data: { data: options } }).mockRejectedValueOnce(httpError(500));
    await expect(loadAuditPage({ page: 1 })).rejects.toMatchObject({ response: { status: 500 } });
  });
});
