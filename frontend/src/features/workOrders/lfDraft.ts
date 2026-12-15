import type { Dict } from "./domain";
/** Legacy sheets used one header line. Preserve that association on edit. */
export function lfDraft(value: Dict = {}) {
  return {
    ...value,
    lots: Array.isArray(value.lots)
      ? (value.lots as Dict[]).map((l): Dict => ({ ...l, line_id: l.line_id || value.line_id }))
      : undefined,
  };
}
