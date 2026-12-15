import { Drawer, Tooltip } from "antd";
import type { ReactNode } from "react";
import { useTranslation } from "../../i18n/LocalizedText";
import { AimOutlined, DoubleLeftOutlined, DoubleRightOutlined } from "@ant-design/icons";
import { Button } from "../../components/ActionButton";

export function alignOperation(section: HTMLElement) {
  const workspace = section.closest(".task-first-workspace");
  const header = workspace?.querySelector(
    window.matchMedia("(max-width: 767px)").matches ? ".work-context-entry" : ".page-heading",
  );
  const offset =
    header && getComputedStyle(header).position === "sticky" ? header.getBoundingClientRect().height : 0;
  section.style.scrollMarginTop = `${offset + 12}px`;
  section.focus({ preventScroll: true });
}

export function WorkOrderContextButton({
  open,
  onClick,
  canRemind = false,
  showOperation = false,
}: {
  open: boolean;
  onClick: () => void;
  canRemind?: boolean;
  showOperation?: boolean;
}) {
  const t = useTranslation();
  function jumpToOperation() {
    const section = document.getElementById("current-order-operation");
    if (!section) return;
    alignOperation(section);
    section.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }
  return (
    <div className="work-context-entry">
      {showOperation && (
        <Tooltip title={t("前往處理區")} placement="left" trigger={["hover", "focus"]}>
          <Button
            type="text"
            size="small"
            className="work-context-jump"
            icon={<AimOutlined />}
            aria-label={t("前往處理區")}
            aria-controls="current-order-operation"
            onClick={jumpToOperation}
          />
        </Tooltip>
      )}
      <Button
        className="work-context-floating"
        icon={open ? <DoubleRightOutlined /> : <DoubleLeftOutlined />}
        title={t("工单资料与进度")}
        aria-expanded={open}
        aria-controls="work-order-context"
        onClick={onClick}
      >
        {t("工单资料与进度")}
      </Button>
      {canRemind && !open && (
        <Button className="work-context-reminder-hint" onClick={onClick}>
          {t("可催办")}
        </Button>
      )}
    </div>
  );
}

export default function WorkOrderContextDrawer({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useTranslation();
  return (
    <Drawer
      title={t("工单资料与进度")}
      placement="right"
      open={open}
      onClose={onClose}
      width="min(600px, 100vw)"
      className="work-order-context-drawer"
    >
      <aside
        id="work-order-context"
        className="task-workspace-context"
        aria-label={t("工单需求与交接进度")}
      >
        {children}
      </aside>
    </Drawer>
  );
}
