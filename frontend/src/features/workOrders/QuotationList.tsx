import OperationDateInput from "../../components/OperationDateInput";
import { DetailsCollapse, DetailsSummary } from "../../components/DetailsDisclosure";
import { supplierDisplay } from "./supplierDisplay";
import { translateUiText } from "../../i18n/LocalizedText";
import Input from "../../components/DateInput";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button, actionConfirmation } from "../../components/ActionButton";
import { Fragment, useState } from "react";
import { Alert, App, Form, InputNumber, Select, Space } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  HolderOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import { api, errorMessage } from "../../api/client";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { newKey } from "./domain";
import type { Dict, Line } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import type { QuotationPacket } from "./InquiryQuotations";

const fields = [
  "supplier_name",
  "contact",
  "price",
  "currency",
  "unit",
  "quotation_date",
  "channel",
  "reference",
  "valid_until",
  "delivery_terms",
  "remarks",
];
export default function QuotationList({
  order,
  packet,
  line,
  reload,
  onSaved,
  onCancel,
}: {
  order: InquiryOrder;
  packet: QuotationPacket;
  line: Line;
  reload: () => Promise<void>;
  onSaved?: (count: number) => void;
  onCancel?: () => void;
}) {
  const translateUi = useTranslation();

  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState<number>();
  const [drop, setDrop] = useState<number>();
  const endDrag = () => {
    setDrag(undefined);
    setDrop(undefined);
  };
  const { modal, message } = App.useApp();
  useUnsavedChanges(dirty);
  const rows = Form.useWatch("quotes", form) as Dict[] | undefined;
  const saved = packet.quotes
    .filter((q) => q.line_id === line.id && q.status === "RECORDED")
    .sort((a, b) => Number(a.data.position ?? 999) - Number(b.data.position ?? 999));
  const drafts = packet.data.quotation_drafts as Record<string, Dict> | undefined;
  const oldDraft = drafts?.[`${line.id}:quote`];
  const initial = drafts?.[`${line.id}:quote-list`] || {
    quotes: [
      ...saved
        .filter((q) => q.id !== oldDraft?.supersedes_id)
        .map((q) => ({ id: q.id, ...Object.fromEntries(fields.map((k) => [k, q.data[k] ?? ""])) })),
      ...(oldDraft
        ? [
            {
              ...Object.fromEntries(fields.map((k) => [k, oldDraft[k] ?? ""])),
              id: oldDraft.supersedes_id || undefined,
            },
          ]
        : []),
    ],
  };
  const removesSaved = saved.some(
    (q) => !((rows || initial.quotes) as Dict[]).some((row) => row.id === q.id),
  );
  const fresh = () => ({
    currency: "HKD",
    unit: line.category === "DIAMOND" ? "CT" : line.unit,
    quotation_date: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Hong_Kong" }),
    channel: "微信",
  });
  async function save() {
    if (busy) return;
    if (!form.getFieldValue("quotes")?.length) {
      setError("请至少填写一笔供应商报价");
      return;
    }
    try {
      await form.validateFields();
    } catch {
      setError("請修正列表中標紅的必填欄位。");
      return;
    }
    const values = form.getFieldsValue(true) as Dict;
    const commit = async () => {
      setBusy(true);
      setError("");
      try {
        await api.post(
          `/work-inquiries/${order.id}/quotation-quotes`,
          { packet_id: packet.id, line_id: line.id, expected_version: order.version, ...values },
          { headers: { "Idempotency-Key": newKey() } },
        );
        setDirty(false);
        await reload();
        onSaved?.((values.quotes as Dict[]).length);
        void message.success(translateUi("全部報價及排序已保存，請繼續核對選商。"));
        window.dispatchEvent(new Event("notifications-updated"));
      } catch (e) {
        setError(errorMessage(e));
        throw e;
      } finally {
        setBusy(false);
      }
    };
    if (!removesSaved) {
      try {
        await commit();
      } catch {
        /* Error remains beside the list. */
      }
    } else
      modal.confirm(
        actionConfirmation(
          {
            title: translateUi("统一保存供应商报价？"),
            content: translateUi(
              "本列表的新增、修改、删除及排序将一起保存。历史报价保留；报价内容或数目改变后，须重新核对品质及选商。",
            ),
            okText: translateUi("确认保存"),
            cancelText: translateUi("返回编辑"),
            onOk: commit,
          },
          removesSaved ? "delete" : "submit",
        ),
      );
  }
  // Form.Item needs its input as the direct child to bind its value.
  const field = (
    index: number,
    key: string,
    title: string,
    required = false,
    control: React.ReactNode = <Input maxLength={500} />,
  ) => (
    <Form.Item
      name={[index, key]}
      label={translateValue(title, translateUi)}
      rules={
        required
          ? [{ required: true, message: translateUiText("請填寫{value0}", { value0: title }) }]
          : []
      }
    >
      {control}
    </Form.Item>
  );
  return (
    <Form
      form={form}
      name={`quotation-quotation-quote-${packet.id}-${line.id}`}
      initialValues={initial}
      disabled={busy}
      onValuesChange={() => setDirty(true)}
      layout="vertical"
    >
      <fieldset className="excel-dependent-fields" disabled={busy} aria-busy={busy}>
        <p>
          <LocalizedText
            text={
              "直接在列表编辑各家报价；拖动排序手柄或使用上下按钮。完成后统一保存。删除及排序在保存后才生效。"
            }
          />
        </p>
        {error && (
          <Alert role="alert" showIcon type="error" message={translateValue(error, translateUi)} />
        )}
        <Form.List name="quotes">
          {(items, { add, remove, move }) => (
            <>
              <div
                className={`quotation-edit-list${drag !== undefined ? " is-dragging" : ""}`}
                onDragOver={(e) => {
                  if (drag === undefined) {
                    e.dataTransfer.dropEffect = "none";
                    return;
                  }
                  e.dataTransfer.dropEffect = "none";
                  setDrop(undefined);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(undefined);
                }}
              >
                <div className="quotation-drag-status" role="status">
                  {drag !== undefined &&
                    translateUi(
                      drop !== undefined && drop !== drag && drop !== drag + 1
                        ? "松开卡片即可调整顺序"
                        : "请拖到绿色放置区域",
                    )}
                </div>
                {items.length === 0 && (
                  <p>
                    <LocalizedText text={"尚未新增报价，请点击下方「新增供应商报价」。"} />
                  </p>
                )}
                {items.map((r) => {
                  const row = rows?.[r.name];
                  const lowest =
                    Number(row?.price) > 0 &&
                    !rows?.some(
                      (other) =>
                        other.currency === row?.currency &&
                        Number(other.price) > 0 &&
                        Number(other.price) < Number(row?.price),
                    );
                  const slot = (index: number) => (
                    <div
                      className={`quotation-drop-slot${drop === index && drag !== undefined && index !== drag && index !== drag + 1 ? " is-target" : ""}`}
                      onDragOver={(e) => {
                        if (drag === undefined || busy) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setDrop(index);
                        e.dataTransfer.dropEffect =
                          index === drag || index === drag + 1 ? "none" : "move";
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (drag !== undefined && !busy && index !== drag && index !== drag + 1) {
                          move(drag, index > drag ? index - 1 : index);
                          setDirty(true);
                        }
                        endDrag();
                      }}
                    >
                      {drop === index &&
                        drag !== undefined &&
                        index !== drag &&
                        index !== drag + 1 &&
                        translateUi("松开卡片即可调整顺序")}
                    </div>
                  );
                  return (
                    <Fragment key={r.key}>
                      {slot(r.name)}
                      <section
                        className={`quotation-edit-card${drag === r.name ? " is-lifted" : ""}`}
                        aria-label={translateValue(
                          translateUiText("供應商報價 {value0}", { value0: r.name + 1 }),
                          translateUi,
                        )}
                        onDragOver={(e) => {
                          if (drag === undefined || busy) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (drag === r.name) {
                            setDrop(undefined);
                            e.dataTransfer.dropEffect = "none";
                            return;
                          }
                          const rect = e.currentTarget.getBoundingClientRect();
                          const index = e.clientY < rect.top + rect.height / 2 ? r.name : r.name + 1;
                          setDrop(index);
                          e.dataTransfer.dropEffect =
                            index === drag || index === drag + 1 ? "none" : "move";
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (
                            drag !== undefined &&
                            drop !== undefined &&
                            !busy &&
                            drop !== drag &&
                            drop !== drag + 1
                          ) {
                            move(drag, drop > drag ? drop - 1 : drop);
                            setDirty(true);
                          }
                          endDrag();
                        }}
                      >
                        <span
                          draggable={!busy}
                          role="img"
                          aria-label={translateValue(
                            translateUiText("拖動第{value0}行排序", { value0: r.name + 1 }),
                            translateUi,
                          )}
                          className="quotation-drag-handle"
                          onDragStart={(e) => {
                            e.dataTransfer.setData("application/x-stone-quotation", String(r.name));
                            e.dataTransfer.effectAllowed = "move";
                            const card = e.currentTarget.closest("section")!;
                            e.dataTransfer.setDragImage(card, 24, 24);
                            setDrag(r.name);
                          }}
                          onDragEnd={endDrag}
                        >
                          <HolderOutlined />
                        </span>
                        <div className="quotation-edit-card-header">
                          <div className="quotation-edit-card-title">
                            <strong>
                              <LocalizedText text={"供应商报价 "} />
                              {r.name + 1}
                            </strong>
                            {lowest && (
                              <Tag color="blue">
                                <LocalizedText text={"本列表同币种最低价"} />
                              </Tag>
                            )}
                          </div>
                          <Space wrap>
                            <Button
                              aria-label={translateValue(
                                translateUiText("上移第{value0}行", { value0: r.name + 1 }),
                                translateUi,
                              )}
                              icon={<ArrowUpOutlined />}
                              disabled={busy || r.name === 0}
                              onClick={() => {
                                move(r.name, r.name - 1);
                                setDirty(true);
                              }}
                            >
                              <LocalizedText text={"上移"} />
                            </Button>
                            <Button
                              aria-label={translateValue(
                                translateUiText("下移第{value0}行", { value0: r.name + 1 }),
                                translateUi,
                              )}
                              icon={<ArrowDownOutlined />}
                              disabled={busy || r.name === items.length - 1}
                              onClick={() => {
                                move(r.name, r.name + 1);
                                setDirty(true);
                              }}
                            >
                              <LocalizedText text={"下移"} />
                            </Button>
                            <Button
                              danger
                              icon={<DeleteOutlined />}
                              onClick={() => {
                                remove(r.name);
                                setDirty(true);
                              }}
                            >
                              <LocalizedText text={"删除"} />
                            </Button>
                          </Space>
                        </div>
                        <Form.Item name={[r.name, "id"]} hidden>
                          <Input />
                        </Form.Item>
                        <div className="quotation-edit-fields quotation-edit-identity">
                          {field(
                            r.name,
                            "supplier_name",
                            "供應商公司名稱",
                            true,
                            <Input maxLength={200} />,
                          )}
                          {field(
                            r.name,
                            "contact",
                            "聯絡人／方式（選填）",
                            false,
                            <Input maxLength={200} />,
                          )}
                        </div>
                        <div className="quotation-edit-fields">
                          {field(
                            r.name,
                            "price",
                            "單價",
                            true,
                            <InputNumber
                              stringMode
                              min="0.0001"
                              precision={4}
                              style={{ width: "100%" }}
                            />,
                          )}
                          {field(
                            r.name,
                            "currency",
                            "幣種",
                            true,
                            <Select
                              options={["HKD", "CNY", "USD", "EUR", "JPY", "GBP"].map((value) => ({
                                value,
                                label: value,
                              }))}
                            />,
                          )}
                          {field(r.name, "unit", "計價單位", true, <Input readOnly />)}
                          {field(r.name, "quotation_date", "報價日期", true, <OperationDateInput />)}
                          {field(r.name, "channel", "詢價渠道", true, <Input maxLength={100} />)}
                          {field(r.name, "reference", "報價溝通記錄／參考", true)}
                        </div>
                        <details className="quotation-edit-optional">
                          <DetailsSummary>
                            <LocalizedText text={"选填资料"} />
                          </DetailsSummary>
                          <div className="quotation-edit-fields">
                            {field(
                              r.name,
                              "valid_until",
                              "有效期至",
                              false,
                              <OperationDateInput
                                references={[
                                  { label: "报价日期", date: rows?.[r.name]?.quotation_date },
                                ]}
                              />,
                            )}
                            {field(r.name, "delivery_terms", "交期／供貨條件")}
                            {field(
                              r.name,
                              "remarks",
                              "備註",
                              false,
                              <Input.TextArea rows={2} maxLength={4000} />,
                            )}
                          </div>
                        </details>
                      </section>
                      {r.name === items.length - 1 && slot(items.length)}
                    </Fragment>
                  );
                })}
              </div>
              <Space wrap className="section-card">
                <Button
                  icon={<PlusOutlined />}
                  disabled={busy || items.length >= 100}
                  onClick={() => {
                    add(fresh());
                    setDirty(true);
                  }}
                >
                  <LocalizedText text={"新增供应商报价"} />
                </Button>
                <Button
                  intent={removesSaved ? "delete" : "submit"}
                  type="primary"
                  loading={busy}
                  disabled={!items.length}
                  onClick={() => void save()}
                >
                  <LocalizedText text={"保存报价并下一步"} />
                </Button>
                {onCancel && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      if (dirty)
                        modal.confirm(
                          actionConfirmation(
                            {
                              title: translateUi("放弃本次未保存修改？"),
                              okText: translateUi("放弃修改"),
                              cancelText: translateUi("继续编辑"),
                              onOk: () => {
                                setDirty(false);
                                onCancel();
                              },
                            },
                            "recall",
                          ),
                        );
                      else onCancel();
                    }}
                  >
                    <LocalizedText text={"取消编辑"} />
                  </Button>
                )}
              </Space>
            </>
          )}
        </Form.List>
        {packet.quotes.some((q) => q.line_id === line.id && q.status === "SUPERSEDED") && (
          <DetailsCollapse
            items={[
              {
                key: "history",
                label: translateUi("查看历史报价（不参与目前比价）"),
                children: packet.quotes
                  .filter((q) => q.line_id === line.id && q.status === "SUPERSEDED")
                  .map((q) => (
                    <p key={q.id}>
                      {supplierDisplay(q.data.supplier_name)}：{String(q.data.price)}{" "}
                      {String(q.data.currency)}／{line.unit} ·{" "}
                      {q.data.removed_at ? translateUiText("已移除") : translateUiText("已更正")}
                    </p>
                  )),
              },
            ]}
          />
        )}
      </fieldset>
    </Form>
  );
}
