export function defaultDispatchRooms(category?: string): string[] {
  if (category === "CRYSTAL") return ["HK", "PY", "GEM_FACTORY"];
  if (category === "SEMIPRECIOUS") return ["LF", "GEM_FACTORY", "PY"];
  if (["DIAMOND", "GEMSTONE", "PEARL"].includes(category || "")) return ["LF", "PY"];
  return [];
}
/** Preserve explicit selections, including empty ones; bulk replacement is explicit. */
export function syncDispatchRooms<T extends { category?: string; query_rooms?: unknown }>(
  items: T[],
  rooms: string[],
  replaceAll: boolean,
): T[] {
  return items.map((item) =>
    replaceAll
      ? { ...item, query_rooms: rooms.filter((r) => item.category !== "DIAMOND" || r !== "GEM_FACTORY") }
      : item.query_rooms === undefined || item.query_rooms === null
        ? { ...item, query_rooms: item.category ? defaultDispatchRooms(item.category) : [...rooms] }
        : item,
  );
}
