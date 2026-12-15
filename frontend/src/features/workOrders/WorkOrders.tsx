import { OrderCards } from "./OrderCards";
import { DetailsTable } from "../../components/DetailsTable";
import { DetailsCollapse, DetailsSummary } from "../../components/DetailsDisclosure";
import OperationDateInput from "../../components/OperationDateInput";
import { useLocation as useEntryLocation } from "react-router-dom";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "./quantity";
import { stoneUnitOptions } from "./quantity";
import Input from "../../components/DateInput";
import PoReference from "./PoReference";
import QuantityInput from "./QuantityInput";
import phases from "../../../../backend/app/workflow_phases.json";
import PoolViewport from "./PoolViewport";
import { poolColumns } from "./PoolColumns";
import PoolFilters, { type PoolOptions, poolKeys } from "./PoolFilters";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import DocumentAccess from "./DocumentAccess";
import { isQuickApprover, approvalDocuments } from "./bossApproval";
import { Button, actionConfirmation } from "../../components/ActionButton";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  App,
  Grid,
  Card,
  Checkbox,
  Descriptions,
  Empty,
  Form,
  InputNumber,
  Radio,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Typography,
} from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import {
  FilterOutlined,
  DeleteOutlined,
  DownloadOutlined,
  FolderOpenOutlined,
  InboxOutlined,
  PlusOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, errorMessage } from "../../api/client";
import { subscribeWorkOrderUpdates } from "../../api/workOrderUpdates";
import type { Envelope } from "../../types";
import { PageHeader } from "../../components/PageHeader";
import { confirmDiscardChanges, useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { get, label, display, fieldLabels, referenceOptions, newKey } from "./domain";
import type { Dict, Order, Metadata, Task, Field, Row, WorkFile } from "./domain";
import Assignment from "./Assignment";
import PrintSummary from "./PrintSummary";
import Choices from "./Choices";
import { WorkOverview } from "./Workspace";
import { showInquiryCreate, visibleSections } from "./navigation";
import { InquiryDetail } from "./Inquiry";
import type { InquiryOrder } from "./Inquiry";
import Status from "./Status";
import WorkPoolLink from "./WorkPoolLink";
import TaskOperation from "./TaskOperation";
import { canProcessInquiry, documentUrl } from "./documentNavigation";
import OrderDocumentSheet from "./OrderDocumentSheet";
import StaticOrderDocument from "./StaticOrderDocument";
import WorkArchive from "./WorkArchive";
export { default as Status } from "./Status";
import { useMetadata } from "./WorkMetadata";
export function WorkHub({ tasks = false }: { tasks?: boolean }) {
  const translateUi = useTranslation();
  const entryLocation = useEntryLocation();
  const navigatePool = useNavigate();
  const allOrders = new URLSearchParams(entryLocation.search).get("scope") === "all";
  const [allApproved, setAllApproved] = useState(false);

  const { meta, error: metaError } = useMetadata();
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState<Dict[]>([]);
  const [total, setTotal] = useState(0);
  const [facetResult, setFacetResult] = useState<{ key: string; options: PoolOptions } | null>(null);
  const [facetRequest, setFacetRequest] = useState("");
  const requestId = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [preferTable, setPreferTable] = useState(false);
  const mobilePool = Grid.useBreakpoint().md === false && !tasks;
  const [deleting, setDeleting] = useState(false);
  const { modal, message } = App.useApp();
  const search = params.get("search") || "";
  const archived = params.get("archived") === "true";
  const showDeleteSelection = !tasks && (meta?.is_admin || (!archived && !isQuickApprover(meta)));
  const phase = archived ? "" : params.get("phase") || "";
  const status = archived ? "" : params.get("status") || "";
  const stage = archived ? "" : params.get("stage") || "";
  useEffect(() => {
    if (
      tasks ||
      !(
        (archived && ["phase", "stage", "status", "state"].some((key) => params.has(key))) ||
        params.get("state") === "COMPLETED"
      )
    )
      return;
    const next = new URLSearchParams(params);
    next.set("archived", "true");
    ["phase", "stage", "status", "state"].forEach((key) => next.delete(key));
    next.delete("page");
    setParams(next, { replace: true });
  }, [params, setParams, tasks, archived]);

  useEffect(() => {
    if (!allOrders) {
      setAllApproved(false);
      return;
    }
    if (allApproved) return;
    const dialog = modal.confirm({
      title: translateUi("全量工單"),
      content: translateUi("會查詢全部工單，可能比較耗時"),
      okText: translateUi("確定"),
      cancelText: translateUi("取消"),
      onOk: () => setAllApproved(true),
      onCancel: () =>
        navigatePool((entryLocation.state as { poolFrom?: string } | null)?.poolFrom || "/work-orders", {
          replace: true,
        }),
    });
    return () => dialog.destroy();
  }, [allOrders, allApproved, modal, navigatePool, entryLocation.state, translateUi]);
  const page = Number(params.get("page") || 1);
  const extraQuery = new URLSearchParams(
    poolKeys.flatMap((k) =>
      !(archived && k === "state") && params.get(k) ? [[k, params.get(k)!]] : [],
    ),
  ).toString();
  const facetKey = new URLSearchParams({
    search,
    status,
    stage,
    phase,
    archived: String(archived),
    scope: allOrders ? "all" : "mine",
  }).toString();
  const filterOptions = facetResult?.key === facetKey ? facetResult.options : {};
  const filterCount = poolKeys.filter((key) => params.get(key) && key !== "supplier_scope").length;
  const needsFilterLabels = ["creator", "handler", "processor"].some((key) => params.has(key));
  useEffect(() => {
    if (tasks || (allOrders && !allApproved) || (!needsFilterLabels && facetRequest !== facetKey))
      return;
    let active = true;
    void get<{ filters: PoolOptions; supplier_names: string[] }>("/work-orders?view=filters&" + facetKey)
      .then((d) => {
        if (active)
          setFacetResult({
            key: facetKey,
            options: {
              ...d.filters,
              directory_suppliers: (d.supplier_names || []).map((name) => ({
                value: name,
                label: name,
              })),
            },
          });
      })
      .catch((e) => {
        if (active) {
          setError(errorMessage(e));
          setFacetRequest("");
        }
      });
    return () => {
      active = false;
    };
  }, [facetKey, facetRequest, tasks, allOrders, allApproved, needsFilterLabels]);
  const load = useCallback(async () => {
    if (allOrders && !allApproved) return;
    const current = ++requestId.current;
    setBusy(true);
    setSelected([]);
    try {
      if (tasks) {
        const d = await get<{
          items: Task[];
        }>("/work-tasks");
        setItems(d.items as unknown as Dict[]);
        setTotal(d.items.length);
      } else {
        const d = await get<{
          items: Dict[];
          total: number;
          filters: PoolOptions;
        }>(
          `/work-orders?view=page&${new URLSearchParams({ search, status, stage, phase, archived: String(archived), scope: allOrders ? "all" : "mine", page: String(page) })}&${extraQuery}`,
        );
        if (current !== requestId.current) return;
        if (d.filters && Object.keys(d.filters).length)
          setFacetResult({ key: facetKey, options: d.filters });
        setItems(d.items);
        setTotal(d.total);
      }
      setSelected([]);
      setError("");
    } catch (e) {
      if (current === requestId.current) setError(errorMessage(e));
    } finally {
      if (current === requestId.current) setBusy(false);
    }
  }, [
    tasks,
    search,
    status,
    stage,
    phase,
    archived,
    allOrders,
    allApproved,
    page,
    extraQuery,
    facetKey,
  ]);
  useEffect(() => {
    void load();
  }, [load]);
  const change = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    v ? next.set(k, v) : next.delete(k);
    if (k === "phase") next.delete("status");
    if (k === "archived") ["phase", "stage", "status", "state"].forEach((key) => next.delete(key));
    if (k !== "page") next.delete("page");
    setParams(next);
  };
  function deleteSelected() {
    const chosen = items.filter((item) => selected.includes(String(item.id)));
    const key = newKey();
    modal.confirm(
      actionConfirmation({
        centered: true,
        title: translateUi("确认删除所选 {count} 张工单？", { count: chosen.length }),
        content: (
          <div>
            <p>
              <LocalizedText
                text={
                  archived
                    ? "所选工单将从归档列表移除。系统保留原始资料、删除人、删除时间及稽核历史。"
                    : "工单将从我的工单移除，相关待办停止、通知停用；原始资料及稽核历史保留。一般用户仅可删未派发草稿或尚未处理便撤回的工单。Admin删除可能中止正在处理或在途交收，请先确认业务影响。"
                }
              />
            </p>
            <ul>
              {chosen.map((item) => (
                <li key={String(item.id)}>
                  {String(item.number)} · {String(item.title)}
                </li>
              ))}
            </ul>
            <p>
              <LocalizedText text={"若任何工单权限或版次已改变，整批不会删除，请重新整理后再选择。"} />
            </p>
          </div>
        ),
        okText: translateUi("确认批量删除"),
        cancelText: translateUi("保留工单"),
        okButtonProps: { danger: true },
        onOk: async () => {
          setDeleting(true);
          setError("");
          try {
            await api.post(
              "/work-orders/bulk-delete",
              { orders: chosen.map((item) => ({ id: item.id, expected_version: item.version })) },
              { headers: { "Idempotency-Key": key } },
            );
            setSelected([]);
            window.dispatchEvent(new Event("notifications-updated"));
            void message.success(
              translateUi("已删除 {count} 张工单，历史记录保留。", { count: chosen.length }),
            );
            await load();
          } catch (e) {
            setError(errorMessage(e));
            void message.error(errorMessage(e));
          } finally {
            setDeleting(false);
          }
        },
      }),
    );
  }
  const emptyText = translateValue(
    tasks
      ? "目前沒有指派給你的待辦；追蹤中的工單仍可在我的工單查閱。"
      : search || status || phase || stage || extraQuery
        ? "沒有符合篩選條件的工單，請調整搜尋或階段。"
        : meta?.can_create
          ? "尚無可查閱工單，請使用右上方「新建石料查詢工單」開始。"
          : "目前沒有你獲授權的工單；工單指派給你後會在此顯示。",
    translateUi,
  );
  return (
    <>
      <PageHeader
        title={translateValue(tasks ? "我的待辦" : allOrders ? "全量工單" : "我的工單", translateUi)}
        subtitle={translateUi(
          allOrders
            ? "查閱全部工單；與本人無關的工單僅供查閱。"
            : "查閱與本人有關的工單；完成後可在已歸檔分頁查詢。",
        )}
        actions={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={busy} onClick={() => void load()}>
              <LocalizedText text={"刷新"} />
            </Button>
            {tasks ? (
              <WorkPoolLink />
            ) : (
              <Button
                icon={<DownloadOutlined />}
                href={`/api/v1/work-report.csv?scope=${allOrders ? "all" : "mine"}&archived=${archived}`}
              >
                <LocalizedText text={"汇出清单"} />
              </Button>
            )}
            {showInquiryCreate(meta, tasks) && (
              <Link to="/work-orders/new" className="work-action-link primary">
                <PlusOutlined aria-hidden />
                <LocalizedText text={"新建石料查询工单"} />
              </Link>
            )}
          </Space>
        }
      />
      {isQuickApprover(meta) && (
        <p>
          <Link className="work-action-link primary" to="/approvals">
            <LocalizedText text={"开始审批所有工单"} />
          </Link>
        </p>
      )}
      {(error || metaError) && <Alert type="error" showIcon message={error || metaError} />}
      {meta?.is_admin && (
        <Alert
          type="info"
          className="section-card"
          message={translateUi("全域治理：查阅正式及UAT工单；业务确认仍由流程责任人完成。")}
          description={
            <Space wrap>
              <Link to="/modules/users">
                <LocalizedText text={"帐户生命周期"} />
              </Link>
              <Link to="/work-configuration">
                <LocalizedText text={"流程责任与派单"} />
              </Link>
              <Link to="/modules/audit">
                <LocalizedText text={"稽核监控与汇出"} />
              </Link>
              <Link to="/work-monitor">
                <LocalizedText text={"业务监控"} />
              </Link>
            </Space>
          }
        />
      )}
      {meta && !meta.is_admin && !meta.bindings.length && (
        <Alert
          type="warning"
          message={translateUi("尚未配置正式角色")}
          description={translateUi("请管理员绑定个人角色及石房；旧版角色不自动取得正式流程代签权。")}
        />
      )}
      {tasks && (
        <div className="task-list-heading">
          <h2>
            <LocalizedText text={"需要我处理 "} />
            <Tag>
              {total}
              <LocalizedText text={" 项"} />
            </Tag>
          </h2>
          <span className="muted">
            <LocalizedText text={"点击工单号开始；同一工单的不同操作会分别列出。"} />
          </span>
        </div>
      )}
      <Card className="section-card pool-card">
        <div className="pool-toolbar">
          {!tasks && (
            <div className="pool-archive-switch">
              <Radio.Group
                name="pool-archive"
                aria-label={translateUi("歸檔")}
                value={archived}
                buttonStyle="solid"
                onChange={(event) => change("archived", event.target.value ? "true" : "")}
              >
                <Radio.Button value={false}>
                  <FolderOpenOutlined /> {translateUi("未歸檔工單")}
                </Radio.Button>
                <Radio.Button value={true}>
                  <InboxOutlined /> {translateUi("歸檔工單")}
                </Radio.Button>
              </Radio.Group>
            </div>
          )}
          {stage && (
            <Space className="section-card">
              <Tag>{label(stage)}</Tag>
              <Button onClick={() => change("stage", "")}>
                <LocalizedText text={"清除阶段筛选"} />
              </Button>
            </Space>
          )}
          {!tasks && (
            <div className="pool-quick-filters">
              <Input.Search
                key={search}
                aria-label={translateUi("搜寻正式工单")}
                placeholder={translateUi("PO、工单号或石料")}
                defaultValue={search}
                allowClear
                onSearch={(v) => change("search", v)}
              />
              {!archived && (
                <Select
                  aria-label={translateUi("工单阶段")}
                  value={phase || (status ? label(status) : undefined)}
                  allowClear
                  placeholder={translateUi("全部阶段")}
                  style={{ minWidth: 210 }}
                  onChange={(v) => change("phase", v || "")}
                  options={phases.map((p) => ({ value: p.id, label: translateUi(p.label) }))}
                />
              )}
              <Button
                icon={<FilterOutlined />}
                aria-expanded={filtersOpen}
                aria-controls="pool-filters"
                onClick={() => setFiltersOpen((open) => !open)}
              >
                {translateUi("更多篩選")}
                {filterCount ? ` (${filterCount})` : ""}
              </Button>
            </div>
          )}
        </div>
        {!tasks && (
          <div id="pool-filters" hidden={!filtersOpen}>
            <PoolFilters
              categories={meta?.categories || []}
              params={params}
              options={filterOptions}
              loadOptions={() => setFacetRequest(facetKey)}
              change={change}
              reset={() =>
                setParams({ ...(allOrders && { scope: "all" }), ...(archived && { archived: "true" }) })
              }
            />
          </div>
        )}
        {showDeleteSelection && selected.length > 0 && (
          <Space wrap style={{ marginBottom: 16 }}>
            <span>
              <LocalizedText text={"已选 "} />
              {selected.length}
              <LocalizedText text={" 张"} />
            </span>
            <Button
              danger
              icon={<DeleteOutlined />}
              loading={deleting}
              disabled={
                busy ||
                deleting ||
                !selected.length ||
                items.some((item) => selected.includes(String(item.id)) && item.can_delete !== true)
              }
              onClick={deleteSelected}
            >
              <LocalizedText text={archived ? "删除所选归档工单" : "删除所选工单"} />
            </Button>
            <Button disabled={!selected.length || deleting} onClick={() => setSelected([])}>
              <LocalizedText text={"取消选取"} />
            </Button>
            {!meta?.is_admin && (
              <span className="muted">
                <LocalizedText
                  text={
                    "仅可批量删除未派发草稿或尚未处理便撤回的工单；已返回的废单请到详情填写作废原因。"
                  }
                />
              </span>
            )}
          </Space>
        )}
        {mobilePool && (
          <div className="pool-layout-choice">
            <span>{translateUi("共 {count} 张工单", { count: total })}</span>
            <Button type="link" onClick={() => setPreferTable((previous) => !previous)}>
              {translateUi(preferTable ? "切换为卡片" : "查看完整表格")}
            </Button>
          </div>
        )}
        {mobilePool && !preferTable ? (
          <OrderCards
            items={items}
            loading={busy || deleting}
            archived={archived}
            selected={selected}
            selectable={showDeleteSelection}
            onSelect={setSelected}
            page={page}
            total={total}
            onPage={(next) => change("page", String(next))}
            emptyText={emptyText}
          />
        ) : (
          <PoolViewport enabled={!tasks}>
            <Table
              className={tasks ? undefined : "pool-order-table"}
              rowKey="id"
              loading={busy || deleting}
              rowSelection={
                !showDeleteSelection
                  ? undefined
                  : {
                      selectedRowKeys: selected,
                      onChange: (keys) => setSelected(keys.map(String)),
                      getCheckboxProps: (item) => ({
                        disabled: deleting || item.can_delete !== true,
                        "aria-label": translateUi("选取工单 {number}", { number: item.number }),
                      }),
                    }
              }
              dataSource={items}
              scroll={{ x: tasks ? 700 : 2150 }}
              locale={{ emptyText: <Empty description={emptyText} /> }}
              pagination={
                tasks
                  ? false
                  : {
                      current: page,
                      total,
                      pageSize: 20,
                      showSizeChanger: false,
                      showTotal: (n) => translateUi("共 {count} 張工單", { count: n }),
                      onChange: (p) => change("page", String(p)),
                    }
              }
              columns={
                tasks
                  ? [
                      {
                        title: translateUi("工单"),
                        render: (_, r) => (
                          <div className="cell-stack">
                            <Link
                              state={{ workOrderFrom: entryLocation.pathname + entryLocation.search }}
                              to={`/work-orders/${r.order_id}?action=${r.action}&target=${r.target_id}&room=${String(r.room || "")}`}
                            >
                              {String(r.number)}
                            </Link>
                            <span className="cell-meta">{String(r.title || "")}</span>
                          </div>
                        ),
                      },
                      {
                        title: translateUi("需要我处理／对应石料"),
                        render: (_, r) => <TaskOperation task={r} />,
                      },
                      { title: translateUi("石房"), dataIndex: "room", render: label },
                      {
                        title: translateUi("等待时间"),
                        render: (_, r) => (
                          <span>
                            {String(r.waiting_days)}
                            <LocalizedText text={"天 "} />
                            {r.overdue === true && (
                              <Tag color="volcano">
                                <LocalizedText text={"达提醒门槛"} />
                              </Tag>
                            )}
                          </span>
                        ),
                      },
                    ]
                  : [
                      {
                        title: translateUi("訂購表 PO／來源單號"),
                        width: 180,
                        render: (_, r) => (
                          <Link
                            state={{ workOrderFrom: entryLocation.pathname + entryLocation.search }}
                            to={`/work-orders/${r.id}${r.read_only ? "/form" : ""}`}
                          >
                            <PoReference value={r.source_reference} />
                          </Link>
                        ),
                      },
                      {
                        title: translateUi("工单"),
                        render: (_, r) => (
                          <Link
                            state={{ workOrderFrom: entryLocation.pathname + entryLocation.search }}
                            to={`/work-orders/${r.id}${r.read_only ? "/form" : ""}`}
                          >
                            {String(r.number)}
                          </Link>
                        ),
                      },
                      { title: translateUi("需求"), dataIndex: "title" },
                      {
                        title: translateUi("阶段"),
                        hidden: archived,
                        width: 180,
                        dataIndex: "status",
                        render: (v, r) => (
                          <Status value={String(v)} text={phases.find((p) => p.id === r.phase)?.label} />
                        ),
                      },
                      ...poolColumns(translateUi, archived),
                      { title: translateUi("石料明细"), dataIndex: "line_count" },
                      { title: translateUi("未结差异"), dataIndex: "open_differences" },
                      {
                        title: translateUi("完整工单"),
                        render: (_: unknown, r: Dict) => <DocumentAccess id={String(r.id)} />,
                      },
                      ...(isQuickApprover(meta)
                        ? [
                            {
                              title: translateUi("预览"),
                              render: (_: unknown, r: Dict) => (
                                <Link
                                  state={{
                                    workOrderFrom: entryLocation.pathname + entryLocation.search,
                                  }}
                                  to={`/work-orders/${r.id}${r.read_only ? "/form" : ""}`}
                                >
                                  <LocalizedText text={"预览及审批"} />
                                </Link>
                              ),
                            },
                          ]
                        : []),
                    ]
              }
            />
          </PoolViewport>
        )}
      </Card>
      {tasks && meta && (
        <details className="task-function-directory">
          <DetailsSummary>
            <LocalizedText text={"其他作业入口"} />
            <span className="muted">
              <LocalizedText text={"依职责查看功能目录"} />
            </span>
          </DetailsSummary>
          <WorkOverview meta={meta} />
        </details>
      )}
    </>
  );
}
export function CreateWorkOrder() {
  const translateUi = useTranslation();

  const { meta, error: metaError } = useMetadata();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const allow = useUnsavedChanges(dirty);
  const navigate = useNavigate();
  const pending = useRef({ intent: "", key: "" });
  const submit = async (values: Dict) => {
    setBusy(true);
    setError("");
    const payload = { ...values, expected_version: 0 };
    const fingerprint = JSON.stringify(payload);
    if (pending.current.intent !== fingerprint) pending.current = { intent: fingerprint, key: newKey() };
    try {
      const r = await api.post<Envelope<Order>>("/work-orders", payload, {
        headers: { "Idempotency-Key": pending.current.key },
      });
      setDirty(false);
      allow();
      navigate(`/work-orders/${r.data.data.id}`);
    } catch (e) {
      setError(errorMessage(e));
      document.getElementById("v1-create-error")?.focus();
    } finally {
      setBusy(false);
    }
  };
  if (!meta)
    return metaError ? (
      <Alert type="error" message={translateValue(metaError, translateUi)} />
    ) : (
      <Spin />
    );
  if (!meta.can_create)
    return (
      <Alert
        type="warning"
        message={translateUi("须由绑定需求石房的个人帐号建立；管理员不代开业务单。")}
      />
    );
  return (
    <>
      <PageHeader
        title={translateUi("建立生产需求")}
        subtitle={translateUiText("先保存草稿，再補原件並啟動。按具體石種派單，不沿用舊版批准。")}
      />
      <Card>
        <div id="v1-create-error" role={error ? "alert" : undefined} tabIndex={-1}>
          {error && <Alert type="error" message={translateValue(error, translateUi)} />}
        </div>
        <Form
          form={form}
          name="v1-create"
          layout="vertical"
          onValuesChange={() => setDirty(true)}
          onFinish={(v) => void submit(v as Dict)}
          onFinishFailed={({ errorFields }) => {
            setError("請完成下方標示的必填欄位。");
            document.getElementById("v1-create-error")?.focus();
            form.scrollToField(errorFields[0]?.name, { focus: true });
          }}
          initialValues={{
            demand_room: meta.bindings.find((b) => ["ROOM", "REQUESTER"].includes(b.role))?.room,
            lines: [{ category: "GEMSTONE", unit: "CT" }],
          }}
        >
          <div className="v1-form-grid">
            <Form.Item name="title" label={translateUi("需求标题")} rules={[{ required: true }]}>
              <Input maxLength={200} />
            </Form.Item>
            <Form.Item name="demand_room" label={translateUi("需求石房")} rules={[{ required: true }]}>
              <Select
                options={[
                  ...new Set(
                    meta.bindings
                      .filter((b) => ["ROOM", "REQUESTER"].includes(b.role))
                      .map((b) => b.room),
                  ),
                ].map((v) => ({ value: v, label: label(v) }))}
              />
            </Form.Item>
            <Form.Item name="source_reference" label={translateUi("原生产单号（或保存后上传原件）")}>
              <Input maxLength={100} />
            </Form.Item>
            <Form.Item name="required_date" label={translateUi("要求交期")}>
              <Input type="date" />
            </Form.Item>
            <Form.Item name="customer" label={translateUi("客户")}>
              <Input />
            </Form.Item>
            <Form.Item name="style" label={translateUi("款号")}>
              <Input />
            </Form.Item>
          </div>
          <Form.List name="lines">
            {(fields, { add, remove }) => (
              <>
                <h2>
                  <LocalizedText text={"石料明细"} />
                </h2>
                {fields.map((f) => (
                  <Card
                    key={f.key}
                    size="small"
                    title={translateValue(
                      translateUiText("石料 {value0}", { value0: f.name + 1 }),
                      translateUi,
                    )}
                    className="section-card"
                    extra={
                      fields.length > 1 && (
                        <Button onClick={() => remove(f.name)}>
                          <LocalizedText text={"移除此草稿行"} />
                        </Button>
                      )
                    }
                  >
                    <div className="v1-form-grid">
                      <Form.Item
                        name={[f.name, "category"]}
                        label={translateUi("大类")}
                        rules={[{ required: true }]}
                      >
                        <Select options={meta.categories.map((v) => ({ value: v, label: label(v) }))} />
                      </Form.Item>
                      <Form.Item
                        name={[f.name, "stone_type"]}
                        label={translateUi("具体石种（橄榄石／海蓝宝优先路由）")}
                        rules={[{ required: true }]}
                      >
                        <Input />
                      </Form.Item>
                      <Form.Item
                        name={[f.name, "description"]}
                        label={translateUi("石料描述／品质要求")}
                        rules={[{ required: true }]}
                      >
                        <Input />
                      </Form.Item>
                      <Form.Item
                        name={[f.name, "quantity"]}
                        label={translateUi("需求数量")}
                        rules={[{ required: true }]}
                      >
                        <QuantityInput
                          unitPath={["lines", f.name, "unit"]}
                          stringMode
                          min="0.01"
                          style={{ width: "100%" }}
                        />
                      </Form.Item>
                      <Form.Item
                        name={[f.name, "unit"]}
                        label={translateUi("计量单位")}
                        rules={[{ required: true }]}
                      >
                        <Select options={stoneUnitOptions} />
                      </Form.Item>
                      {[
                        ["shape", "形狀"],
                        ["size", "尺碼"],
                        ["grade", "級別"],
                        ["source_line", "原單行號"],
                        ["specification", "規格"],
                        ["source_notes", "來源補充"],
                      ].map(([name, title]) => (
                        <Form.Item
                          key={name}
                          name={[f.name, name]}
                          label={translateValue(title, translateUi)}
                        >
                          <Input />
                        </Form.Item>
                      ))}
                      <Form.Item
                        name={[f.name, "auxiliary_quantity"]}
                        label={translateUi("辅助数量（不参与核销）")}
                      >
                        <QuantityInput
                          unitPath={["lines", f.name, "auxiliary_unit"]}
                          stringMode
                          min="0"
                        />
                      </Form.Item>
                      <Form.Item name={[f.name, "auxiliary_unit"]} label={translateUi("辅助数量单位")}>
                        <Select options={stoneUnitOptions} />
                      </Form.Item>
                      <Form.List name={[f.name, "demand_references"]} initialValue={[]}>
                        {(refs, { add: addRef, remove: removeRef }) => (
                          <div className="v1-array">
                            <h3>
                              <LocalizedText text={"客户／柯打／款号来源"} />
                            </h3>
                            {refs.map((r) => (
                              <Card
                                size="small"
                                key={r.key}
                                className="section-card"
                                extra={
                                  <Button onClick={() => removeRef(r.name)}>
                                    <LocalizedText text={"移除此未提交来源"} />
                                  </Button>
                                }
                              >
                                {[
                                  ["customer", "客戶"],
                                  ["order_reference", "柯打"],
                                  ["style_reference", "款號"],
                                ].map(([key, title]) => (
                                  <Form.Item
                                    key={key}
                                    name={[r.name, key]}
                                    label={translateValue(title, translateUi)}
                                  >
                                    <Input />
                                  </Form.Item>
                                ))}
                              </Card>
                            ))}
                            <Button onClick={() => addRef({})}>
                              <LocalizedText text={"增加客户／柯打／款号来源"} />
                            </Button>
                          </div>
                        )}
                      </Form.List>
                    </div>
                  </Card>
                ))}
                <Button
                  icon={<PlusOutlined />}
                  onClick={() => add({ category: "GEMSTONE", unit: "CT" })}
                >
                  <LocalizedText text={"增加石料"} />
                </Button>
              </>
            )}
          </Form.List>
          <Space className="section-card">
            <Button type="primary" htmlType="submit" loading={busy}>
              <LocalizedText text={"保存需求草稿"} />
            </Button>
            <WorkPoolLink back />
          </Space>
        </Form>
      </Card>
    </>
  );
}
function SchemaFields({
  fields,
  order,
  prefix = [],
  allowedRooms,
  approvalStages,
  operationDateRefs,
}: {
  fields: Field[];
  order: Order;
  prefix?: (string | number)[];
  operationDateRefs?: { label: string; date: unknown }[];
  allowedRooms?: string[];
  approvalStages?: string[];
}) {
  return (
    <>
      {fields.map((f) => {
        const path = [...prefix, f.name];
        const rules = f.required
          ? [{ required: true, message: translateUiText("請填寫{value0}", { value0: f.label }) }]
          : [];
        if (f.type === "array")
          return (
            <div key={f.name} className="v1-array">
              <Typography.Title level={4}>{f.label}</Typography.Title>
              <Form.List
                name={path}
                initialValue={[]}
                rules={
                  f.required
                    ? [
                        {
                          validator: async (_, v) => {
                            if (!v?.length)
                              throw Error(translateUiText("至少增加一條{value0}", { value0: f.label }));
                          },
                        },
                      ]
                    : []
                }
              >
                {(items, { add, remove }, { errors }) => (
                  <>
                    {items.map((item) => (
                      <Card
                        size="small"
                        key={item.key}
                        className="section-card"
                        extra={
                          <Button onClick={() => remove(item.name)}>
                            <LocalizedText text={"移除此未提交行"} />
                          </Button>
                        }
                      >
                        <SchemaFields
                          fields={f.children || []}
                          order={order}
                          prefix={[item.name]}
                          allowedRooms={allowedRooms}
                          approvalStages={approvalStages}
                        />
                      </Card>
                    ))}
                    <Form.ErrorList errors={errors} />
                    <Button onClick={() => add({})} icon={<PlusOutlined />}>
                      <LocalizedText text={"增加"} />
                      {f.label}
                    </Button>
                  </>
                )}
              </Form.List>
            </div>
          );
        const options = f.options?.filter(
          (o) =>
            (f.name !== "room" || !allowedRooms || allowedRooms.includes(o.value)) &&
            (f.name !== "stage" || !approvalStages || approvalStages.includes(o.value)),
        );
        const control = /^(unit|.*_unit)$/.test(f.name) ? (
          <Select options={stoneUnitOptions} />
        ) : /quantity|weight|received|retained|rejected|unused/.test(f.name) && f.type === "decimal" ? (
          <InputNumber stringMode min="0" precision={2} />
        ) : f.type === "reference" ? (
          <Select
            showSearch
            optionFilterProp="label"
            options={referenceOptions(f.resource || "", order)}
            placeholder={translateUiText("選擇{value0}", { value0: f.label })}
          />
        ) : f.type === "select" ? (
          <Select options={options} />
        ) : f.type === "decimal" ? (
          <InputNumber stringMode min="0" precision={4} style={{ width: "100%" }} />
        ) : f.type === "integer" ? (
          <InputNumber min={1} precision={0} style={{ width: "100%" }} />
        ) : f.type === "textarea" ? (
          <Input.TextArea rows={3} maxLength={4000} />
        ) : f.type === "checkbox" ? (
          <Checkbox>{f.label}</Checkbox>
        ) : f.type === "date" ? (
          <OperationDateInput references={operationDateRefs || []} />
        ) : (
          <Input type="text" />
        );
        return (
          <Form.Item
            key={f.name}
            name={path}
            label={f.type === "checkbox" ? undefined : f.label}
            valuePropName={f.type === "checkbox" ? "checked" : "value"}
            rules={
              f.type === "checkbox"
                ? [
                    {
                      validator: async (_, v) => {
                        if (v !== true) throw Error("必須明確勾選確認");
                      },
                    },
                  ]
                : rules
            }
          >
            {control}
          </Form.Item>
        );
      })}
    </>
  );
}
function TaskForm({
  order,
  meta,
  reload,
}: {
  order: Order;
  meta: Metadata;
  reload: () => Promise<void>;
}) {
  const translateUi = useTranslation();

  const [params] = useSearchParams();
  const [form] = Form.useForm();
  const { modal, message } = App.useApp();
  const workspace = meta.workspaces.find((w) => w.id === params.get("workspace"));
  const actions = workspace
    ? order.actions.filter((a) => workspace.commands.includes(a))
    : order.actions;
  const receiptId = Form.useWatch("receipt_id", form);
  const returnId = Form.useWatch("return_id", form);
  const [chosenAction, setAction] = useState(
    [
      params.get("action"),
      order.tasks.find((t) => t.status === "OPEN" && actions.includes(t.action))?.action,
      actions[0],
    ].find((a) => a && actions.includes(a)) || "",
  );
  const action = actions.includes(chosenAction) ? chosenAction : actions[0] || "";
  const operationDateRefs =
    action === "confirm_return"
      ? [{ label: "退貨日期", date: order.resources.find((r) => r.id === returnId)?.data.return_date }]
      : ["quality", "return_stones"].includes(action)
        ? [
            {
              label: "石房收貨日期",
              date: order.resources.find((r) => r.id === receiptId)?.data.received_date,
            },
          ]
        : ["receipt", "receipt_correct"].includes(action)
          ? []
          : undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty);
  const key = useRef({ intent: "", key: "" });
  const schema = meta.forms[action];
  useEffect(() => {
    const room = params.get("room");
    if (room && order.room_scopes?.includes(room)) form.setFieldValue("room", room);
    if (action === "approval" && order.approval_stages?.length === 1)
      form.setFieldValue("stage", order.approval_stages[0]);
  }, [params, action, order.room_scopes, order.approval_stages, form]);
  useEffect(() => {
    const target = params.get("target");
    if (!target || !schema) return;
    const first = schema.fields.find((f) => f.type === "reference" && f.name !== "evidence_id");
    if (first) form.setFieldValue(first.name, target);
  }, [params, schema, form]);
  const commit = async (values: Dict) => {
    const fingerprint = JSON.stringify({ action, ...values });
    if (key.current.intent !== fingerprint) key.current = { intent: fingerprint, key: newKey() };
    setBusy(true);
    setError("");
    try {
      await api.post(
        `/work-orders/${order.id}/commands`,
        { action, expected_version: order.version, ...values },
        { headers: { "Idempotency-Key": key.current.key } },
      );
      setDirty(false);
      form.resetFields();
      key.current = { intent: "", key: "" };
      await reload();
      void message.success(translateUi("操作已記錄，請按最新待辦接續處理。"));
    } catch (e) {
      setError(errorMessage(e));
      document.getElementById("v1-command-error")?.focus();
    } finally {
      setBusy(false);
    }
  };
  const review = (values: Dict) =>
    modal.confirm(
      actionConfirmation({
        title: translateUiText("確認：{value0}", { value0: schema?.label }),
        content: (
          <div>
            <p>
              <LocalizedText text={"以你的个人身份及目前版次 "} />
              {order.version}
              <LocalizedText text={" 留痕。"} />
            </p>
            <Descriptions
              column={1}
              size="small"
              items={schema?.fields.map((f) => ({
                key: f.name,
                label: f.label,
                children:
                  f.type === "reference"
                    ? referenceOptions(f.resource || "", order).find((o) => o.value === values[f.name])
                        ?.label || display(values[f.name])
                    : display(values[f.name]),
              }))}
            />
          </div>
        ),
        okText: translateUi("确认提交"),
        cancelText: translateUi("返回检查"),
        onOk: () => commit(values),
      }),
    );
  if (!actions.length)
    return (
      <Alert
        type="info"
        message={translateValue(
          meta.is_admin
            ? "管理員僅可查閱、配置及檢查隔離附件，不代行業務確認。"
            : "此工單沒有你可執行的操作；請等待最新指派。",
          translateUi,
        )}
      />
    );
  return (
    <Card title={workspace?.label || translateUiText("我的操作")} className="section-card v1-no-print">
      <Select
        aria-label={translateUi("选择本人操作")}
        style={{ width: "100%", marginBottom: 20 }}
        value={action}
        showSearch
        optionFilterProp="label"
        options={actions.map((a) => ({ value: a, label: meta.forms[a]?.label || a }))}
        onChange={async (v) => {
          if (dirty && !(await confirmDiscardChanges(modal))) return;
          setAction(v);
          form.resetFields();
          setDirty(false);
          setError("");
        }}
      />
      {schema && (
        <Form
          form={form}
          key={action}
          name="v1-command"
          layout="vertical"
          onValuesChange={() => setDirty(true)}
          onFinish={(v) => review(v as Dict)}
          onFinishFailed={({ errorFields }) => {
            setError("請完成下方標示的欄位，再核對提交。");
            document.getElementById("v1-command-error")?.focus();
            form.scrollToField(errorFields[0]?.name, { focus: true });
          }}
        >
          <div id="v1-command-error" role={error ? "alert" : undefined} tabIndex={-1}>
            {error && <Alert type="error" message={translateValue(error, translateUi)} />}
          </div>
          <SchemaFields
            fields={schema.fields}
            order={order}
            operationDateRefs={operationDateRefs}
            allowedRooms={
              ["inventory_confirm", "allocate_supply"].includes(action) ? order.room_scopes : undefined
            }
            approvalStages={action === "approval" ? order.approval_stages : undefined}
          />
          <Button type="primary" htmlType="submit" loading={busy}>
            <LocalizedText text={"核对并提交："} />
            {schema.label}
          </Button>
        </Form>
      )}
    </Card>
  );
}
function FilePanel({ order, isAdmin }: { order: Order; isAdmin: boolean }) {
  const translateUi = useTranslation();

  return (
    <Card title={translateUi("历史文件")} className="section-card">
      <Alert type="info" message={translateUi("本阶段不接收或储存附件；此处仅供查阅已有历史文件。")} />
      <Table
        rowKey="id"
        dataSource={order.files}
        pagination={false}
        scroll={{ x: 650 }}
        columns={[
          { title: translateUi("文件"), dataIndex: "original_name" },
          { title: translateUi("用途"), dataIndex: "purpose", render: label },
          { title: translateUi("状态"), dataIndex: "status", render: (v) => <Status value={v} /> },
          {
            title: "SHA-256",
            dataIndex: "sha256",
            render: (v) => <Typography.Text code>{String(v).slice(0, 16)}…</Typography.Text>,
          },
          {
            title: translateUi("查看"),
            render: (_, r) =>
              r.status === "READY" || isAdmin ? (
                <a href={`/api/v1/work-files/${r.id}/download`}>
                  <LocalizedText text={"下载原件"} />
                </a>
              ) : (
                "隔離中不可使用"
              ),
          },
        ]}
      />
    </Card>
  );
}
function ResourceTable({ data }: { data: Row[] }) {
  const translateUi = useTranslation();

  return (
    <DetailsTable
      rowKey="id"
      dataSource={data}
      pagination={{ pageSize: 10 }}
      scroll={{ x: 650 }}
      columns={[
        {
          title: translateUi("记录"),
          render: (_, r) => (
            <span>
              {label(r.kind)}
              <br />
              <Typography.Text code copyable>
                {r.id.slice(0, 8)}
              </Typography.Text>
            </span>
          ),
        },
        {
          title: translateUi("单据／对象"),
          render: (_, r) =>
            display(
              r.data.number ||
                r.data.delivery_note_number ||
                r.data.supplier_name ||
                r.data.room ||
                r.line_id,
            ),
        },
        { title: translateUi("状态"), dataIndex: "status", render: (v) => <Status value={v} /> },
        { title: translateUi("数量"), render: (_, r) => `${r.quantity ?? "—"} ${r.unit || ""}` },
      ]}
      expandable={{
        expandedRowRender: (r) => (
          <Descriptions
            size="small"
            column={{ xs: 1, md: 2 }}
            items={Object.entries(r.data).map(([k, v]) => ({
              key: k,
              label: fieldLabels[k] || k,
              children: <span className="v1-wrap">{display(v)}</span>,
            }))}
          />
        ),
      }}
    />
  );
}
export default function WorkOrderPage({ documentMode = false }: { documentMode?: boolean }) {
  const translateUi = useTranslation();

  const { id } = useParams();
  const { meta, error: metaError } = useMetadata();
  const [params] = useSearchParams();
  const [order, setOrder] = useState<Order>();
  const [error, setError] = useState("");
  const hasProcessing = !!(
    meta?.is_admin ||
    (order &&
      (order.data.flow_kind === "STEP1_INQUIRY"
        ? canProcessInquiry(order as InquiryOrder)
        : order.actions.length > 0))
  );
  const requestSequence = useRef(0);
  const reload = useCallback(async () => {
    const sequence = ++requestSequence.current;
    try {
      const latest = await get<Order>(`/work-orders/${id}${documentMode ? "?document=1" : ""}`);
      if (sequence === requestSequence.current) {
        setOrder(latest);
        setError("");
      }
    } catch (e) {
      if (sequence === requestSequence.current) setError(errorMessage(e));
    }
  }, [id, documentMode]);
  useEffect(() => {
    void reload();
    return () => {
      requestSequence.current++;
    };
  }, [reload]);
  useEffect(() => {
    if (documentMode || hasProcessing || !id) return;
    const refresh = () => void reload();
    const unsubscribe = subscribeWorkOrderUpdates(id, refresh);
    const timer = setInterval(refresh, 15000);
    return () => {
      unsubscribe();
      clearInterval(timer);
    };
  }, [documentMode, hasProcessing, id, reload]);
  useEffect(() => {
    const refresh = () => void reload();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [reload]);
  if (error || metaError)
    return (
      <Alert
        type="error"
        message={error || metaError}
        action={
          <Button onClick={() => void reload()}>
            <LocalizedText text={"刷新"} />
          </Button>
        }
      />
    );
  if (!order || order.id !== id || !meta) return <Spin />;
  if (!documentMode && (order as Order & { read_only?: boolean }).read_only)
    return <Navigate to={`/work-orders/${order.id}/form`} replace />;
  if (
    !documentMode &&
    isQuickApprover(meta) &&
    order.data.flow_kind === "STEP1_INQUIRY" &&
    approvalDocuments(order as InquiryOrder).length
  ) {
    const query = new URLSearchParams({ order: order.id });
    const target = params.get("target");
    if (target) query.set("target", target);
    return <Navigate to={"/approvals?" + query} replace />;
  }
  if (order.data.flow_kind === "STEP1_INQUIRY")
    return (
      <InquiryDetail
        documentMode={documentMode}
        order={order as InquiryOrder}
        meta={meta}
        reload={reload}
      />
    );
  const group = (kinds: string[]) => order.resources.filter((r) => kinds.includes(r.kind || ""));
  const sections = visibleSections(meta);
  if (documentMode)
    return (
      <StaticOrderDocument order={order}>
        <OrderDocumentSheet order={order} />
        <PrintSummary order={order} />
      </StaticOrderDocument>
    );
  return (
    <div className="v1-workspace">
      <PageHeader
        title={translateValue(order.title, translateUi)}
        subtitle={translateUi("{number} · 工单处理 · 版次 {version}", {
          number: order.number,
          version: order.version,
        })}
        actions={
          <Space wrap>
            {params.get("workspace") &&
              meta.workspaces.some((w) => w.id === params.get("workspace")) && (
                <Link className="work-action-link" to={`/workspaces/${params.get("workspace")}`}>
                  <LocalizedText text={"返回作业"} />
                </Link>
              )}
            <WorkPoolLink back />
            <Button icon={<ReloadOutlined />} onClick={() => void reload()}>
              <LocalizedText text={"刷新"} />
            </Button>
            <DocumentAccess id={order.id} />
          </Space>
        }
      />
      <WorkArchive order={order} reload={reload} />
      <Card>
        <Space wrap>
          <Status value={order.status} />
          <span>
            <LocalizedText text={"需求石房："} />
            {label(order.data.demand_room)}
          </span>
          <span>
            <LocalizedText text={"配置版次："} />
            {String(order.policy.version)}
          </span>
          <span>
            <LocalizedText text={"财务收件／付款：系统不处理"} />
          </span>
        </Space>
      </Card>
      <DetailsCollapse
        className="section-card"
        defaultActiveKey={["tasks"]}
        items={[
          {
            key: "tasks",
            label: translateUi("下一步与本人待办"),
            children: order.tasks.filter((t) => t.status === "OPEN").length ? (
              <Space direction="vertical">
                {order.tasks
                  .filter((t) => t.status === "OPEN")
                  .map((t) => (
                    <Link key={t.id} to={`?action=${t.action}&target=${t.target_id}`}>
                      {t.label} · {label(t.room)}
                    </Link>
                  ))}
              </Space>
            ) : (
              <p>
                <LocalizedText
                  text={"目前没有本人待办。未指派买手／审批人时须由管理员配置，不会自动代签。"}
                />
              </p>
            ),
          },
        ]}
      />
      {meta.is_admin && !order.status.startsWith("CLOSED") && (
        <Assignment order={order} reload={reload} />
      )}
      <Tabs
        items={[
          {
            key: "action",
            label: translateUi("本次处理"),
            children: (
              <TaskForm
                key={`${id}-${params.get("action") || ""}`}
                order={order}
                meta={meta}
                reload={reload}
              />
            ),
          },
          {
            key: "demand",
            label: translateUiText("需求／供料 {value0}", { value0: order.lines.length }),
            children: (
              <>
                <DetailsTable
                  rowKey="id"
                  dataSource={order.lines}
                  pagination={false}
                  scroll={{ x: 750 }}
                  columns={[
                    { title: translateUi("石料"), dataIndex: "description" },
                    {
                      title: translateUi("类别／石种"),
                      render: (_, l) => `${label(l.category)}／${l.stone_type}`,
                    },
                    {
                      title: translateUi("需求"),
                      render: (_, l) => `${formatStoneQuantity(l.quantity)} ${l.unit}`,
                    },
                    {
                      title: translateUi("已供"),
                      dataIndex: "supplied",
                      render: (value: unknown) => formatStoneQuantity(value),
                    },
                    {
                      title: translateUi("未分配缺口"),
                      dataIndex: "gap",
                      render: (value: unknown) => formatStoneQuantity(value),
                    },
                    {
                      title: translateUi("买手"),
                      dataIndex: "buyer_id",
                      render: (v) =>
                        v ? (
                          order.people[String(v)] || translateUiText("個人ID {value0}", { value0: v })
                        ) : (
                          <Tag color="volcano">
                            <LocalizedText text={"待指派"} />
                          </Tag>
                        ),
                    },
                  ]}
                  expandable={{
                    expandedRowRender: (l) => (
                      <Descriptions
                        column={1}
                        items={Object.entries(l.data).map(([k, v]) => ({
                          key: k,
                          label: fieldLabels[k] || k,
                          children: display(v),
                        }))}
                      />
                    ),
                  }}
                />
                <ResourceTable data={group(["INVENTORY", "INTERNAL_FINDING", "SUPPLY"])} />
              </>
            ),
          },
          {
            key: "packets",
            label: translateUiText("正式訂購單 {value0}", { value0: order.packets.length }),
            children: (
              <>
                {order.packets.map((p) => (
                  <Card
                    key={p.id}
                    title={translateValue(
                      translateUiText("正式單 {value0} · 版{value1}", {
                        value0: p.id.slice(0, 8),
                        value1: p.revision,
                      }),
                      translateUi,
                    )}
                    className="section-card"
                  >
                    <Status value={p.status} />
                    <Descriptions
                      column={1}
                      items={[
                        {
                          key: "buyer",
                          label: translateUi("指定买手"),
                          children:
                            order.people[String(p.buyer_id)] ||
                            translateUiText("個人ID {value0}", { value0: p.buyer_id }),
                        },
                        {
                          key: "hash",
                          label: translateUi("批准快照指纹"),
                          children: (
                            <Typography.Text code>
                              {p.snapshot_hash || translateUiText("未凍結")}
                            </Typography.Text>
                          ),
                        },
                      ]}
                    />
                    <Choices order={order} packet={p} />
                    <DetailsCollapse
                      items={[
                        {
                          key: "snapshot",
                          label: translateUi("完整商业快照／历次修订"),
                          children: (
                            <pre className="v1-wrap">
                              {JSON.stringify(
                                { snapshot: p.snapshot, history: p.data.history },
                                null,
                                2,
                              )}
                            </pre>
                          ),
                        },
                      ]}
                    />
                  </Card>
                ))}
                <ResourceTable data={group(["QUOTE", "APPROVAL", "PURCHASE"])} />
              </>
            ),
          },
          {
            key: "receiving",
            label: translateUi("送货／实收／退石"),
            children: (
              <ResourceTable
                data={group(["DELIVERY", "RECEIPT", "WAREHOUSE", "QC", "RETURN", "SETTLEMENT"])}
              />
            ),
          },
          {
            key: "invoices",
            label: translateUi("发票／核销"),
            children: (
              <>
                <ResourceTable data={group(["NOTICE", "INVOICE"])} />
                <Card title={translateUi("原发票行")}>
                  <Table
                    rowKey={(r) => String(r.id)}
                    dataSource={order.invoice_lines || []}
                    scroll={{ x: 650 }}
                    columns={[
                      { title: translateUi("原发票行号"), dataIndex: "line_number" },
                      {
                        title: translateUi("数量"),
                        dataIndex: "quantity",
                        render: (value: unknown) => formatStoneQuantity(value),
                      },
                      { title: translateUi("单位"), dataIndex: "unit" },
                      { title: translateUi("原单价"), dataIndex: "unit_price" },
                      { title: translateUi("币种"), dataIndex: "currency" },
                    ]}
                  />
                </Card>
                <Card title={translateUi("发票对实收行分摊")}>
                  <Table
                    rowKey={(r) => String(r.id)}
                    dataSource={order.allocations}
                    pagination={false}
                    scroll={{ x: 650 }}
                    columns={[
                      { title: translateUi("发票ID"), dataIndex: "invoice_id", render: display },
                      {
                        title: translateUi("原发票行"),
                        dataIndex: "invoice_line_id",
                        render: (v) =>
                          display(order.invoice_lines?.find((l) => l.id === v)?.line_number),
                      },
                      { title: translateUi("实收行ID"), dataIndex: "receipt_id", render: display },
                      {
                        title: translateUi("分摊量"),
                        dataIndex: "quantity",
                        render: (value: unknown) => formatStoneQuantity(value),
                      },
                      { title: translateUi("状态"), dataIndex: "status", render: label },
                    ]}
                  />
                </Card>
              </>
            ),
          },
          {
            key: "differences",
            label: translateUiText("差異／香港 {value0}", {
              value0: group(["DIFFERENCE"]).filter((r) => r.status === "OPEN").length,
            }),
            children: <ResourceTable data={group(["DIFFERENCE", "HK_REVIEW", "SUPPLEMENT", "NOTE"])} />,
          },
          {
            key: "files",
            label: translateUiText("文件 {value0}", { value0: order.files.length }),
            children: <FilePanel order={order} isAdmin={meta.is_admin} />,
          },
          {
            key: "events",
            label: translateUi("审计历程"),
            children: (
              <DetailsTable
                rowKey="id"
                dataSource={[...(order.events || [])].reverse()}
                pagination={{ pageSize: 15 }}
                scroll={{ x: 650 }}
                columns={[
                  {
                    title: translateUi("事件"),
                    dataIndex: "action",
                    render: (v) => meta.forms[v]?.label || v,
                  },
                  { title: translateUi("本人ID"), dataIndex: "actor_id" },
                  { title: translateUi("时间"), dataIndex: "at" },
                  { title: translateUi("当时版次"), dataIndex: "version" },
                ]}
                expandable={{
                  expandedRowRender: (e) => (
                    <pre className="v1-wrap">{JSON.stringify(e.data, null, 2)}</pre>
                  ),
                }}
              />
            ),
          },
        ].filter((tab) => sections.has(tab.key))}
      />
    </div>
  );
}
