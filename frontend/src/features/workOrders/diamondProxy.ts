import type { InquiryOrder } from "./Inquiry";
import type { Dict } from "./domain";

/** UI rows must never be spread into the API's strict command schema. */
export function diamondProxyPayload(values: Dict, lines: InquiryOrder["lines"]) {
  const rows = values.rows as Dict[];
  return {
    reason: values.reason,
    confirmed: values.confirmed,
    items: lines.map((line, index) => {
      const row = rows[index];
      return {
        line_id: line.id,
        result: row.result,
        comment: row.comment || "",
        offers:
          row.result === "NONE"
            ? []
            : [
                {
                  kind: "AVAILABLE",
                  source_reference: row.source,
                  stone_type: line.stone_type,
                  description: line.description,
                  quantity: row.quantity,
                  unit: line.unit,
                  size: String(line.data.size || ""),
                  specification: line.description,
                },
              ],
      };
    }),
  };
}
