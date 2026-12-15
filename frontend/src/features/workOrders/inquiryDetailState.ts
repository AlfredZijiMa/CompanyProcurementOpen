// Compare form values, not UI flags or object insertion order. Empty optional
// controls may be absent, undefined, null or an empty string in Ant Form.
export function detailSnapshot(rows: object[]): string {
  return JSON.stringify(
    rows.map((row) =>
      Object.fromEntries(
        Object.entries(row)
          .filter(
            ([key, value]) =>
              !["key", "saved"].includes(key) &&
              value !== undefined &&
              value !== null &&
              value !== "" &&
              !(Array.isArray(value) && value.length === 0),
          )
          .sort(([a], [b]) => a.localeCompare(b)),
      ),
    ),
  );
}
