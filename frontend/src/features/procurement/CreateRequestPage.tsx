import { DetailsSummary } from "../../components/DetailsDisclosure";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "../workOrders/quantity";
import { stoneUnitOptions } from "../workOrders/quantity";
import QuantityInput from "../workOrders/QuantityInput";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button, actionConfirmation } from "../../components/ActionButton";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  App,
  Card,
  Col,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Descriptions,
  Spin,
  ConfigProvider,
} from "antd";
import { MinusCircleOutlined, PlusOutlined } from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";
import { useNavigate, useParams } from "react-router-dom";
import { procurementApi } from "../../api/resources";
import { errorMessage } from "../../api/client";
import { categories } from "../../constants/domain";
import { PageHeader } from "../../components/PageHeader";
import type { ProcurementInput } from "../../types";
import { useLoad } from "../../hooks/useLoad";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";

type Values = Omit<ProcurementInput, "required_delivery_date"> & {
  required_delivery_date?: Dayjs;
  change_reason?: string;
};
const required = [{ required: true, message: "請填寫此欄位" }];
const english = [...required, { pattern: /^[\x20-\x7E]+$/, message: "請使用英文填寫" }];
export default function CreateRequestPage() {
  const translateUi = useTranslation();

  const navigate = useNavigate();
  const { id } = useParams();
  const loader = useCallback(() => (id ? procurementApi.get(id) : Promise.resolve(undefined)), [id]);
  const loaded = useLoad(loader);
  const [form] = Form.useForm<Values>();
  const { message, modal } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [invalid, setInvalid] = useState<string[]>([]);
  const summary = useRef<HTMLDivElement>(null);
  const allowNavigation = useUnsavedChanges(dirty);
  useEffect(() => {
    if (error || invalid.length) summary.current?.focus();
  }, [error, invalid]);
  useEffect(() => {
    form.resetFields();
    setDirty(false);
    if (loaded.data)
      form.setFieldsValue({
        ...loaded.data,
        required_delivery_date: loaded.data.required_delivery_date
          ? dayjs(loaded.data.required_delivery_date)
          : undefined,
      });
  }, [loaded.data, form]);
  async function cancel() {
    if (busy) return;
    if (
      dirty &&
      !(await new Promise<boolean>((resolve) =>
        modal.confirm(
          actionConfirmation({
            title: translateUi("放弃未储存的变更？"),
            content: translateUi("已填写但未储存的资料将不会保留。"),
            okText: translateUi("放弃变更"),
            cancelText: translateUi("继续编辑"),
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
          }),
        ),
      ))
    )
      return;
    allowNavigation();
    setDirty(false);
    navigate(id ? `/procurement/${id}` : "/procurement");
  }
  async function submit(values: Values) {
    if (busy) return;
    setBusy(true);
    setError("");
    setInvalid([]);
    try {
      const confirmed = await new Promise<boolean>((resolve) =>
        modal.confirm(
          actionConfirmation({
            title: id ? translateUiText("確認儲存申請變更") : translateUiText("確認建立採購申請"),
            okText: translateUi("确认储存"),
            cancelText: translateUi("返回编辑"),
            width: 640,
            content: (
              <>
                <p>
                  <LocalizedText text={"请核对生产单及石料需求；取消不会储存任何资料。"} />
                </p>
                <Descriptions
                  column={1}
                  items={[
                    {
                      key: "production",
                      label: translateUi("生产单参考号码"),
                      children: values.production_order_reference,
                    },
                    {
                      key: "old",
                      label: translateUi("原生产单参考号码"),
                      children: loaded.data?.production_order_reference || "—",
                    },
                    { key: "title", label: translateUi("工单名称"), children: values.title },
                    {
                      key: "source",
                      label: translateUi("原申购／订购表号码"),
                      children: values.source_form_reference || "—",
                    },
                    {
                      key: "contact",
                      label: translateUi("申请人联络资料"),
                      children: values.applicant_contact || "—",
                    },
                    { key: "remarks", label: translateUi("内部备注"), children: values.remarks || "—" },
                    {
                      key: "date",
                      label: translateUi("要求交货日期"),
                      children: values.required_delivery_date?.format("YYYY/MM/DD") || "未指定",
                    },
                    {
                      key: "items",
                      label: translateUi("石料需求"),
                      children: values.items.map((item, index) => (
                        <div key={index}>
                          {item.description} · {categories[item.category]} ·{" "}
                          {formatStoneQuantity(item.quantity)} {item.unit} · {item.specification || "—"}
                          <details>
                            <DetailsSummary>
                              <LocalizedText text={"核对此项完整栏位"} />
                            </DetailsSummary>
                            <Descriptions
                              column={1}
                              items={[
                                {
                                  key: "line",
                                  label: translateUi("原表行号"),
                                  children: item.source_line || "—",
                                },
                                {
                                  key: "shape",
                                  label: translateUi("形状／尺码／级别"),
                                  children: `${item.shape || "—"} / ${item.size || "—"} / ${item.grade || "—"}`,
                                },
                                {
                                  key: "supplier",
                                  label: translateUi("供应商英文描述／规格／单位"),
                                  children: `${item.supplier_description} / ${item.supplier_specification || "—"} / ${item.supplier_unit}`,
                                },
                                {
                                  key: "price",
                                  label: translateUi("厂价（参考）"),
                                  children:
                                    item.factory_price != null
                                      ? `${item.factory_currency || "—"} ${item.factory_price}`
                                      : "—",
                                },
                                {
                                  key: "aux",
                                  label: translateUi("辅助数量"),
                                  children:
                                    item.auxiliary_quantity != null
                                      ? `${item.auxiliary_quantity} ${item.auxiliary_unit || "—"}`
                                      : "—",
                                },
                                {
                                  key: "refs",
                                  label: translateUi("客户／柯打／款号"),
                                  children:
                                    item.demand_references?.map((reference, i) => (
                                      <div key={i}>
                                        {reference.customer || "—"} / {reference.order_reference || "—"}{" "}
                                        / {reference.style_reference || "—"}
                                      </div>
                                    )) || "—",
                                },
                                {
                                  key: "notes",
                                  label: translateUi("原表补充说明"),
                                  children: item.source_notes || "—",
                                },
                              ]}
                            />
                          </details>
                        </div>
                      )),
                    },
                    {
                      key: "reason",
                      label: translateUi("更正原因"),
                      children: values.change_reason || "新申請",
                    },
                  ]}
                />
              </>
            ),
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
          }),
        ),
      );
      if (!confirmed) return;
      const { change_reason, ...input } = values;
      const payload = {
        ...input,
        workflow_mode: loaded.data?.workflow_mode || ("PHASE1" as const),
        required_delivery_date: values.required_delivery_date?.format("YYYY-MM-DD") || "",
      };
      const row =
        id && loaded.data
          ? await procurementApi.update(id, {
              ...payload,
              items: loaded.data.editable.items ? payload.items : undefined,
              version: loaded.data.version,
              change_reason: change_reason || "",
            })
          : await procurementApi.create(payload);
      allowNavigation();
      setDirty(false);
      void message.success(
        id ? translateUiText("採購申請變更已保存") : translateUiText("採購申請已建立"),
      );
      navigate(`/procurement/${row.id}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (id && loaded.loading) return <Spin />;
  if (loaded.error) return <Alert type="error" message={translateValue(loaded.error, translateUi)} />;
  if (id && loaded.data && !loaded.data.editable.header)
    return (
      <Alert
        type="warning"
        message={translateUi("此申请已锁定")}
        description={translateValue(loaded.data.editable.reason, translateUi)}
        action={
          <Button onClick={() => navigate(`/procurement/${id}`)}>
            <LocalizedText text={"返回申请"} />
          </Button>
        }
      />
    );
  return (
    <>
      <PageHeader
        title={translateValue(id ? "編輯需求工單" : "建立需求工單", translateUi)}
        subtitle={translateUiText("連結生產單與石料需求，接著完成四地庫存確認。")}
      />
      {(error || invalid.length > 0) && (
        <div ref={summary} tabIndex={-1} role="alert" className="form-error-summary">
          <strong>{error || translateUiText("請修正以下欄位")}</strong>
          {invalid.map((name) => (
            <div key={name}>
              <Button type="link" onClick={() => form.scrollToField(name.split("."), { focus: true })}>
                {name}
              </Button>
            </div>
          ))}
        </div>
      )}
      <Form
        layout="vertical"
        form={form}
        disabled={busy}
        onValuesChange={() => setDirty(true)}
        scrollToFirstError
        onFinishFailed={({ errorFields }) =>
          setInvalid(errorFields.map((field) => field.name.join(".")))
        }
        onFinish={submit}
        initialValues={{
          items: [
            {
              category: "GEMSTONE",
              unit: "粒",
              supplier_unit: "pcs",
              quantity: 1,
            },
          ],
        }}
      >
        <Card title={translateUi("申请资料")}>
          {id && (
            <Form.Item label={translateUi("更正原因")} name="change_reason" rules={required}>
              <Input.TextArea rows={2} maxLength={1000} />
            </Form.Item>
          )}
          <Form.Item
            label={translateUi("生产单参考号码")}
            name="production_order_reference"
            rules={required}
            extra={translateUiText("流程起點；相同號碼會連結既有生產單。")}
          >
            <Input maxLength={80} />
          </Form.Item>
          <Row gutter={24}>
            <Col xs={24} md={12}>
              <Form.Item label={translateUi("原申购／订购表号码")} name="source_form_reference">
                <Input maxLength={100} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item label={translateUi("申请人联络资料")} name="applicant_contact">
                <Input maxLength={120} />
              </Form.Item>
            </Col>
            <Col xs={24} md={16}>
              <Form.Item label={translateUi("工单名称")} name="title" rules={required}>
                <Input maxLength={200} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item label={translateUi("要求交货日期")} name="required_delivery_date">
                <DatePicker format="YYYY/MM/DD" placeholder="yyyy/mm/dd" style={{ width: "100%" }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item label={translateUi("内部备注")} name="remarks">
            <Input.TextArea maxLength={4000} rows={3} />
          </Form.Item>
        </Card>
        <Card title={translateUi("石料需求")} className="section-card">
          {id && !loaded.data?.editable.items && (
            <Alert type="warning" message={translateValue(loaded.data?.editable.reason, translateUi)} />
          )}
          <fieldset
            disabled={busy || Boolean(id && !loaded.data?.editable.items)}
            style={{ border: 0, padding: 0, minWidth: 0 }}
          >
            <ConfigProvider componentDisabled={busy || Boolean(id && !loaded.data?.editable.items)}>
              <Alert
                type="info"
                showIcon
                message={translateUi("供应商文件栏位请使用英文；内部备注不会出现在询价单上。")}
              />
              <Form.List name="items">
                {(fields, { add, remove }) => (
                  <>
                    {fields.map((field) => (
                      <div className="item-form" key={field.key}>
                        <Space className="item-form-heading">
                          <strong>
                            <LocalizedText text={"需求项目 "} />
                            {field.name + 1}
                          </strong>
                          {fields.length > 1 && (
                            <Button
                              type="text"
                              danger
                              icon={<MinusCircleOutlined />}
                              onClick={() =>
                                modal.confirm(
                                  actionConfirmation({
                                    title: translateUi("确定移除此石料项目？"),
                                    okText: translateUi("移除"),
                                    cancelText: translateUi("取消"),
                                    onOk: () => {
                                      remove(field.name);
                                      setDirty(true);
                                    },
                                  }),
                                )
                              }
                            >
                              <LocalizedText text={"移除"} />
                            </Button>
                          )}
                        </Space>
                        <Row gutter={20}>
                          {(
                            [
                              ["source_line", "原表行號", 40],
                              ["shape", "形狀", 100],
                              ["size", "尺碼", 100],
                              ["grade", "級別", 100],
                            ] as const
                          ).map(([name, label, limit]) => (
                            <Col xs={24} md={6} key={name}>
                              <Form.Item
                                label={translateValue(label, translateUi)}
                                name={[field.name, name]}
                              >
                                <Input maxLength={limit} />
                              </Form.Item>
                            </Col>
                          ))}
                          <Col xs={24} md={8}>
                            <Form.Item
                              label={translateUi("石料类别")}
                              name={[field.name, "category"]}
                              rules={required}
                            >
                              <Select
                                options={Object.entries(categories).map(([value, label]) => ({
                                  value,
                                  label,
                                }))}
                              />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={8}>
                            <Form.Item
                              label={translateUi("石料描述")}
                              name={[field.name, "description"]}
                              rules={required}
                            >
                              <Input maxLength={300} />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={8}>
                            <Form.Item label={translateUi("规格")} name={[field.name, "specification"]}>
                              <Input maxLength={300} />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={8}>
                            <Form.Item
                              label={translateUi("数量")}
                              name={[field.name, "quantity"]}
                              rules={required}
                            >
                              <QuantityInput
                                unitPath={["items", field.name, "unit"]}
                                min={0.01}
                                max={9999999999}
                                precision={4}
                                style={{ width: "100%" }}
                              />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={8}>
                            <Form.Item
                              label={translateUi("单位")}
                              name={[field.name, "unit"]}
                              rules={required}
                            >
                              <Select options={stoneUnitOptions} />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={8}>
                            <Form.Item
                              label={translateUi("供应商文件单位（英文）")}
                              name={[field.name, "supplier_unit"]}
                              rules={english}
                            >
                              <Input maxLength={30} />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={12}>
                            <Form.Item
                              label={translateUi("供应商文件描述（英文）")}
                              name={[field.name, "supplier_description"]}
                              rules={english}
                            >
                              <Input maxLength={300} />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={12}>
                            <Form.Item
                              label={translateUi("供应商文件规格（英文）")}
                              name={[field.name, "supplier_specification"]}
                              rules={[
                                {
                                  pattern: /^[\x20-\x7E]*$/,
                                  message: translateUi("请使用英文填写"),
                                },
                              ]}
                            >
                              <Input maxLength={300} />
                            </Form.Item>
                          </Col>
                        </Row>
                        <Row gutter={20}>
                          <Col xs={24} md={6}>
                            <Form.Item
                              label={translateUi("厂价（参考）")}
                              name={[field.name, "factory_price"]}
                            >
                              <InputNumber
                                min={0}
                                max={9999999999}
                                precision={4}
                                stringMode
                                style={{ width: "100%" }}
                              />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={6}>
                            <Form.Item
                              label={translateUi("厂价币别")}
                              name={[field.name, "factory_currency"]}
                              dependencies={[["items", field.name, "factory_price"]]}
                              rules={[
                                {
                                  validator: async (_, currency) => {
                                    const price = form.getFieldValue([
                                      "items",
                                      field.name,
                                      "factory_price",
                                    ]);
                                    if (
                                      (price !== undefined && price !== null && price !== "") !==
                                      Boolean(currency)
                                    )
                                      throw new Error(translateUiText("廠價與幣別須一同填寫"));
                                  },
                                },
                              ]}
                            >
                              <Select
                                allowClear
                                options={["CNY", "HKD", "USD"].map((value) => ({ value, label: value }))}
                              />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={6}>
                            <Form.Item
                              label={translateUi("辅助数量")}
                              name={[field.name, "auxiliary_quantity"]}
                            >
                              <QuantityInput
                                unitPath={["items", field.name, "auxiliary_unit"]}
                                min={0.01}
                                max={9999999999}
                                stringMode
                                style={{ width: "100%" }}
                              />
                            </Form.Item>
                          </Col>
                          <Col xs={24} md={6}>
                            <Form.Item
                              label={translateUi("辅助数量单位")}
                              name={[field.name, "auxiliary_unit"]}
                              dependencies={[["items", field.name, "auxiliary_quantity"]]}
                              rules={[
                                {
                                  validator: async (_, unit) => {
                                    const quantity = form.getFieldValue([
                                      "items",
                                      field.name,
                                      "auxiliary_quantity",
                                    ]);
                                    if (
                                      (quantity !== undefined &&
                                        quantity !== null &&
                                        quantity !== "") !== Boolean(unit?.trim())
                                    )
                                      throw new Error(translateUiText("輔助數量與單位須一同填寫"));
                                  },
                                },
                              ]}
                              extra={translateUiText("例如 CT 以外的粒數；不自動換算或改變結算數量。")}
                            >
                              <Select options={stoneUnitOptions} />
                            </Form.Item>
                          </Col>
                        </Row>
                        <Form.List
                          name={[field.name, "demand_references"]}
                          rules={[
                            {
                              validator: async (_, references) => {
                                if (
                                  references?.some(
                                    (reference: {
                                      customer?: string;
                                      order_reference?: string;
                                      style_reference?: string;
                                    }) =>
                                      !reference.customer?.trim() &&
                                      !reference.order_reference?.trim() &&
                                      !reference.style_reference?.trim(),
                                  )
                                )
                                  throw new Error(
                                    translateUiText(
                                      "每項參考至少填寫客名、柯打 NO 或款號；不用的參考請移除",
                                    ),
                                  );
                              },
                            },
                          ]}
                        >
                          {(references, { add: addReference, remove: removeReference }, { errors }) => (
                            <>
                              {references.map((reference) => (
                                <Row gutter={20} key={reference.key}>
                                  {(
                                    [
                                      ["customer", "客名"],
                                      ["order_reference", "柯打 NO"],
                                      ["style_reference", "款號"],
                                    ] as const
                                  ).map(([name, label]) => (
                                    <Col xs={24} md={7} key={name}>
                                      <Form.Item
                                        label={translateValue(label, translateUi)}
                                        name={[reference.name, name]}
                                      >
                                        <Input maxLength={120} />
                                      </Form.Item>
                                    </Col>
                                  ))}
                                  <Col xs={24} md={3}>
                                    <Button
                                      onClick={() =>
                                        modal.confirm(
                                          actionConfirmation({
                                            title: translateUi("确定移除此需求参考？"),
                                            okText: translateUi("移除"),
                                            cancelText: translateUi("取消"),
                                            onOk: () => {
                                              removeReference(reference.name);
                                              setDirty(true);
                                            },
                                          }),
                                        )
                                      }
                                    >
                                      <LocalizedText text={"移除参考"} />
                                    </Button>
                                  </Col>
                                </Row>
                              ))}
                              <Button
                                icon={<PlusOutlined />}
                                disabled={references.length >= 100}
                                onClick={() => addReference({})}
                              >
                                <LocalizedText text={"新增客户／柯打／款号参考"} />
                              </Button>
                              <Form.ErrorList errors={errors} />
                            </>
                          )}
                        </Form.List>
                        <Form.Item
                          label={translateUi("原表补充说明")}
                          name={[field.name, "source_notes"]}
                          extra={translateUiText(
                            "保留原表續行、價格單位及其他註記；這些內部資料不會傳到英文詢價單。",
                          )}
                        >
                          <Input.TextArea rows={2} maxLength={4000} />
                        </Form.Item>
                      </div>
                    ))}
                    <Button
                      icon={<PlusOutlined />}
                      onClick={() =>
                        add({
                          category: "OTHER",
                          quantity: 1,
                          unit: "粒",
                          supplier_unit: "pcs",
                        })
                      }
                      disabled={fields.length >= 100}
                    >
                      <LocalizedText text={"新增石料项目"} />
                    </Button>
                  </>
                )}
              </Form.List>
            </ConfigProvider>
          </fieldset>
        </Card>
        <Space className="form-actions">
          <Button type="primary" htmlType="submit" loading={busy}>
            {id ? translateUiText("儲存變更") : translateUiText("儲存草稿")}
          </Button>
          <Button disabled={busy} onClick={() => void cancel()}>
            <LocalizedText text={"取消"} />
          </Button>
        </Space>
      </Form>
    </>
  );
}
