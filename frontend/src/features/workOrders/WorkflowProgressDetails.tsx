import SupplementHistory, { type SupplementHistoryItem } from "./SupplementHistory";
import { DetailsCollapse, DetailsSummary } from "../../components/DetailsDisclosure";
import { workflowPhaseGroups } from "./workflowPhaseGroups";
import { Progress, Steps } from "antd";
import { LocalizedText, useTranslation } from "../../i18n/LocalizedText";
import type { WorkflowProgress } from "./ExternalApplication";
import type { NodeEntry } from "./workflowNodeDetails";
import { Button } from "../../components/ActionButton";

export default function WorkflowProgressDetails({
  progress,
  fallback,
  detail,
  completed = false,
  supplementHistory,
  nodeDetails,
  onRemind,
  onRelease,
  busy = false,
}: {
  progress?: WorkflowProgress;
  fallback: string;
  detail: string;
  completed?: boolean;
  supplementHistory?: SupplementHistoryItem[];
  nodeDetails?: NodeEntry[][];
  onRemind?: (entry: NodeEntry) => void;
  onRelease?: (room: string) => void;
  busy?: boolean;
}) {
  const t = useTranslation();
  const nodes = progress?.nodes || [];
  const current = Math.max(0, Math.min(nodes.length - 1, progress?.current ?? 0));
  const groups = workflowPhaseGroups(nodes);
  const activeGroup = groups.findIndex((group) => group.indices.includes(current));
  return (
    <>
      <div className="workflow-current-highlight" role="status">
        <span>
          <strong>{t("目前节点：")}</strong>
          <LocalizedText text={nodes[current] || fallback} />
        </span>
        {nodes.length > 0 && (
          <strong>
            {activeGroup + 1}/{groups.length}
          </strong>
        )}
      </div>
      <Progress percent={progress?.percent ?? 0} showInfo={false} />
      <p className="workflow-progress-detail">{progress?.detail || detail}</p>
      {nodes.length > 0 && (
        <DetailsCollapse
          className="purchase-mobile-flow"
          defaultActiveKey={["flow"]}
          ghost
          size="small"
          items={[
            {
              key: "flow",
              label: t("查看完整流程（{value0} 個階段）", { value0: groups.length }),
              children: (
                <Steps
                  direction="vertical"
                  size="small"
                  current={completed ? groups.length : activeGroup}
                  items={groups.map(({ title, indices }, index) => {
                    const entries = indices.flatMap((i) => nodeDetails?.[i] || []),
                      pending = !completed && entries.some((e) => e.action);
                    return {
                      status: pending ? "process" : undefined,
                      title: (
                        <span className="workflow-numbered-step">
                          <strong>{index + 1}.</strong> <LocalizedText text={title} />
                        </span>
                      ),
                      description: (
                        <>
                          <span>
                            {t(
                              pending
                                ? "等待处理"
                                : completed || index < activeGroup
                                  ? "已完成"
                                  : index === activeGroup
                                    ? "当前步骤"
                                    : "尚未进行",
                            )}
                          </span>
                          {nodeDetails && (
                            <details
                              className="workflow-node-details"
                              open={(!completed && index === activeGroup) || pending}
                            >
                              <DetailsSummary>
                                {t("负责人")}：
                                {[...new Set(entries.map((e) => e.name))].join("、") || t("尚未指派")}
                              </DetailsSummary>
                              {indices.some((i) => nodes[i] === "正式購買／送貨") && (
                                <SupplementHistory items={supplementHistory} />
                              )}
                              {indices.map((i) => (
                                <div key={i}>
                                  <strong>
                                    <LocalizedText text={nodes[i]} />
                                  </strong>
                                  {nodeDetails[i]?.map((e) => (
                                    <div className="workflow-node-entry" key={e.id}>
                                      <div>
                                        <strong>{e.name}</strong>
                                        {e.detail && (
                                          <p>
                                            <LocalizedText text={e.detail} />
                                          </p>
                                        )}
                                      </div>
                                      {e.action && onRemind && (
                                        <Button size="small" loading={busy} onClick={() => onRemind(e)}>
                                          {t("催办")}
                                        </Button>
                                      )}
                                      {e.releaseRoom && onRelease && (
                                        <Button
                                          size="small"
                                          disabled={busy}
                                          onClick={() => onRelease(e.releaseRoom!)}
                                        >
                                          {t("管理解除认领")}
                                        </Button>
                                      )}
                                    </div>
                                  ))}
                                  {!nodeDetails[i]?.length && <p>{t("此节点尚未产生具体处理记录")}</p>}
                                </div>
                              ))}
                            </details>
                          )}
                        </>
                      ),
                    };
                  })}
                />
              ),
            },
          ]}
        />
      )}
    </>
  );
}
