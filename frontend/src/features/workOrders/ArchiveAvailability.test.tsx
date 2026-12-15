import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import ArchiveAvailability from "./ArchiveAvailability";

const render = (order: Parameters<typeof ArchiveAvailability>[0]["order"]) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <ArchiveAvailability order={order} />
    </MemoryRouter>,
  );
it("explains why a participant cannot archive a completed order created by someone else", () => {
  const html = render({ id: "case01", status: "CLOSED_PURCHASE", can_archive: false });
  expect(html).toContain("仅发起人可归档");
  expect(html).not.toContain("<a ");
});
it("shows an enabled archive button for the eligible requester and a disabled one with reasons otherwise", () => {
  const eligible = render({ id: "done", status: "CLOSED_STOCK", can_archive: true });
  expect(eligible).toContain("<button");
  expect(eligible).not.toContain("disabled");
  expect(render({ id: "case02", status: "INQUIRY_TO_PURCHASE", can_archive: false })).toContain(
    "disabled",
  );
  expect(render({ id: "case02", status: "INQUIRY_TO_PURCHASE", can_archive: false })).toContain(
    "pool-archive-reason",
  );
  expect(render({ id: "case02", status: "INQUIRY_TO_PURCHASE", can_archive: false })).toContain(
    "整单尚未办结",
  );
});
it("does not offer unarchive to another participant", () => {
  expect(render({ id: "done", archived: true, can_unarchive: false })).not.toContain("<a ");
  expect(render({ id: "done", archived: true, can_unarchive: true })).toContain("取消归档");
});
