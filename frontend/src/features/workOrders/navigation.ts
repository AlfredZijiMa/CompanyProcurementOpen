import type { Metadata, Workspace } from "./domain";

export function workspaceGroups(spaces: Workspace[]) {
  return [...new Set(spaces.map((s) => s.group))].map((group) => ({
    key: group,
    label: group,
    spaces: spaces.filter((s) => s.group === group),
  }));
}

// Sidebar entries describe destinations, never mutations such as creating an order.
export function navigationLocation(pathname: string, search: string, spaces: Workspace[]) {
  if (pathname === "/work-orders" && new URLSearchParams(search).get("scope") === "all")
    return { selected: "/work-orders?scope=all", group: undefined };
  const topic = new URLSearchParams(search).get("workspace");
  const workspace = spaces.find(
    (s) =>
      pathname === `/workspaces/${s.id}` ||
      (pathname.startsWith("/work-orders/") && pathname !== "/work-orders/new" && s.id === topic),
  );
  if (workspace) return { selected: workspace.read_only ? "/work-monitor" : "/", group: undefined };
  return { selected: pathname.startsWith("/work-orders") ? "/work-orders" : pathname, group: undefined };
}

export function showInquiryCreate(meta: Metadata | undefined, tasks: boolean) {
  return !tasks && !!meta?.can_create && !meta.is_admin;
}

export function visibleSections(meta: Metadata) {
  if (meta.is_admin)
    return new Set([
      "action",
      "demand",
      "packets",
      "receiving",
      "invoices",
      "differences",
      "files",
      "events",
    ]);
  const roles = new Set(meta.bindings.filter((b) => b.active).map((b) => b.role));
  const has = (...values: string[]) => values.some((r) => roles.has(r));
  const buyer = has("BUYER_GEMS", "BUYER_CRYSTAL", "BUYER_DIAMOND");
  const closer = has("HK_CLOSER");
  const receiver = meta.bindings.some(
    (b) => b.active && b.role === "ROOM" && ["LF", "PY"].includes(b.room),
  );
  const sections = new Set(["action", "demand", "files"]);
  if (buyer || closer || has("BOSS_APPROVER", "FINAL_APPROVER", "INVOICE_VERIFIER"))
    sections.add("packets");
  if (
    buyer ||
    closer ||
    receiver ||
    has("WAREHOUSE_CLERK", "RETURN_LF", "RETURN_PY", "INVOICE_UPLOADER", "INVOICE_VERIFIER")
  )
    sections.add("receiving");
  if (
    buyer ||
    closer ||
    has("INVOICE_RECEIVER", "INVOICE_TRANSFER", "INVOICE_UPLOADER", "INVOICE_VERIFIER")
  )
    sections.add("invoices");
  if (buyer || closer || receiver || has("INVOICE_UPLOADER", "INVOICE_VERIFIER"))
    sections.add("differences");
  if (
    buyer ||
    closer ||
    has(
      "REQUESTER",
      "BOSS_APPROVER",
      "FINAL_APPROVER",
      "INVOICE_RECEIVER",
      "INVOICE_TRANSFER",
      "INVOICE_UPLOADER",
      "INVOICE_VERIFIER",
      "AUDITOR",
    )
  )
    sections.add("events");
  return sections;
}
