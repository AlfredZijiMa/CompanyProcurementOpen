import type { Dict } from "./domain";

export interface ReplyChoice {
  result: string;
  comment?: string;
  offers?: Dict[];
}

// These fields are prefilled when a user selects "available"; they alone are not a source.
const defaultOfferFields = new Set(["kind", "stone_type", "unit", "input_unit"]);
const hasSourceInput = (offer: Dict) =>
  Object.entries(offer).some(
    ([key, value]) =>
      !defaultOfferFields.has(key) &&
      value !== null &&
      value !== undefined &&
      String(value).trim() !== "",
  );

/** Repeated stock references update a candidate; new references append without summing quantities. */
export function mergeRoomValues(current: Dict, incoming: Dict): Dict {
  const results = Object.fromEntries(
    Object.entries((current.results as Record<string, ReplyChoice>) || {}).map(([id, item]) => [
      id,
      { ...item, offers: (item.offers || []).filter(hasSourceInput) },
    ]),
  );
  for (const [id, item] of Object.entries((incoming.results as Record<string, ReplyChoice>) || {})) {
    const offers = item.result === "NONE" ? [] : [...(results[id]?.offers || [])];
    for (const offer of item.result === "NONE" ? [] : (item.offers || []).filter(hasSourceInput)) {
      const reference = String(offer.source_reference || "").trim();
      const index = reference
        ? offers.findIndex((old) => String(old.source_reference || "").trim() === reference)
        : -1;
      if (index < 0) offers.push({ ...offer });
      else offers[index] = { ...offer };
    }
    results[id] = { ...item, comment: item.comment || results[id]?.comment || "", offers };
  }
  return { ...current, ...incoming, comment: incoming.comment || current.comment || "", results };
}

export function duplicateSource(offers: Dict[], index: number, value: unknown): boolean {
  const source = typeof value === "string" ? value.trim() : "";
  return (
    !!source &&
    offers.some(
      (offer, i) =>
        i !== index &&
        typeof offer.source_reference === "string" &&
        offer.source_reference.trim() === source,
    )
  );
}

/** Presence is chosen once; the saved result follows the candidate supply methods. */
export function replyItem(lineId: string, choice: ReplyChoice) {
  if (choice.result === "NONE")
    return { line_id: lineId, result: "NONE", offers: [], comment: choice.comment || "" };
  const offers = choice.offers || [];
  if (
    choice.result !== "PRESENT" ||
    !offers.length ||
    offers.some((o) => !["AVAILABLE", "REWORK"].includes(String(o.kind)))
  )
    throw new Error("具備石料時，請填寫候選石料並選擇配石方式。");
  const kinds = new Set(offers.map((o) => o.kind));
  return {
    line_id: lineId,
    result: kinds.size > 1 ? "MIXED" : String(offers[0].kind),
    comment: choice.comment || "",
    offers: offers.map((o) =>
      o.kind === "REWORK"
        ? o
        : Object.fromEntries(
            Object.entries(o).filter(
              ([key]) =>
                !["input_quantity", "input_unit", "rework_plan", "target_specification"].includes(key),
            ),
          ),
    ),
  };
}
