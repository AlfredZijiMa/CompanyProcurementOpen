import { translateUiText } from "../../i18n/LocalizedText";
import type { Dict } from "./domain";

export interface ExcelPreview {
  header: Dict;
  lines: (Dict & { excel_row: number })[];
  issues: { cell: string; field: string; message: string }[];
  warnings: string[];
  filename: string;
  sha256: string;
  template_kind: string;
  storage: "memory_only";
}
export interface ExcelImportRecord {
  filename: string;
  sha256: string;
  line_count: number;
}

/** Resolve each file's defaults before combining it with other workbooks. */
export function excelRows(preview: ExcelPreview): Dict[] {
  return preview.lines.map(({ excel_row: _row, ...line }) => ({
    ...line,
    customer: String(line.customer || preview.header.customer || ""),
    order_reference: String(line.order_reference || preview.header.source_reference || ""),
    style: String(line.style || preview.header.style || ""),
    request_note: [line.request_note, preview.header.comment].filter(Boolean).join("；"),
    ...(Array.isArray(line.query_rooms) && line.query_rooms.length
      ? { query_rooms: line.query_rooms }
      : Array.isArray(preview.header.query_rooms) && preview.header.query_rooms.length
        ? { query_rooms: preview.header.query_rooms }
        : {}),
  }));
}

export function excelBatchProblem(
  previews: ExcelPreview[],
  knownHashes: string[],
  currentRoom?: string,
): string {
  const seen = new Set(knownHashes);
  const rooms = new Set<string>();
  for (const p of previews) {
    if (p.issues.length || !p.lines.length || p.storage !== "memory_only")
      return "有Excel尚未檢查通過，請先修正或移除。";
    if (seen.has(p.sha256))
      return translateUiText("「{value0}」已帶入或與本批檔案重複，請移除重複檔案。", {
        value0: p.filename,
      });
    seen.add(p.sha256);
    if (p.header.demand_room) rooms.add(String(p.header.demand_room));
  }
  if (rooms.size > 1) return "這批Excel的需求石房不同，請按需求石房分開建立工單。";
  if (currentRoom && rooms.size && !rooms.has(currentRoom))
    return "Excel需求石房與目前工單不同，請核對需求石房。";
  return "";
}
