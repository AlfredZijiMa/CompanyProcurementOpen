/** Print the visible saved snapshot in an isolated document, without the editing page or drawer chrome. */
export async function printDocumentPreview(content: HTMLElement): Promise<void> {
  document.querySelector("iframe[data-work-order-print]")?.remove();
  const frame = document.createElement("iframe");
  frame.dataset.workOrderPrint = "true";
  frame.title = "Print work order";
  Object.assign(frame.style, {
    position: "fixed",
    left: "-10000px",
    top: "0",
    width: "1200px",
    height: "900px",
    border: "0",
  });
  document.body.appendChild(frame);
  const target = frame.contentDocument!,
    win = frame.contentWindow!;
  target.open();
  target.write(
    '<!doctype html><html><head></head><body class="document-layout"><main class="document-main"><div class="static-order-paper"></div></main></body></html>',
  );
  target.close();
  target.documentElement.lang = document.documentElement.lang;
  target.title = document.title;
  const ready: Promise<void>[] = [];
  document.querySelectorAll('style,link[rel="stylesheet"]').forEach((node) => {
    const copy = node.cloneNode(true) as HTMLElement;
    if (copy instanceof HTMLLinkElement)
      ready.push(
        new Promise((resolve, reject) => {
          copy.onload = () => resolve();
          copy.onerror = () => reject(new Error("Print styles could not load"));
        }),
      );
    target.head.appendChild(copy);
  });
  target.querySelector(".static-order-paper")!.appendChild(content.cloneNode(true));
  try {
    await Promise.all(ready);
    await target.fonts.ready;
    await Promise.all(Array.from(target.images).map((img) => img.decode().catch(() => undefined)));
    win.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 0), { once: true });
    win.focus();
    win.print();
  } catch (error) {
    frame.remove();
    throw error;
  }
}
