import InboxSummary from "./InboxSummary";
import { DetailsSummary } from "../../components/DetailsDisclosure";
import { useLocation as useEntryLocation } from "react-router-dom";
import { translateUiText } from "../../i18n/LocalizedText";
import PoReference from "./PoReference";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { isQuickApprover } from "./bossApproval";
import { Button } from "../../components/ActionButton";
import { useCallback, useEffect, useState } from "react";
import { Alert, Card, Empty, Input, Result, Select, Space, Table } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { ReloadOutlined } from "@ant-design/icons";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { PageHeader } from "../../components/PageHeader";
import { errorMessage } from "../../api/client";
import { useMetadata } from "./WorkMetadata";
import { get, label } from "./domain";
import type { Dict } from "./domain";
import { groupTasks, inboxTaskSections, type TaskOrderGroup } from "./groupTasks";
import TaskOperation from "./TaskOperation";
import WorkPoolLink from "./WorkPoolLink";
import DocumentAccess from "./DocumentAccess";
import { processingUrl } from "./documentNavigation";

export default function TaskInbox({ monitor = false }: { monitor?: boolean }) {
  const translateUi = useTranslation();
  const entryLocation = useEntryLocation();

  const { meta, error: metaError } = useMetadata();
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState<Dict[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const category = params.get("category") || "",
    search = params.get("search") || "",
    actor = params.get("actor") || "";
  const load = useCallback(async () => {
    if (!meta || (monitor && !meta.is_admin)) return;
    setBusy(true);
    try {
      const data = await get<{ items: Dict[] }>(`/work-tasks?scope=${monitor ? "all" : "mine"}`);
      setItems(data.items);
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, [meta, monitor]);
  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener("focus", refresh);
    window.addEventListener("notifications-updated", refresh);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 30000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("notifications-updated", refresh);
    };
  }, [load]);
  const change = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    setParams(next);
  };
  const matches = (r: Dict, id: string) =>
    id === "other"
      ? !(r.workspace_ids as string[] | undefined)?.length
      : (r.workspace_ids as string[] | undefined)?.includes(id);
  const visible = items.filter(
    (r) =>
      (!category || matches(r, category)) &&
      (!actor || String(r.user_id) === actor) &&
      (!search ||
        [
          r.source_reference,
          r.number,
          r.title,
          r.label,
          ...((r.task_items as Dict[]) || []).map((i) => i.stone_type),
        ]
          .join(" ")
          .toLowerCase()
          .includes(search.toLowerCase())),
  );
  const grouped = groupTasks(visible),
    allGrouped = groupTasks(items);
  const taskList = (group: TaskOrderGroup) => {
    const { other, batches, longestWait } = inboxTaskSections(group.tasks);
    const receiptDetails = batches.map((batch) => (
      <div key={String(batch.target_id)} className="cell-stack">
        <TaskOperation
          task={{
            ...batch,
            label: [
              ...(batch.packet_number ? [translateUi("采购子单 {n}", { n: batch.packet_number })] : []),
              translateUi("送貨批次 {n}", { n: batch.batch_number }),
              translateUi("送货单号") + " " + String(batch.delivery_number || "—"),
              translateUi("收货石房") + " " + label(batch.room),
            ].join(" · "),
          }}
        />
        {monitor && <span className="muted">{String(batch.assignee)}</span>}
      </div>
    ));
    const summary = translateUi("待石房验收 · {count} 批｜最长等待 {days} 天", {
      count: batches.length,
      days: longestWait,
    });
    return (
      <ul className="task-inbox-actions">
        {other.map((task) => (
          <li key={String(task.id)}>
            <div>
              <TaskOperation task={task} />
              <div className="muted">
                {[
                  ...((task.rooms as string[]) || []).map(label),
                  ...(monitor ? (task.assignees as string[]) || [] : []),
                ].map((text) => (
                  <span key={text}>{text} · </span>
                ))}
                {translateUi("等待 {days} 天", { days: String(task.waiting_days) })}{" "}
                {task.overdue === true && <Tag color="volcano">{translateUi("达提醒门槛")}</Tag>}
              </div>
            </div>
          </li>
        ))}
        {batches.length > 0 && (
          <li>
            {batches.length === 1 ? (
              <div>
                <strong>{summary}</strong>
                {receiptDetails}
              </div>
            ) : (
              <details className="task-receipt-batches">
                <DetailsSummary>{summary}</DetailsSummary>
                {receiptDetails}
              </details>
            )}
          </li>
        )}
      </ul>
    );
  };
  const unknown = items.filter((r) => matches(r, "other")).length;
  const invalid =
    !!meta && !!category && category !== "other" && !meta.workspaces.some((w) => w.id === category);
  if (!monitor && isQuickApprover(meta)) return <Navigate to="/approvals" replace />;
  if (meta && monitor && !meta.is_admin)
    return <Result status="403" title={translateUi("仅管理员可使用业务监控")} />;
  return (
    <>
      <PageHeader
        title={translateValue(monitor ? "業務監控" : "我的待辦", translateUi)}
        subtitle={
          monitor
            ? translateUiText("查閱各人員未完成的作業；業務確認仍由被指派的人員完成。")
            : translateUi("查看分派给你的任务，打开工单继续处理。")
        }
        actions={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={busy} onClick={() => void load()}>
              <LocalizedText text={"刷新"} />
            </Button>
            <WorkPoolLink />
          </Space>
        }
      />
      {meta && !metaError && !error && (
        <InboxSummary
          items={items}
          orderCount={allGrouped.length}
          meta={meta}
          monitor={monitor}
          busy={busy}
        />
      )}
      {(error || metaError) && <Alert type="error" showIcon message={error || metaError} />}
      {monitor && (
        <Alert
          className="section-card"
          type="info"
          showIcon
          message={translateUi("管理查阅，不代签或认领他人的业务任务")}
        />
      )}
      <Card className="section-card inbox-card">
        <Space wrap className="section-card task-inbox-filters">
          <Select
            aria-label={translateUi("待办分类")}
            value={category}
            style={{ width: 260, maxWidth: "100%" }}
            onChange={(v) => change("category", v)}
            options={[
              {
                value: "",
                label: translateUi("{category}（{count}）", {
                  category: translateUi("全部待办"),
                  count: allGrouped.length,
                }),
              },
              ...(meta?.workspaces || []).map((w) => ({
                value: w.id,
                label: translateUi("{category}（{count}）", {
                  category: translateUi(w.label),
                  count: groupTasks(items.filter((r) => matches(r, w.id))).length,
                }),
              })),
              ...(unknown
                ? [
                    {
                      value: "other",
                      label: translateUi("{category}（{count}）", {
                        category: translateUi("其他待办"),
                        count: groupTasks(items.filter((r) => matches(r, "other"))).length,
                      }),
                    },
                  ]
                : []),
            ]}
          />
          <Input.Search
            id="task-inbox-search"
            aria-label={translateUi("搜寻待办")}
            placeholder={translateUi("PO、工单号、需求或石料")}
            key={search}
            defaultValue={search}
            allowClear
            onSearch={(v) => change("search", v)}
          />
          {monitor && (
            <Select
              aria-label={translateUi("处理人员")}
              value={actor || undefined}
              allowClear
              placeholder={translateUi("全部人员")}
              style={{ minWidth: 180 }}
              onChange={(v) => change("actor", v || "")}
              options={[
                ...new Map(
                  items.map((r) => [
                    String(r.user_id),
                    { value: String(r.user_id), label: String(r.assignee) },
                  ]),
                ).values(),
              ]}
            />
          )}
          {(category || search || actor) && (
            <Button onClick={() => setParams({})}>
              <LocalizedText text={"清除筛选"} />
            </Button>
          )}
        </Space>
        {invalid ? (
          <Alert
            type="warning"
            message={translateUi("此分类不属于你的职责，请清除筛选或选择已授权分类。")}
          />
        ) : (
          <>
            <p className="muted inbox-caption">
              {translateUi(
                "显示 {shown}／{total} 张工单，共 {actions} 项待办；同一工单的事项合并列出，查看不会清除待办。",
                { shown: grouped.length, total: allGrouped.length, actions: visible.length },
              )}
            </p>
            <Table
              className="task-inbox-desktop"
              rowKey="id"
              loading={busy}
              dataSource={grouped}
              scroll={{ x: 700 }}
              pagination={{ pageSize: 20, showSizeChanger: false }}
              locale={{
                emptyText: (
                  <Empty
                    description={translateValue(
                      category || search || actor
                        ? "沒有符合篩選條件的待辦，請調整或清除篩選。"
                        : "目前沒有待辦；已完成及追蹤中的工單可到我的工單查閱。",
                      translateUi,
                    )}
                  />
                ),
              }}
              columns={[
                {
                  title: translateUi("工单"),
                  width: 260,
                  render: (_, r) => (
                    <div className="cell-stack">
                      <Link
                        state={{ workOrderFrom: entryLocation.pathname + entryLocation.search }}
                        to={processingUrl(r.id)}
                      >
                        <PoReference value={r.source_reference} />
                      </Link>
                      <Link
                        state={{ workOrderFrom: entryLocation.pathname + entryLocation.search }}
                        to={processingUrl(r.id)}
                      >
                        {r.number}
                      </Link>
                      <span>{r.title}</span>
                      <Tag>{translateUi("{count} 项待办", { count: r.tasks.length })}</Tag>
                    </div>
                  ),
                },
                { title: translateUi("需要处理／对应石料"), render: (_, r) => taskList(r) },
                {
                  title: translateUi("操作"),
                  width: 200,
                  render: (_, r) => (
                    <Space direction="vertical">
                      <Link
                        state={{ workOrderFrom: entryLocation.pathname + entryLocation.search }}
                        className="work-action-link primary"
                        to={processingUrl(r.id)}
                      >
                        {translateUi(monitor ? "查看作業" : "開始處理")}
                      </Link>
                      <DocumentAccess id={r.id} />
                    </Space>
                  ),
                },
              ]}
            />
          </>
        )}
        <div className="task-inbox-mobile" aria-busy={busy}>
          {!invalid &&
            grouped.map((group) => (
              <article className="task-inbox-mobile-card" key={group.id}>
                <Link
                  state={{ workOrderFrom: entryLocation.pathname + entryLocation.search }}
                  to={processingUrl(group.id)}
                >
                  <PoReference value={group.source_reference} />
                </Link>
                <div>
                  <Link
                    state={{ workOrderFrom: entryLocation.pathname + entryLocation.search }}
                    to={processingUrl(group.id)}
                  >
                    <strong>{group.number}</strong>
                  </Link>
                </div>
                <p>{group.title}</p>
                {taskList(group)}
                <Space wrap>
                  <Link
                    state={{ workOrderFrom: entryLocation.pathname + entryLocation.search }}
                    className="work-action-link primary"
                    to={processingUrl(group.id)}
                  >
                    {translateUi(monitor ? "查看作業" : "開始處理")}
                  </Link>
                  <DocumentAccess id={group.id} />
                </Space>
              </article>
            ))}
          {!invalid && !visible.length && (
            <Empty
              description={translateValue(
                busy ? "正在載入待辦" : "沒有待辦；可調整篩選或到我的工單查閱。",
                translateUi,
              )}
            />
          )}
        </div>
      </Card>
    </>
  );
}
