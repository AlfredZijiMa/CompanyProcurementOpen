import { describe, it, expect } from "vitest";
import { workflowNodeDetails } from "./workflowNodeDetails";
import type { InquiryOrder } from "./Inquiry";
const fixture = (extra: object = {}, status = "INTERNAL_REVIEW") =>
  ({
    status,
    people: { "1": "Room signer" },
    inquiry: {
      creator: "Requester",
      progress: [{ room: "PY", status: "已回覆", members: ["Old member"], can_remind: false }],
      completed_rooms: ["PY"],
      replies: [{ actor_id: 1, data: { room: "PY" } }],
      workflow_progress: {
        nodes: [
          "儲存工單",
          "石房查詢",
          "具名核查／內調交收",
          "必要石房簽回",
          "審批主管審批",
          "老闆最終確認",
          "正式購買／送貨",
        ],
        current: 2,
      },
      internal: {
        cases: [
          {
            id: "case",
            status: "CHECKING",
            assignee: "Alice",
            can_remind: true,
            pending_handlers: [{ name: "Alice", action: "internal_check" }],
          },
        ],
      },
      ...extra,
    },
  }) as unknown as InquiryOrder;
describe("unified workflow reminder entries", () => {
  it("puts actual room signer and current checker under their own nodes", () => {
    const entries = workflowNodeDetails(fixture());
    expect(entries[1][0]).toMatchObject({ name: "Room signer", action: undefined });
    expect(entries[2][0]).toMatchObject({
      name: "Alice",
      action: "internal-remind",
      payload: { case_id: "case" },
    });
  });
  it("places approval reminders only on the corresponding stage", () => {
    const entries = workflowNodeDetails(
      fixture({
        approval: {
          packets: [
            {
              id: "p",
              documents: [
                {
                  id: "d",
                  is_current: true,
                  status: "PENDING",
                  can_remind: true,
                  data: { stage: "B", approver_name: "Approver" },
                },
              ],
            },
          ],
        },
      }),
    );
    expect(entries[4]).toEqual([]);
    expect(entries[5][0]).toMatchObject({
      name: "Approver",
      action: "approval-remind",
      payload: { packet_id: "p", stage: "B" },
    });
  });
  it("keeps completed history read-only and disallows reminders on closed orders", () => {
    expect(
      workflowNodeDetails(fixture({}, "CLOSED_PURCHASE"))
        .flat()
        .some((e) => e.action),
    ).toBe(false);
  });
  it("groups external reminders by room and excludes completed signatures", () => {
    const entries = workflowNodeDetails(
      fixture({
        external: {
          can_remind: true,
          signatures: [
            { status: "PENDING", data: { room: "PY" }, handlers: ["Signer"] },
            { status: "SIGNED", data: { room: "LF" }, signer: "Done" },
          ],
        },
      }),
    );
    expect(entries[3].filter((e) => e.action)).toHaveLength(1);
    expect(entries[3][0]).toMatchObject({ name: "Signer", payload: { room: "PY" } });
  });
});
