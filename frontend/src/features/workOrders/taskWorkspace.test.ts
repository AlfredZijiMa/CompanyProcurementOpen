import { describe, it, expect } from "vitest";
import { needsActionReview, prioritizeTasks } from "./taskWorkspace";
import { workflowIntent } from "../../components/ActionButton";

describe("task workspace preserves routing and review boundaries", () => {
  it("puts the linked batch first without mutating the source document or dropping read-only batches", () => {
    const rows = [
      { id: "done" },
      { id: "mine", can_edit: true },
      { id: "linked", can_start: true },
      { id: "other" },
    ];
    expect(prioritizeTasks(rows, "linked").map((r) => r.id)).toEqual([
      "linked",
      "mine",
      "done",
      "other",
    ]);
    expect(rows.map((r) => r.id)).toEqual(["done", "mine", "linked", "other"]);
    expect(prioritizeTasks(rows, "stale-target").map((r) => r.id)).toEqual([
      "mine",
      "linked",
      "done",
      "other",
    ]);
  });
  it("retains a review for rollback, destructive decisions, release and final closure", () => {
    for (const action of ["quotation-reopen", "external-recall", "discard-demand", "close", "release"]) {
      expect(needsActionReview(workflowIntent(action), action)).toBe(true);
    }
    expect(needsActionReview(workflowIntent("verify", "RETURNED"), "verify")).toBe(true);
    for (const action of ["claim", "draft", "receive", "register", "warehouse", "quotation-sales"]) {
      expect(needsActionReview(workflowIntent(action), action)).toBe(false);
    }
  });
});
