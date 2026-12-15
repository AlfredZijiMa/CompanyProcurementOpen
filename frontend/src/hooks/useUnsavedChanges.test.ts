import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { confirmDiscardChanges, confirmLeaveUnsaved } from "./useUnsavedChanges";

describe("系統內未保存確認視窗", () => {
  it("每次開啟按目前語言翻譯全部文案", async () => {
    const storage = vi.fn();
    vi.stubGlobal("localStorage", { getItem: storage });
    try {
      for (const [language, title, content, ok, cancel] of [
        [
          "en-SG",
          "Leave and discard unsaved changes?",
          "Entered but unsaved information will not be retained.",
          "Discard changes",
          "Continue editing",
        ],
        [
          "zh-CN",
          "离开并放弃未储存的变更？",
          "已输入但未储存的资料将不会保留。",
          "放弃变更",
          "继续编辑",
        ],
      ]) {
        storage.mockReturnValue(language);
        const modal = { confirm: vi.fn() };
        const result = confirmDiscardChanges(modal);
        const options = modal.confirm.mock.calls[0][0];
        expect(options).toMatchObject({ title, content, okText: ok, cancelText: cancel });
        options.onCancel();
        await result;
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("取消或Escape不執行放棄操作", async () => {
    const modal = { confirm: vi.fn() };
    const discard = vi.fn();
    const result = confirmDiscardChanges(modal, discard);
    const options = modal.confirm.mock.calls[0][0];
    expect(options.centered).toBe(true);
    expect(options.cancelText).toBe("继续编辑");
    options.onCancel();
    options.afterClose();
    expect(await result).toBe(false);
    expect(discard).not.toHaveBeenCalled();
  });
  it("確認才放棄，關閉動畫不會改寫已確認結果", async () => {
    const modal = { confirm: vi.fn() };
    const discard = vi.fn();
    const result = confirmDiscardChanges(modal, discard);
    const options = modal.confirm.mock.calls[0][0];
    options.onOk();
    options.afterClose();
    expect(await result).toBe(true);
    expect(discard).toHaveBeenCalledOnce();
  });
  it("彈窗被銷毀時取消離開", async () => {
    const modal = { confirm: vi.fn() };
    const result = confirmDiscardChanges(modal);
    modal.confirm.mock.calls[0][0].afterClose();
    expect(await result).toBe(false);
  });
  it("沒有未保存表單時直接允許，不顯示提醒", async () => {
    const modal = { confirm: vi.fn() };
    expect(await confirmLeaveUnsaved(modal)).toBe(true);
    expect(modal.confirm).not.toHaveBeenCalled();
  });
  it("應用程式不再呼叫瀏覽器confirm／alert／prompt，保留關閉頁面保護", () => {
    const root = new URL("../", import.meta.url);
    const files = (url: URL): URL[] =>
      readdirSync(url, { withFileTypes: true }).flatMap((entry) => {
        const child = new URL(entry.name + (entry.isDirectory() ? "/" : ""), url);
        return entry.isDirectory()
          ? files(child)
          : /\.(tsx?|jsx?)$/.test(entry.name) && !entry.name.includes(".test.")
            ? [child]
            : [];
      });
    for (const file of files(root))
      expect(readFileSync(file, "utf8"), file.pathname).not.toMatch(
        /window\.(?:confirm|alert|prompt)\s*\(/,
      );
    expect(readFileSync(new URL("./useUnsavedChanges.ts", import.meta.url), "utf8")).toContain(
      "beforeunload",
    );
  });
});
