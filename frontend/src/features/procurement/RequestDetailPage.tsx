import { DetailsTable } from "../../components/DetailsTable";
import { DetailsCollapse } from "../../components/DetailsDisclosure";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "../workOrders/quantity";
import { formatDate } from "../../utils/dateFormat";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button, actionConfirmation } from "../../components/ActionButton";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Card,
  Descriptions,
  Select,
  Space,
  App,
  Form,
  Input,
  Modal,
  Breadcrumb,
  Skeleton,
} from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { Link, useParams, useNavigate } from "react-router-dom";
import { procurementApi, suppliersApi } from "../../api/resources";
import { useLoad } from "../../hooks/useLoad";
import { useAuth } from "../auth/AuthProvider";
import { PageHeader } from "../../components/PageHeader";
import { categories, statuses } from "../../constants/domain";
import type { Category, Supplier, ProcurementRequest } from "../../types";
import WorkflowPanel from "../workflow/WorkflowPanel";
import { errorMessage } from "../../api/client";
import { confirmLeaveUnsaved } from "../../hooks/useUnsavedChanges";
import { deliveryTiming } from "../workflow/workOrders";
import { useMetadata } from "../workOrders/WorkMetadata";
import LegacyRecords from "../workOrders/LegacyRecords";

export default function RequestDetailPage() {
  const translateUi = useTranslation();

  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { can: originalCan, user } = useAuth();
  const { meta } = useMetadata();
  const historical = !meta || meta.legacy_read_only;
  const can = (permission: string) =>
    originalCan(permission) &&
    (!historical || !["procurement.write", "attachments.write"].includes(permission));
  const loader = useCallback(() => procurementApi.get(id), [id]);
  const { data: loadedData, loading, error, reload } = useLoad(loader);
  const [current, setCurrent] = useState<ProcurementRequest>();
  useEffect(() => {
    setCurrent(undefined);
  }, [loadedData]);
  const onWorkflowChanged = useCallback(() => {
    void procurementApi
      .get(id)
      .then(setCurrent)
      .catch(() => undefined);
  }, [id]);
  const data = current || loadedData;
  const { message, modal } = App.useApp();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelForm] = Form.useForm<{ reason: string }>();
  async function cancelRequest() {
    const values = await cancelForm.validateFields().catch(() => undefined);
    if (!values || !data || cancelBusy) return;
    const confirmed = await new Promise<boolean>((resolve) =>
      modal.confirm(
        actionConfirmation({
          title: translateUi("确认取消采购申请？"),
          content: translateUiText("{value0} · {value1}。{value2}。申請及證據將保留，但不再允許作業。", {
            value0: data.number,
            value1: data.title,
            value2: values.reason,
          }),
          okText: translateUi("确认取消申请"),
          okButtonProps: { danger: true },
          cancelText: translateUi("返回"),
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        }),
      ),
    );
    if (!confirmed) return;
    setCancelBusy(true);
    try {
      await procurementApi.cancel(id, data.version, values.reason);
      setCancelOpen(false);
      void message.success(translateUiText("申請已取消，原資料已保留"));
      await reload();
    } catch (error) {
      void message.error(errorMessage(error));
    } finally {
      setCancelBusy(false);
    }
  }
  const supplierLoader = useCallback(async () => {
    if (!can("rfq.read") || !can("suppliers.read")) return [];
    const rows: Supplier[] = [];
    let page = 1;
    let total = 0;
    do {
      const result = await suppliersApi.list(page++, 100);
      rows.push(...result.items);
      total = result.total;
    } while (rows.length < total);
    return rows.filter((s) => s.is_active);
  }, [can("rfq.read"), can("suppliers.read")]);
  const suppliers = useLoad(supplierLoader);
  const [supplierId, setSupplierId] = useState<number>();
  if (error)
    return (
      <Alert
        type="error"
        message={translateValue(error, translateUi)}
        action={
          <Button onClick={() => void reload()}>
            <LocalizedText text={"重试"} />
          </Button>
        }
      />
    );
  if (loading || !data)
    return (
      <Card>
        <Skeleton active />
      </Card>
    );
  const timing = deliveryTiming(data.required_delivery_date, data.status);
  return (
    <>
      <Breadcrumb
        className="work-breadcrumb"
        items={[
          {
            title: (
              <Link to="/procurement">
                <LocalizedText text={"工单中心"} />
              </Link>
            ),
          },
          { title: data.number },
        ]}
      />
      <PageHeader
        title={translateValue(data.title, translateUi)}
        subtitle={data.number}
        actions={
          <Space wrap>
            <Button
              onClick={async () => {
                if (await confirmLeaveUnsaved(modal)) {
                  if (window.history.state?.idx > 0) navigate(-1);
                  else navigate("/procurement");
                }
              }}
            >
              <LocalizedText text={"返回列表"} />
            </Button>
            <Button
              onClick={async () => {
                if (await confirmLeaveUnsaved(modal)) navigate(`/procurement/${id}/order`);
              }}
            >
              <LocalizedText text={"列印工单"} />
            </Button>
            {can("procurement.write") && (
              <Button
                disabled={!data.editable.header}
                onClick={async () => {
                  if (await confirmLeaveUnsaved(modal)) navigate(`/procurement/${id}/edit`);
                }}
              >
                <LocalizedText text={"编辑申请／生产单"} />
              </Button>
            )}
          </Space>
        }
      />
      <div className="work-order-overview" aria-label={translateUi("工单摘要")}>
        <div>
          <span className="metric-label">
            <LocalizedText text={"工单状态"} />
          </span>
          <Tag>{statuses[data.status] || data.status}</Tag>
        </div>
        <div>
          <span className="metric-label">
            <LocalizedText text={"生产来源"} />
          </span>
          <strong>{data.production_order_reference || translateUiText("待補錄")}</strong>
        </div>
        <div>
          <span className="metric-label">
            <LocalizedText text={"石料任务"} />
          </span>
          <strong>
            {data.items.length}
            <LocalizedText text={" 项"} />
          </strong>
        </div>
        <div>
          <span className="metric-label">
            <LocalizedText text={"要求交期"} />
          </span>
          <strong className={timing.overdue ? "text-danger" : undefined}>{timing.label}</strong>
        </div>
      </div>
      {historical ? (
        <>
          <Alert
            type="info"
            showIcon
            message={translateUi("旧版工单为历史唯读；原单据及批准保留，不自动沿用为正式PRD批准。")}
            description={
              <Link to="/work-orders">
                <LocalizedText text={"前往正式 v1.0 工单中心"} />
              </Link>
            }
          />
          <LegacyRecords id={id} />
        </>
      ) : (
        <WorkflowPanel
          key={id}
          requestId={id}
          suppliers={suppliers.data || []}
          onChanged={onWorkflowChanged}
        />
      )}
      <DetailsCollapse
        className="section-card"
        items={[
          {
            key: "source",
            label: translateUi("工单资料与来源"),
            children: (
              <Card
                title={translateUi("申请资料")}
                extra={
                  can("procurement.write") &&
                  data.editable.header && (
                    <Button
                      danger
                      onClick={async () => {
                        if (await confirmLeaveUnsaved(modal)) {
                          cancelForm.resetFields();
                          setCancelOpen(true);
                        }
                      }}
                    >
                      <LocalizedText text={"取消申请"} />
                    </Button>
                  )
                }
              >
                {!data.editable.header && (
                  <Alert type="info" message={translateValue(data.editable.reason, translateUi)} />
                )}
                <Descriptions
                  items={[
                    {
                      key: "production",
                      label: translateUi("生产单"),
                      children: data.production_order_reference || "待補錄",
                    },
                    {
                      key: "source",
                      label: translateUi("原申购／订购表"),
                      children: data.source_form_reference || "—",
                    },
                    {
                      key: "contact",
                      label: translateUi("申请人联络资料"),
                      children: data.applicant_contact || "—",
                    },
                    {
                      key: "date",
                      label: translateUi("要求交货日期"),
                      children: data.required_delivery_date || "未指定",
                    },
                    {
                      key: "created",
                      label: translateUi("建立日期"),
                      children: formatDate(data.created_at).slice(0, 10),
                    },
                    { key: "notes", label: translateUi("内部备注"), children: data.remarks || "—" },
                  ]}
                />
              </Card>
            ),
          },
        ]}
      />
      <Modal
        title={translateUi("取消申请（保留记录）")}
        open={cancelOpen}
        okText={translateUi("核对取消申请")}
        cancelText={translateUi("返回")}
        confirmLoading={cancelBusy}
        onOk={() => void cancelRequest()}
        onCancel={() => {
          if (!cancelBusy) setCancelOpen(false);
        }}
      >
        <Form form={cancelForm} layout="vertical">
          <Form.Item
            name="reason"
            label={translateUi("取消原因")}
            rules={[{ required: true, whitespace: true, message: translateUi("请填写取消原因") }]}
          >
            <Input.TextArea maxLength={1000} rows={3} />
          </Form.Item>
        </Form>
      </Modal>
      <DetailsCollapse
        className="section-card"
        items={[
          {
            key: "demand",
            label: translateUiText("原始石料需求（{value0} 項）", { value0: data.items.length }),
            children: (
              <Card title={translateUi("石料需求")}>
                <DetailsTable
                  rowKey="id"
                  dataSource={data.items}
                  pagination={false}
                  expandable={{
                    expandedRowRender: (item) => (
                      <Descriptions
                        column={{ xs: 1, md: 2 }}
                        items={[
                          {
                            key: "factory",
                            label: translateUi("参考厂价"),
                            children:
                              item.factory_price != null
                                ? `${item.factory_currency} ${item.factory_price}`
                                : "—",
                          },
                          {
                            key: "aux",
                            label: translateUi("辅助数量（不作结算）"),
                            children:
                              item.auxiliary_quantity != null
                                ? `${item.auxiliary_quantity} ${item.auxiliary_unit}`
                                : "—",
                          },
                          {
                            key: "refs",
                            label: translateUi("客户／柯打／款号"),
                            children: (item.demand_references || []).map((r, i) => (
                              <div key={i}>
                                {r.customer || "—"} ／ {r.order_reference || "—"} ／{" "}
                                {r.style_reference || "—"}
                              </div>
                            )),
                          },
                          {
                            key: "sourceNotes",
                            label: translateUi("原表补充说明"),
                            children: item.source_notes || "—",
                          },
                        ]}
                      />
                    ),
                  }}
                  scroll={{ x: 600 }}
                  columns={[
                    {
                      title: translateUi("石料类别"),
                      dataIndex: "category",
                      render: (v: Category) => categories[v],
                    },
                    { title: translateUi("描述"), dataIndex: "description" },
                    { title: translateUi("规格"), dataIndex: "specification" },
                    { title: translateUi("原表行号"), dataIndex: "source_line" },
                    { title: translateUi("形状"), dataIndex: "shape" },
                    { title: translateUi("尺码"), dataIndex: "size" },
                    { title: translateUi("级别"), dataIndex: "grade" },
                    {
                      title: translateUi("数量"),
                      dataIndex: "quantity",
                      render: (value: unknown) => formatStoneQuantity(value),
                    },
                    { title: translateUi("单位"), dataIndex: "unit" },
                  ]}
                />
              </Card>
            ),
          },
        ]}
      />
      {can("rfq.read") && !user?.roles.some((r) => r.startsWith("SITE_")) && (
        <Card title={translateUi("供应商询价单")} className="section-card">
          <p className="muted">
            <LocalizedText text={"选择供应商以预览可列印的英文询价单。此操作不会发送文件。"} />
          </p>
          {suppliers.error && (
            <Alert type="error" message={translateValue(suppliers.error, translateUi)} />
          )}
          <Space wrap>
            <Select
              placeholder={translateUi("请选择供应商")}
              loading={suppliers.loading}
              style={{ width: 280 }}
              value={supplierId}
              onChange={setSupplierId}
              options={suppliers.data?.map((s) => ({
                value: s.id,
                label: s.name,
              }))}
              showSearch
              optionFilterProp="label"
            />
            <Button
              type="primary"
              disabled={!supplierId}
              onClick={() => navigate(`/procurement/${id}/rfq?supplier_id=${supplierId}`)}
            >
              <LocalizedText text={"预览英文询价单"} />
            </Button>
          </Space>
        </Card>
      )}
    </>
  );
}
