import type { ReactNode } from "react";
import { useTranslation } from "../../i18n/LocalizedText";
import type { workAreaProgress } from "./workAreaProgress";

export default function WorkAreaTabLabel({
  title,
  progress,
  supplementCount = 0,
  supplierCount = 0,
}: {
  title: ReactNode;
  progress: ReturnType<typeof workAreaProgress>;
  supplementCount?: number;
  supplierCount?: number;
}) {
  const t = useTranslation();
  return (
    <span className="work-area-tab-label">
      <span className="work-area-tab-title">{title}</span>
      <span className="work-area-tab-meta">
        <span>
          {progress.reference ? t("步骤 {steps}", { steps: progress.reference }) : t("流程参考")}
        </span>
        <span className={`work-area-status work-area-status-${progress.state}`}>
          {t(
            { action: "当前可处理", complete: "已完成", waiting: "等待处理", view: "仅供查阅" }[
              progress.state
            ],
          )}
        </span>
        {progress.current && <span>{t("当前第 {step} 步", { step: progress.current })}</span>}
        {supplementCount > 0 && (
          <span>
            {t("累计批准 {rounds} 次 · 供应商 {count} 家", {
              rounds: supplementCount,
              count: supplierCount,
            })}
          </span>
        )}
      </span>
    </span>
  );
}
