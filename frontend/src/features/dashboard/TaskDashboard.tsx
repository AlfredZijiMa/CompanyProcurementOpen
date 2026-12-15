import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "../workOrders/quantity";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button } from "../../components/ActionButton";
import { useCallback } from "react";
import { Alert, Card, Empty, Input, Select, Space, Table } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { ArrowRightOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../api/client";
import type { Envelope } from "../../types";
import { useLoad } from "../../hooks/useLoad";
import { useAuth } from "../auth/AuthProvider";
import { PageHeader } from "../../components/PageHeader";
import { stageContext, taskLink, workQueues } from "../workflow/workOrders";

interface Task {
  request_id: number;
  number: string;
  title: string;
  item_id: number;
  description: string;
  quantity: string;
  unit: string;
  stage: string;
}
export default function TaskDashboard() {
  const translateUi = useTranslation();

  const { user, can } = useAuth();
  const [params, setParams] = useSearchParams();
  const queue = params.get("queue") || "all";
  const query = params.get("q") || "";
  const loader = useCallback(async () => {
    const [summary, tasks] = await Promise.all([
      api.get<Envelope<{ request_count: number; stages: Record<string, number> }>>("/dashboard"),
      api.get<Envelope<{ items: Task[] }>>("/tasks"),
    ]);
    return {
      ...summary.data.data,
      tasks: tasks.data.data.items,
      refreshed: new Date().toLocaleTimeString("zh-TW", { hour12: false }),
    };
  }, []);
  const { data, loading, error, reload } = useLoad(loader);
  const tasks = data?.tasks || [];
  const activeQueue = workQueues.find((value) => value.key === queue);
  const filtered = tasks.filter(
    (task) =>
      (!activeQueue || (activeQueue.stages as readonly string[]).includes(task.stage)) &&
      `${task.number} ${task.title} ${task.description}`
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase()),
  );
  function filter(key: string, value: string) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value && value !== "all") next.set(key, value);
      else next.delete(key);
      next.delete("page");
      return next;
    });
  }
  const parsedPage = Number(params.get("page") || 1);
  const page =
    Number.isSafeInteger(parsedPage) && parsedPage > 0
      ? Math.min(parsedPage, Math.max(1, Math.ceil(filtered.length / 10)))
      : 1;
  const queueOptions = workQueues.map((value) => ({
    value: value.key,
    label: `${value.label}（${tasks.filter((task) => (value.stages as readonly string[]).includes(task.stage)).length}）`,
  }));
  return (
    <>
      <PageHeader
        title={translateUi("我的待办")}
        subtitle={translateUiText("{value0}，從需要你處理的石料任務開始。", {
          value0: user?.display_name,
        })}
        actions={
          <Space wrap>
            <Button icon={<ReloadOutlined />} onClick={() => void reload()} loading={loading}>
              <LocalizedText text={"刷新"} />
            </Button>
            {can("procurement.write") && (
              <Link to="/procurement/new" className="work-action-link primary">
                <PlusOutlined aria-hidden />
                <LocalizedText text={"建立需求工单"} />
              </Link>
            )}
          </Space>
        }
      />
      {error && (
        <Alert
          type="error"
          showIcon
          message={translateValue(error, translateUi)}
          action={
            <Button onClick={() => void reload()}>
              <LocalizedText text={"重试"} />
            </Button>
          }
        />
      )}
      <div className="work-metrics" aria-label={translateUi("工作摘要")}>
        <Card loading={loading}>
          <span className="metric-label">
            <LocalizedText text={"我可处理的任务"} />
          </span>
          <strong className="metric-number">{tasks.length}</strong>
          <span className="muted">
            <LocalizedText text={"按石料明细计算"} />
          </span>
        </Card>
        <Card loading={loading}>
          <span className="metric-label">
            <LocalizedText text={"涉及工单"} />
          </span>
          <strong className="metric-number">{new Set(tasks.map((task) => task.request_id)).size}</strong>
          <span className="muted">
            <LocalizedText text={"同一工单可能有多项任务"} />
          </span>
        </Card>
        <Card loading={loading}>
          <span className="metric-label">
            <LocalizedText text={"可查阅工单"} />
          </span>
          <strong className="metric-number">{data?.request_count ?? "—"}</strong>
          <Link to="/procurement">
            <LocalizedText text={"前往工单中心 "} />
            <ArrowRightOutlined aria-hidden />
          </Link>
        </Card>
      </div>
      <Card
        className="task-inbox"
        title={translateUi("待办伫列")}
        extra={
          <span className="muted">
            {data
              ? translateUiText("更新於 {value0}", { value0: data.refreshed })
              : translateUiText("讀取中")}
          </span>
        }
      >
        <div className="work-filters">
          <label className="filter-field">
            <span>
              <LocalizedText text={"搜寻任务"} />
            </span>
            <Input.Search
              key={query}
              defaultValue={query}
              placeholder={translateUi("工单编号、名称或石料")}
              aria-label={translateUi("搜寻任务")}
              allowClear
              onSearch={(value) => filter("q", value.trim())}
            />
          </label>
          <label className="filter-field">
            <span>
              <LocalizedText text={"处理阶段"} />
            </span>
            <Select
              aria-label={translateUi("处理阶段")}
              value={activeQueue?.key || "all"}
              onChange={(value) => filter("queue", value)}
              options={[
                {
                  value: "all",
                  label: translateUiText("全部任務（{value0}）", { value0: tasks.length }),
                },
                ...queueOptions,
              ]}
            />
          </label>
          {(query || activeQueue) && (
            <Button onClick={() => setParams({})}>
              <LocalizedText text={"清除筛选"} />
            </Button>
          )}
        </div>
        <p className="list-context" role="status">
          <LocalizedText text={"显示 "} />
          {filtered.length}
          <LocalizedText text={" 项可操作任务。需其他人接手或流程暂停的工单，请到工单中心查阅。"} />
        </p>
        <Table<Task>
          rowKey={(task) => `${task.request_id}-${task.item_id}`}
          loading={loading}
          dataSource={filtered}
          scroll={{ x: 760 }}
          pagination={{
            current: page,
            pageSize: 10,
            showSizeChanger: false,
            total: filtered.length,
            onChange: (value) =>
              setParams((previous) => {
                const next = new URLSearchParams(previous);
                next.set("page", String(value));
                return next;
              }),
          }}
          locale={{
            emptyText: (
              <Empty
                description={translateValue(
                  query || activeQueue ? "沒有符合篩選條件的待辦" : "目前沒有需要你處理的任務",
                  translateUi,
                )}
              >
                <Link to="/procurement">
                  <LocalizedText text={"查阅工单进度"} />
                </Link>
              </Empty>
            ),
          }}
          columns={[
            {
              title: translateUi("工单"),
              render: (_, task) => (
                <div className="cell-stack">
                  <Link to={taskLink(task.request_id, task.item_id)} className="request-title">
                    {task.title}
                  </Link>
                  <span className="cell-meta">{task.number}</span>
                </div>
              ),
            },
            {
              title: translateUi("石料任务"),
              render: (_, task) => (
                <div className="cell-stack">
                  <strong>{task.description}</strong>
                  <span className="cell-meta">
                    {formatStoneQuantity(task.quantity)} {task.unit}
                  </span>
                </div>
              ),
            },
            {
              title: translateUi("目前阶段／下一步"),
              render: (_, task) => {
                const context = stageContext(task.stage);
                return (
                  <div className="cell-stack">
                    <Tag color={context.color}>{context.label}</Tag>
                    <span className="cell-meta">{context.next}</span>
                  </div>
                );
              },
            },
            {
              title: translateUi("操作"),
              width: 160,
              render: (_, task) => (
                <Link
                  className="work-action-link"
                  to={taskLink(task.request_id, task.item_id)}
                  aria-label={translateValue(
                    translateUiText("處理 {value0} 的 {value1}", {
                      value0: task.number,
                      value1: task.description,
                    }),
                    translateUi,
                  )}
                >
                  <ArrowRightOutlined aria-hidden />
                  <LocalizedText text={"处理任务"} />
                </Link>
              ),
            },
          ]}
        />
      </Card>
      <div className="work-footnote">
        <strong>
          <LocalizedText text={"以工单串联完整业务"} />
        </strong>
        <p>
          <LocalizedText
            text={
              "查库与供料 → 询价与审批 → 收货与退石 → 核销与发票 → 香港确认。各项任务由具权限的人员接手，文件与历程保留在同一工单。"
            }
          />
        </p>
      </div>
    </>
  );
}
