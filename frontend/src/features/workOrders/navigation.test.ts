import { describe, it, expect } from "vitest";
import { navigationLocation, showInquiryCreate, visibleSections, workspaceGroups } from "./navigation";
import type { Metadata, Workspace } from "./domain";

function meta(role: string, room = ""): Metadata {
  return {
    is_admin: false,
    bindings: [{ user_id: 1, role, room, active: true }],
    workspaces: [],
    can_create: false,
    account_set: "UAT",
    prd_version: "1.0",
    legacy_read_only: true,
    rooms: [],
    categories: [],
    roles: [],
    forms: {},
    policy: {},
  };
}
describe("職責導向的功能導航", () => {
  it("新建入口只出現在具備發單權限的工單池，不出現在待辦或Admin", () => {
    const requester = { ...meta("REQUESTER", "LF"), can_create: true };
    expect(showInquiryCreate(requester, false)).toBe(true);
    expect(showInquiryCreate(requester, true)).toBe(false);
    expect(showInquiryCreate({ ...requester, is_admin: true }, false)).toBe(false);
    expect(showInquiryCreate(meta("ROOM", "HK"), false)).toBe(false);
    expect(showInquiryCreate(undefined, false)).toBe(false);
  });
  it("新建頁及一般工單詳情都歸屬工單池", () => {
    expect(navigationLocation("/work-orders/new", "?workspace=inventory", [])).toEqual({
      selected: "/work-orders",
      group: undefined,
    });
    expect(navigationLocation("/work-orders/123", "", []).selected).toBe("/work-orders");
  });
  it("工作主題深連結只選中已授權主題，不把未授權網址加進導航", () => {
    const spaces: Workspace[] = [
      {
        id: "inventory",
        group: "需求與供料",
        label: "查詢",
        description: "",
        commands: [],
        read_only: false,
      },
    ];
    expect(navigationLocation("/work-orders/123", "?workspace=inventory", spaces)).toEqual({
      selected: "/",
      group: undefined,
    });
    expect(navigationLocation("/workspaces/inventory", "", spaces).selected).toBe("/");
    expect(navigationLocation("/work-orders/123", "?workspace=boss", spaces).selected).toBe(
      "/work-orders",
    );
  });
  it("香港庫存人員不顯示收貨、發票或採購分頁", () => {
    expect([...visibleSections(meta("ROOM", "HK"))]).toEqual(["action", "demand", "files"]);
  });
  it("發票收件和核票職責顯示各自需要的資料", () => {
    expect(visibleSections(meta("INVOICE_RECEIVER")).has("invoices")).toBe(true);
    expect(visibleSections(meta("INVOICE_RECEIVER")).has("packets")).toBe(false);
    expect(visibleSections(meta("INVOICE_VERIFIER")).has("packets")).toBe(true);
    expect(visibleSections(meta("INVOICE_VERIFIER")).has("receiving")).toBe(true);
  });
  it("Admin可查閱所有工作區資料", () => {
    expect(visibleSections({ ...meta("AUDITOR"), is_admin: true }).size).toBe(8);
  });
  it("主題分組保持穩定順序及功能深連結，不以狀態為分類", () => {
    const spaces: Workspace[] = [
      {
        id: "inventory",
        group: "需求與供料",
        label: "查石",
        description: "",
        commands: [],
        read_only: false,
      },
      {
        id: "sourcing",
        group: "採購作業",
        label: "詢價",
        description: "",
        commands: [],
        read_only: false,
      },
      {
        id: "supply",
        group: "需求與供料",
        label: "交收",
        description: "",
        commands: [],
        read_only: false,
      },
    ];
    expect(workspaceGroups(spaces).map((g) => g.spaces.map((s) => s.id))).toEqual([
      ["inventory", "supply"],
      ["sourcing"],
    ]);
  });
});
