interface Notes {
  description?: string;
  specification?: string;
  request_note?: string;
  _notes?: string;
}
export function stoneNotes(row: Notes): string {
  return [row.description, row.specification, row.request_note].filter((value) => !!value).join("\n");
}
export function prepareStoneNotes<T extends Notes>(row: T): T & { _notes: string } {
  return { ...row, _notes: stoneNotes(row) };
}
export function saveStoneNotes<T extends Notes>(row: T): Omit<T, "_notes"> {
  const { _notes, ...original } = row;
  // Untouched historical fields retain their original meaning and revision checks.
  if (_notes === undefined || _notes === stoneNotes(original)) return original;
  return { ...original, description: "", specification: "", request_note: _notes };
}
