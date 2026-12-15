/** Invalidation only: no form contents, user names, or authority in storage. */
const storageKey = "facet-work-order-update";
export function publishWorkOrderUpdate(id: string) {
  window.dispatchEvent(new CustomEvent("work-document-saved", { detail: id }));
  try {
    localStorage.setItem(storageKey, JSON.stringify({ id, nonce: crypto.randomUUID() }));
  } catch {
    /* Storage may be unavailable; focus/polling remain available. */
  }
}
export function subscribeWorkOrderUpdates(id: string, refresh: () => void) {
  const local = (event: Event) => {
    if ((event as CustomEvent<string>).detail === id) refresh();
  };
  const remote = (event: StorageEvent) => {
    if (event.key !== storageKey || !event.newValue) return;
    try {
      if (JSON.parse(event.newValue).id === id) refresh();
    } catch {
      /* Ignore malformed notifications. */
    }
  };
  window.addEventListener("work-document-saved", local);
  window.addEventListener("storage", remote);
  return () => {
    window.removeEventListener("work-document-saved", local);
    window.removeEventListener("storage", remote);
  };
}
