import { expect, it } from "vitest";
import { lfDraft } from "./lfDraft";
it("keeps legacy and mixed-line associations without changing recorded quantities", () => {
  const old = {
    line_id: "a",
    lots: [
      { received: "3.81", returned: "1.18" },
      { line_id: "b", received: ".95", received_pieces: 5 },
    ],
  };
  const value = lfDraft(old);
  expect(value.lots?.map((x) => x.line_id)).toEqual(["a", "b"]);
  expect(value.lots?.[1].received_pieces).toBe(5);
  expect(old.lots[0]).not.toHaveProperty("line_id");
});
