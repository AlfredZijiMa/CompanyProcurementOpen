import { describe, it, expect } from "vitest";
import { syncDispatchRooms, defaultDispatchRooms } from "./dispatchRooms";
describe("work-order dispatch rooms", () => {
  it("uses category defaults and preserves manual selections", () => {
    expect(defaultDispatchRooms("DIAMOND")).toEqual(["LF", "PY"]);
    expect(defaultDispatchRooms("GEMSTONE")).toEqual(["LF", "PY"]);
    expect(defaultDispatchRooms("PEARL")).toEqual(["LF", "PY"]);
    expect(defaultDispatchRooms("SEMIPRECIOUS")).toEqual(["LF", "GEM_FACTORY", "PY"]);
    expect(defaultDispatchRooms("CRYSTAL")).toEqual(["HK", "PY", "GEM_FACTORY"]);
    expect(defaultDispatchRooms("OTHER")).toEqual([]);
    expect(
      syncDispatchRooms(
        [{ category: "CRYSTAL" }, { category: "PEARL", query_rooms: ["HK"] }],
        ["LF"],
        false,
      ),
    ).toEqual([
      { category: "CRYSTAL", query_rooms: ["HK", "PY", "GEM_FACTORY"] },
      { category: "PEARL", query_rooms: ["HK"] },
    ]);
    expect(
      syncDispatchRooms([{ category: "DIAMOND", query_rooms: [] }], ["LF", "GEM_FACTORY", "PY"], true)[0]
        .query_rooms,
    ).toEqual(["LF", "PY"]);
  });
  it("preserves saved individual choices and intentional empty selections on hydration", () => {
    const items = [
      { id: "custom", query_rooms: ["HK"] },
      { id: "empty", query_rooms: [] },
      { id: "new" },
    ];
    expect(syncDispatchRooms(items, ["PY"], false).map((x) => x.query_rooms)).toEqual([
      ["HK"],
      [],
      ["PY"],
    ]);
  });
  it("header change replaces every stone, even custom choices, without changing other data", () => {
    const items = [
      { id: "a", quantity: 3, query_rooms: ["HK"] },
      { id: "b", quantity: 2, query_rooms: ["PY"] },
    ];
    const result = syncDispatchRooms(items, ["LF", "PY"], true);
    expect(result).toEqual([
      { id: "a", quantity: 3, query_rooms: ["LF", "PY"] },
      { id: "b", quantity: 2, query_rooms: ["LF", "PY"] },
    ]);
    result[0].query_rooms = ["HK"];
    expect(result[1].query_rooms).toEqual(["LF", "PY"]);
    expect(items[0].query_rooms).toEqual(["HK"]);
    expect(syncDispatchRooms(result, [], true).map((x) => x.query_rooms)).toEqual([[], []]);
    expect(syncDispatchRooms(result, ["PY"], true).map((x) => x.query_rooms)).toEqual([["PY"], ["PY"]]);
  });
});
