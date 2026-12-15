import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Select, Space } from "antd";
import { useTranslation } from "../../i18n/LocalizedText";

/** Mirrors the table's native scroll area; links and controls never initiate dragging. */
export default function PoolViewport({
  children,
  enabled = true,
}: {
  children: ReactNode;
  enabled?: boolean;
}) {
  const t = useTranslation();
  const root = useRef<HTMLDivElement>(null),
    top = useRef<HTMLDivElement>(null),
    spacer = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(100);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!enabled || !root.current || !top.current || !spacer.current) return;
    const host = root.current,
      bar = top.current,
      width = spacer.current;
    let content: HTMLElement | null = null;
    let start: {
      x: number;
      y: number;
      left: number;
      top: number;
      vertical: HTMLElement;
      verticalScale: number;
      id: number;
      target: HTMLElement;
      scale: number;
    } | null = null;
    let moved = false,
      suppressClick = false;
    let hoveredCell: HTMLElement | null = null;
    // Test actual text rectangles, not the entire block containing the text.
    const overText = (e: PointerEvent) => {
      const cell = (e.target as HTMLElement).closest<HTMLElement>(".ant-table-cell");
      if (!cell) return false;
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        range.selectNodeContents(node);
        if (
          [...range.getClientRects()].some(
            (r) =>
              e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom,
          )
        )
          return true;
      }
      return false;
    };
    const hover = (e: PointerEvent) => {
      const cell = (e.target as HTMLElement).closest<HTMLElement>(".ant-table-cell");
      if (hoveredCell !== cell) hoveredCell?.classList.remove("pool-text-hover");
      hoveredCell = cell;
      cell?.classList.toggle("pool-text-hover", overText(e));
    };
    const factor = () => zoom / 100;
    const fromTable = () => {
      if (content) bar.scrollLeft = content.scrollLeft * factor();
    };
    const fromTop = () => {
      if (content && Math.abs(content.scrollLeft - bar.scrollLeft / factor()) > 1)
        content.scrollLeft = bar.scrollLeft / factor();
    };
    const size = () => {
      const next = host.querySelector<HTMLElement>(".ant-table-content, .ant-table-body");
      if (next !== content) {
        content?.removeEventListener("scroll", fromTable);
        content = next;
        content?.addEventListener("scroll", fromTable, { passive: true });
        if (content) {
          resize.observe(content);
          const table = content.querySelector("table");
          if (table) resize.observe(table);
        }
      }
      if (content) {
        width.style.width = `${content.scrollWidth * factor()}px`;
        bar.hidden = content.scrollWidth <= content.clientWidth + 1;
        fromTable();
      }
    };
    const resize = new ResizeObserver(size);
    resize.observe(host);
    const mutations = new MutationObserver(size);
    mutations.observe(host, { childList: true, subtree: true });
    const down = (e: PointerEvent) => {
      suppressClick = false;
      const target = e.target as HTMLElement;
      if (
        e.pointerType !== "mouse" ||
        e.button !== 0 ||
        !content ||
        !target.closest(".ant-table-cell") ||
        target.closest(
          'a,button,input,select,textarea,label,summary,details,[role="button"],[role="checkbox"],[contenteditable="true"]',
        )
      )
        return;
      if (overText(e)) return;
      // Vertical scrolling belongs to the nearest scrollable ancestor, usually the page.
      let vertical = content;
      while (
        vertical.parentElement &&
        !(
          vertical.scrollHeight > vertical.clientHeight + 1 &&
          /auto|scroll/.test(getComputedStyle(vertical).overflowY)
        )
      )
        vertical = vertical.parentElement;
      if (!vertical.parentElement) vertical = document.scrollingElement as HTMLElement;
      let verticalScale = 1;
      for (let node: HTMLElement | null = vertical; node; node = node.parentElement)
        verticalScale *= Number(getComputedStyle(node).zoom) || 1;
      start = {
        x: e.clientX,
        y: e.clientY,
        left: content.scrollLeft,
        top: vertical.scrollTop,
        vertical,
        verticalScale,
        id: e.pointerId,
        target,
        scale: factor(),
      };
      moved = false;
    };
    const move = (e: PointerEvent) => {
      if (!start) {
        hover(e);
        return;
      }
      if (!start || !content) return;
      const dx = e.clientX - start.x,
        dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) {
        moved = true;
        setDragging(true);
        start.target.setPointerCapture(e.pointerId);
        window.getSelection()?.removeAllRanges();
      }
      e.preventDefault();
      content.scrollLeft = start.left - dx / start.scale;
      start.vertical.scrollTop = start.top - dy / start.verticalScale;
    };
    const end = () => {
      if (start) {
        suppressClick = moved;
        if (start.target.hasPointerCapture(start.id)) start.target.releasePointerCapture(start.id);
      }
      start = null;
      moved = false;
      setDragging(false);
    };
    const click = (e: MouseEvent) => {
      if (suppressClick) {
        e.preventDefault();
        e.stopPropagation();
        suppressClick = false;
      }
    };
    bar.addEventListener("scroll", fromTop, { passive: true });
    host.addEventListener("pointerdown", down);
    host.addEventListener("click", click, true);
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    size();
    return () => {
      end();
      hoveredCell?.classList.remove("pool-text-hover");
      resize.disconnect();
      mutations.disconnect();
      content?.removeEventListener("scroll", fromTable);
      bar.removeEventListener("scroll", fromTop);
      host.removeEventListener("pointerdown", down);
      host.removeEventListener("click", click, true);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
    };
  }, [enabled, zoom]);
  if (!enabled) return <>{children}</>;
  return (
    <div className="pool-viewport">
      <div className="pool-view-tools">
        <span className="cell-meta">{t("文字可選取及複製；按住表格空白處上下左右拖曳。")}</span>
        <Space>
          <label htmlFor="pool-zoom">{t("表格縮放")}</label>
          <Select
            id="pool-zoom"
            value={zoom}
            onChange={setZoom}
            options={[75, 85, 100, 115, 125].map((value) => ({ value, label: `${value}%` }))}
          />
          <Button disabled={zoom === 100} onClick={() => setZoom(100)}>
            {t("重設")}
          </Button>
        </Space>
      </div>
      <div
        ref={top}
        className="pool-top-scroll"
        tabIndex={0}
        role="region"
        aria-label={t("工單表格水平滾動")}
      >
        <div ref={spacer} />
      </div>
      <div
        ref={root}
        className={`pool-pan-area${dragging ? " is-dragging" : ""}`}
        style={{ zoom: zoom / 100 }}
      >
        {children}
      </div>
    </div>
  );
}
