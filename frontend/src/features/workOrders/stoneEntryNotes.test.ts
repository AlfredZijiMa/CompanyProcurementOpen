import { expect, it } from "vitest";
import { prepareStoneNotes, saveStoneNotes } from "./stoneEntryNotes";
it("combines historical notes for display without rewriting unchanged source fields", () => {
  const original = {
    description: "Quality",
    specification: "Specification",
    request_note: "Imported note",
  };
  const editable = prepareStoneNotes(original);
  expect(editable._notes).toBe("Quality\nSpecification\nImported note");
  expect(saveStoneNotes(editable)).toEqual(original);
});
it("saves one edited optional note and removes obsolete duplicated text", () => {
  expect(
    saveStoneNotes({
      ...prepareStoneNotes({ description: "Old", specification: "Spec" }),
      _notes: "Updated",
    }),
  ).toEqual({ description: "", specification: "", request_note: "Updated" });
  expect(saveStoneNotes({ description: "Old", _notes: "" })).toEqual({
    description: "",
    specification: "",
    request_note: "",
  });
  expect(saveStoneNotes({ _notes: "" })).toEqual({});
});
