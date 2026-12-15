import { afterEach, describe, expect, it, vi } from "vitest";
import { publishWorkOrderUpdate, subscribeWorkOrderUpdates } from "./workOrderUpdates";

afterEach(() => vi.unstubAllGlobals());
function setup() {
  vi.stubGlobal("window", new EventTarget());
  const setItem = vi.fn();
  vi.stubGlobal("localStorage", { setItem });
  return setItem;
}
describe("工單快照即時重新載入", () => {
  it("只通知相同工單；通知不含工單資料，取消訂閱後不更新", () => {
    const setItem = setup();
    const refresh = vi.fn();
    const stop = subscribeWorkOrderUpdates("mine", refresh);
    publishWorkOrderUpdate("other");
    expect(refresh).not.toHaveBeenCalled();
    publishWorkOrderUpdate("mine");
    expect(refresh).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(setItem.mock.calls.at(-1)![1]);
    expect(Object.keys(payload).sort()).toEqual(["id", "nonce"]);
    stop();
    publishWorkOrderUpdate("mine");
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it("接收其他分頁的失效通知，忽略錯誤及其他工單；不依賴儲存可用", () => {
    setup();
    const refresh = vi.fn();
    const stop = subscribeWorkOrderUpdates("mine", refresh);
    const storage = (newValue: string) => {
      const event = new Event("storage");
      Object.assign(event, { key: "facet-work-order-update", newValue });
      window.dispatchEvent(event);
    };
    storage("broken");
    storage('{"id":"other"}');
    expect(refresh).not.toHaveBeenCalled();
    storage('{"id":"mine"}');
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.stubGlobal("localStorage", {
      setItem: () => {
        throw Error("blocked");
      },
    });
    expect(() => publishWorkOrderUpdate("mine")).not.toThrow();
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
  });
});
