import { translateUiText } from "../../i18n/LocalizedText";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button } from "../../components/ActionButton";
import { useCallback } from "react";
import { Alert, Card, Empty, Table, Input, Space, Select } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { PlusOutlined, ArrowRightOutlined, ReloadOutlined } from "@ant-design/icons";
import { Link, useSearchParams } from "react-router-dom";
import { procurementApi } from "../../api/resources";
import { useLoad } from "../../hooks/useLoad";
import { PageHeader } from "../../components/PageHeader";
import { useAuth } from "../auth/AuthProvider";
import { statuses } from "../../constants/domain";
import { modules } from "../workflow/domain";
import { deliveryTiming, stageContext, workQueues } from "../workflow/workOrders";

export default function RequestListPage({ stageGroup }: { stageGroup?: string }) {
  const translateUi = useTranslation();

  const [params, setParams] = useSearchParams();
  const parsedPage = Number(params.get("page") || 1);
  const page = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const search = params.get("q") || "";
  const requestedGroup = params.get("stage") || "";
  const group =
    stageGroup ||
    (workQueues.some((queue) => queue.key === requestedGroup) ? requestedGroup : undefined);
  const { can } = useAuth();
  const loader = useCallback(() => procurementApi.list(page, search, group), [page, search, group]);
  const { data, loading, error, reload } = useLoad(loader);
  function filter(key: string, value: string) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      next.delete("page");
      return next;
    });
  }
  return (
    <>
      <PageHeader
        title={translateValue(stageGroup ? modules[stageGroup].title : "工單中心", translateUi)}
        subtitle={
          stageGroup
            ? modules[stageGroup].subtitle
            : translateUiText("查閱需求、供料與外購進度；同一工單可包含多項石料任務。")
        }
        actions={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void reload()}>
              <LocalizedText text={"刷新"} />
            </Button>
            {can("procurement.write") && (
              <Link to="/work-orders/new" className="work-action-link primary">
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
      <Card>
        <div className="work-filters">
          <label className="filter-field">
            <span>
              <LocalizedText text={"搜寻工单"} />
            </span>
            <Input.Search
              key={search}
              defaultValue={search}
              placeholder={translateUi("工单编号、名称、生产单或石料")}
              aria-label={translateUi("搜寻工单")}
              allowClear
              onSearch={(value) => filter("q", value.trim())}
            />
          </label>
          {!stageGroup && (
            <label className="filter-field">
              <span>
                <LocalizedText text={"阶段伫列"} />
              </span>
              <Select
                aria-label={translateUi("阶段伫列")}
                value={group || ""}
                onChange={(value) => filter("stage", value)}
                options={[
                  { value: "", label: translateUi("全部工单") },
                  ...workQueues.map((queue) => ({ value: queue.key, label: queue.label })),
                ]}
              />
            </label>
          )}
          {(search || (!stageGroup && group)) && (
            <Button onClick={() => setParams({})}>
              <LocalizedText text={"清除筛选"} />
            </Button>
          )}
        </div>
        <p className="list-context" role="status">
          <LocalizedText text={"共 "} />
          {data?.total ?? "—"}
          <LocalizedText text={" 张工单 · 阶段标签按各石料任务汇总，并非整单批准结果。"} />
        </p>
        <Table
          rowKey="id"
          loading={loading}
          dataSource={data?.items}
          scroll={{ x: 920 }}
          locale={{ emptyText: <Empty description={translateUi("没有符合条件的工单")} /> }}
          pagination={{
            current: page,
            pageSize: 20,
            total: data?.total,
            showSizeChanger: false,
            onChange: (value) =>
              setParams((previous) => {
                const next = new URLSearchParams(previous);
                next.set("page", String(value));
                return next;
              }),
          }}
          columns={[
            {
              title: translateUi("工单／来源"),
              width: 270,
              render: (_, row) => (
                <div className="cell-stack">
                  <Link to={`/procurement/${row.id}`} className="request-title">
                    {row.title}
                  </Link>
                  <span className="cell-meta">{row.number}</span>
                  <span className="cell-meta">
                    <LocalizedText text={"生产单 · "} />
                    {row.production_order_reference || translateUiText("未補錄")}
                  </span>
                </div>
              ),
            },
            {
              title: translateUi("任务进度"),
              render: (_, row) => (
                <div className="cell-stack">
                  <span className="cell-meta">
                    {row.items.length}
                    <LocalizedText text={" 项石料 · "} />
                    {row.workflow_stages.filter((stage) => stage === "COMPLETED").length}
                    <LocalizedText text={" 项完成"} />
                  </span>
                  <Space wrap>
                    {[...new Set(row.workflow_stages)].map((stage) => {
                      const context = stageContext(stage);
                      return (
                        <Tag color={context.color} key={stage}>
                          {context.label}
                        </Tag>
                      );
                    })}
                  </Space>
                </div>
              ),
            },
            {
              title: translateUi("工单状态"),
              width: 110,
              dataIndex: "status",
              render: (value: string) => <Tag>{statuses[value] || translateUiText("待確認")}</Tag>,
            },
            {
              title: translateUi("要求交期"),
              width: 160,
              render: (_, row) => {
                const timing = deliveryTiming(row.required_delivery_date, row.status);
                return (
                  <span className={timing.overdue ? "text-danger" : "cell-meta"}>{timing.label}</span>
                );
              },
            },
            {
              title: translateUi("操作"),
              width: 100,
              render: (_, row) => (
                <Link
                  to={`/procurement/${row.id}`}
                  aria-label={translateValue(
                    translateUiText("開啟工單 {value0}", { value0: row.number }),
                    translateUi,
                  )}
                >
                  <LocalizedText text={"开启工单 "} />
                  <ArrowRightOutlined aria-hidden />
                </Link>
              ),
            },
          ]}
        />
      </Card>
    </>
  );
}
