import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, actionConfirmation, actionIntent, workflowIntent } from "./ActionButton";

describe("action colours", () => {
  it("classifies business effects independently of misleading action names and labels", () => {
    for (const action of [
      "identify",
      "quotation-return",
      "return",
      "return-confirm",
      "quotation-sales",
      "quotation-select",
      "internal-tracking",
    ])
      expect(workflowIntent(action)).toBe("submit");
    for (const action of ["draft", "quotation-draft", "release", "claim"])
      expect(workflowIntent(action)).toBe("save");
    for (const action of [
      "quotation-recall-return",
      "quotation-reopen",
      "approval-revise",
      "internal-return-check",
    ])
      expect(workflowIntent(action)).toBe("recall");
    for (const action of ["approval-decision", "external-sign", "verify", "hk-review"]) {
      expect(workflowIntent(action, "RETURNED")).toBe("recall");
      expect(workflowIntent(action, "APPROVED")).toBe("submit");
    }
    expect(workflowIntent("void")).toBe("delete");
    expect(renderToStaticMarkup(<Button intent="submit">保存上石號</Button>)).toContain(
      "action-button-submit",
    );
    expect(actionConfirmation({ title: "保存上石號" }, "submit").okButtonProps?.className).toBe(
      "action-button-submit",
    );
    expect(actionConfirmation({ title: "保存全部報價" }, "delete").okButtonProps?.className).toBe(
      "action-button-delete",
    );
  });
  it("colours price and invoice returns orange, while normal handoff remains primary", () => {
    for (const title of ["退回此經辦修正價格資料", "香港退回發票重新核對"]) {
      expect(renderToStaticMarkup(<Button type="primary">{title}</Button>)).toContain(
        "action-button-recall",
      );
      expect(actionConfirmation({ title, okText: "確認提交" }).okButtonProps?.className).toBe(
        "action-button-recall",
      );
    }
    expect(actionIntent("完成本人全部價格並回交發起人")).toBeUndefined();
    expect(actionIntent("確認全部詢價資料，準備打印送審")).toBeUndefined();
  });
  it("covers draft saves, recalls and icon-only deletes without changing submission meaning", () => {
    for (const text of ["保存配石確認", "儲存工單", "保存全部報價", "確認保存"]) {
      expect(actionIntent(text)).toBe("submit");
      expect(renderToStaticMarkup(<Button>{text}</Button>)).toContain("action-button-submit");
    }
    for (const text of ["暫存草稿", "暫存報價列表", "保存草稿", "保存並釋放／轉派"]) {
      expect(actionIntent(text)).toBe("save");
      expect(renderToStaticMarkup(<Button>{text}</Button>)).toContain("action-button-save");
    }
    for (const text of ["撤回本次送審", "撤回外購申請", "撤回發料", "返回修改核對結果"])
      expect(actionIntent(text)).toBe("recall");
    expect(actionIntent("確認全部詢價資料，準備打印送審")).toBeUndefined();
    expect(renderToStaticMarkup(<Button aria-label="刪除候選石料 1" />)).toContain(
      "action-button-delete",
    );
  });
  it("overrides old danger styling for recalls while preserving disabled buttons", () => {
    const html = renderToStaticMarkup(
      <Button danger disabled type="primary">
        撤回送貨登記
      </Button>,
    );
    expect(html).toContain("action-button-recall");
    expect(html).toContain("disabled");
    expect(html).not.toContain("ant-btn-dangerous");
  });
  it("uses the modal action title when the confirm label is generic, preserving callbacks", () => {
    const onOk = () => {};
    const config = actionConfirmation({
      title: "撤回本次送審",
      okText: "確認提交",
      onOk,
      okButtonProps: { loading: true },
    });
    expect(config.okButtonProps).toMatchObject({
      className: "action-button-recall",
      danger: false,
      loading: true,
    });
    expect(config.onOk).toBe(onOk);
    expect(
      actionConfirmation({ title: "統一保存供應商報價？", okText: "確認保存" }).okButtonProps?.className,
    ).toBe("action-button-submit");
  });
});
