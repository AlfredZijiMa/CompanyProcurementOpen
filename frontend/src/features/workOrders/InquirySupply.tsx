import { DetailsTable } from "../../components/DetailsTable";
import { ToggleAction } from "../../components/DetailsDisclosure";
import { stoneSummary } from "./stoneSummary";
import { translateUiText } from "../../i18n/LocalizedText";
import { stoneUnitOptions } from "./quantity";
import StoneQuantity from "./StoneQuantity";
import { stoneQuantityPrecision } from "./quantity";
import { useSearchParams } from "react-router-dom";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { useRef as useSubmissionRef } from "react";
import { Button, actionConfirmation } from "../../components/ActionButton";
import { useEffect, useState } from "react";
import { offlineConfirmation } from "./offlineConfirmation";
import { Alert, App, Card, Checkbox, Form, Input, InputNumber, Radio, Select, Space, Table } from "antd";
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
import { label, newKey } from "./domain";
import type { Dict, Row } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import { duplicateSource, replyItem } from "./inquiryReply";
import type { ReplyChoice } from "./inquiryReply";
import type { RoomClaim } from "./InquiryRoomTask";
import ClaimHandoff from "./ClaimHandoff";
import InquiryDraftReview from "./InquiryDraftReview";
import { formatStoneQuantity } from "./quantity";

export interface SupplyOffer {
  id: string;
  line_id: string;
  reply_id: string;
  room: string;
  actor_id: number;
  kind: "AVAILABLE" | "REWORK";
  source_reference: string;
  stone_type: string;
  description: string;
  shape?: string;
  size?: string;
  grade?: string;
  specification?: string;
  quantity: string;
  unit: string;
  input_quantity?: string;
  input_unit?: string;
  rework_plan?: string;
  target_specification?: string;
}
export interface Coverage {
  line_id: string;
  status: string;
  offered_quantity: string;
  confirmed_quantity: string;
  gap: string;
  fully_covered: boolean;
}
export const availabilityLabels: Record<string, string> = {
  NONE: "不具備",
  HAVE: "具備（舊回覆待補明細）",
  LEGACY_HAVE: "具備（待補明細）",
  AVAILABLE: "具備／可直接用",
  REWORK: "可改造",
  MIXED: "可用＋可改造",
  WAITING: "待石房回覆",
};
export const inquiryActive = (status: string) =>
  [
    "INTERNAL_REVIEW",
    "INQUIRY",
    "INQUIRY_REPLIED",
    "INQUIRY_TO_PURCHASE",
    "INQUIRY_READY_TO_CLOSE",
    "EXTERNAL_SIGNING",
    "EXTERNAL_READY",
    "EXTERNAL_RETURNED",
    "QUOTATION_READY",
    "QUOTING",
    "QUOTATION_REVIEW",
    "PRE_APPROVAL_READY",
  ].includes(status);

export function InquiryRoomReply({
  order,
  room,
  reload,
  supplement = false,
  internalCase,
  claim,
  claimToken,
  editable = true,
  onReleased,
  onReplied,
  onReviewChange,
}: {
  order: InquiryOrder;
  room: string;
  reload: () => Promise<void>;
  supplement?: boolean;
  internalCase?: Row;
  claim?: RoomClaim;
  claimToken?: string;
  editable?: boolean;
  onReleased?: () => void;
  onReplied?: (room: string) => void;
  onReviewChange?: (room: string, reviewing: boolean) => void;
}) {
  const translateUi = useTranslation();

  const lines = internalCase
    ? order.lines.filter((l) => (internalCase.data.line_ids as string[]).includes(l.id))
    : order.lines.filter(
        (l) =>
          !l.data.retain_confirmations &&
          (order.inquiry.room_targets?.[l.id] || order.inquiry.query_rooms).includes(room),
      );
  const [form] = Form.useForm();
  const results = Form.useWatch("results", form) as Record<string, ReplyChoice> | undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const { message, modal } = App.useApp();
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [dragging, setDragging] = useState<{ lineId: string; key: number } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  function endDrag() {
    setDragging(null);
    setDropTarget(null);
  }
  const [invalidFields, setInvalidFields] = useState<{ name: (string | number)[]; errors: string[] }[]>(
    [],
  );
  const [reviewed, setReviewed] = useState<Dict | undefined>(() =>
    internalCase?.data.review_pending
      ? (internalCase.data.draft as Dict)
      : claim?.review_pending
        ? claim.draft
        : undefined,
  );
  const [reviewVersion, setReviewVersion] = useState<number | undefined>(() =>
    internalCase?.data.review_pending || claim?.review_pending ? order.version : undefined,
  );
  useEffect(() => {
    if (reviewed && reviewVersion !== order.version) setReviewed(undefined);
  }, [order.version, reviewVersion, reviewed]);
  useEffect(() => {
    if (reviewed) document.getElementById(`room-check-review-${room}`)?.focus();
  }, [reviewed, room]);
  useEffect(() => {
    if (!internalCase) onReviewChange?.(room, !!reviewed);
    return () => {
      if (!internalCase) onReviewChange?.(room, false);
    };
  }, [reviewed, room, internalCase, onReviewChange]);
  useUnsavedChanges(dirty);
  const submitting = useSubmissionRef(false);
  async function send(values: Dict) {
    if (submitting.current) return "正在提交，請稍候";
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const entries = values.results as Record<string, ReplyChoice>;
      await api.post(
        `/work-inquiries/${order.id}/${internalCase ? "internal-check" : supplement ? "supplement-reply" : "reply"}`,
        {
          expected_version: order.version,
          room,
          comment: values.comment || "",
          ...(internalCase
            ? { case_id: internalCase.id, remarks: values.comment }
            : { claim_token: claimToken }),
          items: lines.map((l) => replyItem(l.id, entries[l.id])),
        },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      void message.success(
        internalCase
          ? translateUi("核查结果已提交")
          : translateUiText("石房查詢結果與可供石料明細已返回發起人。"),
      );
      window.dispatchEvent(new Event("notifications-updated"));
      await reload();
      if (!internalCase) onReplied?.(room);
      return "";
    } catch (e) {
      const detail = e instanceof Error && !("isAxiosError" in e) ? e.message : errorMessage(e);
      setError(detail);
      return detail;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  function review(values: Dict) {
    setError("");
    setInvalidFields([]);
    {
      const entries = values.results as Record<string, ReplyChoice>;
      const normalized = {
        ...values,
        results: Object.fromEntries(
          lines.map((line) => {
            const item = replyItem(line.id, entries[line.id]);
            return [
              line.id,
              {
                result: item.result === "NONE" ? "NONE" : "PRESENT",
                offers: item.offers,
                comment: item.comment,
              },
            ];
          }),
        ),
      };
      form.setFieldsValue(normalized);
      void saveDraft(false, null, normalized);
    }
  }
  async function saveDraft(release = false, target: number | null = null, reviewValues?: Dict) {
    setBusy(true);
    setError("");
    try {
      const response = await api.post<{ data: { version: number } }>(
        `/work-inquiries/${order.id}/${internalCase ? "internal-check-draft" : release ? "claim-release" : "claim-save"}`,
        {
          expected_version: order.version,
          draft: reviewValues || form.getFieldsValue(true),
          ...(internalCase
            ? { case_id: internalCase.id, review_pending: !!reviewValues }
            : {
                room,
                review_pending: !!reviewValues,
                claim_token: claimToken,
                ...(release ? { target_user_id: target } : {}),
              }),
        },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      await reload();
      if (release) onReleased?.();
      if (reviewValues) {
        setReviewVersion(response.data.data.version ?? order.version + 1);
        setReviewed(reviewValues);
      }
      void message.success(
        translateUi(
          reviewValues
            ? "核查结果已保存，请在预览中核对后确认提交。"
            : internalCase
              ? "具名核對草稿已暫存，尚未正式回覆。"
              : release
                ? "草稿已保存並交接；尚未正式回覆。"
                : "草稿已暫存，尚未正式回覆；鎖定期限不延長。",
        ),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function release() {
    let target: number | null = null;
    modal.confirm(
      actionConfirmation({
        centered: true,
        title: translateUi("保存草稿并释放／转派"),
        content: (
          <div>
            <p>
              <LocalizedText
                text={
                  "未填完也可以保存。释放后旧页不能再提交；指定同一石房人员时会立即锁定给对方24小时。"
                }
              />
            </p>
            <label htmlFor={`claim-transfer-${room}`}>
              <LocalizedText text={"交接对象"} />
            </label>
            <Select
              id={`claim-transfer-${room}`}
              aria-label={translateUi("交接对象")}
              defaultValue="ALL"
              style={{ width: "100%" }}
              options={[
                { value: "ALL", label: translateUi("全部同一石房人员（自由接手）") },
                ...(claim?.members || []).map((m) => ({ value: String(m.id), label: m.name })),
              ]}
              onChange={(v) => {
                target = v === "ALL" ? null : Number(v);
              }}
            />
          </div>
        ),
        okText: translateUi("保存并交接"),
        cancelText: translateUi("继续处理"),
        onOk: () => saveDraft(true, target),
      }),
    );
  }
  return (
    <>
      <Card
        hidden={!!reviewed}
        title={translateUi(supplement ? "{room}：补充可用石料明细" : "{room}：逐项查询及可用石料确认", {
          room: label(room),
        })}
        className="section-card"
      >
        <div hidden={!!reviewed}>
          <p>
            <LocalizedText text={"请逐项选择查询结果，具备时填写候选石料。"} />
          </p>
          {supplement && (
            <Alert
              type="info"
              showIcon
              message={translateUi("原有货回复缺少数量及明细，本次补充会保留原记录。")}
            />
          )}
          <div>
            <Form
              form={form}
              initialValues={internalCase ? (internalCase.data.draft as Dict | undefined) : claim?.draft}
              name={internalCase ? `internal-check-${internalCase.id}` : `inquiry-reply-${room}`}
              layout="vertical"
              disabled={busy || !editable}
              onValuesChange={() => setDirty(true)}
              scrollToFirstError
              onFinish={review}
              onFinishFailed={({ errorFields }) => {
                setFolded({});
                setInvalidFields(errorFields);
                setError("回覆尚未提交，請修正以下欄位。");
                requestAnimationFrame(() =>
                  document.getElementById(`inquiry-reply-errors-${internalCase?.id || room}`)?.focus(),
                );
              }}
            >
              {lines.map((line, index) => {
                const mode = results?.[line.id]?.result;
                const required =
                  Number(
                    internalCase
                      ? (internalCase.data.gaps as Record<string, string>)[line.id]
                      : line.quantity,
                  ) || 0;
                const supplied =
                  mode === "PRESENT"
                    ? (results?.[line.id]?.offers || []).reduce((sum, offer) => {
                        const value = Number(offer.quantity);
                        return (
                          sum +
                          (offer.unit === line.unit && Number.isFinite(value) && value > 0 ? value : 0)
                        );
                      }, 0)
                    : 0;
                const remaining = Math.max(0, Number((required - supplied).toFixed(4)));

                return (
                  <Card
                    key={line.id}
                    size="small"
                    className="section-card inquiry-supply-reply named-demand-card"
                    title={translateValue(
                      translateUiText("石料 {value0} · {value1} · {value2} {value3} {value4}", {
                        value0: index + 1,
                        value1: stoneSummary(line),
                        value2: internalCase ? "待補" : "需求",
                        value3: formatStoneQuantity(
                          internalCase
                            ? (internalCase.data.gaps as Record<string, string>)[line.id]
                            : line.quantity,
                          line.unit,
                        ),
                        value4: line.unit,
                      }),
                      translateUi,
                    )}
                  >
                    <Alert
                      className="section-card"
                      type={remaining > 0 ? "warning" : "success"}
                      showIcon
                      message={
                        <Space wrap size="large">
                          <span>
                            {translateUi(internalCase ? "本次待补数量" : "需求数量")}：
                            <strong>
                              <StoneQuantity value={required} unit={line.unit} />
                            </strong>
                          </span>
                          <span>
                            {translateUi("候选可供合计")}：
                            <strong>
                              <StoneQuantity value={supplied} unit={line.unit} />
                            </strong>
                          </span>
                          <span>
                            {translateUi("尚差数量")}：
                            <strong>
                              <StoneQuantity value={remaining} unit={line.unit} />
                            </strong>
                          </span>
                        </Space>
                      }
                      description={translateUi(
                        "候选可供量按当前填写的数量计算，实际采用量以后续确认为准。",
                      )}
                    />
                    <p>
                      {line.description} ·{" "}
                      {[line.data.shape, line.data.size, line.data.grade, line.data.specification]
                        .filter(Boolean)
                        .join("／")}
                    </p>
                    <Form.Item
                      name={["results", line.id, "result"]}
                      label={translateValue("本人查料是否找到符合需求的石料", translateUi)}
                      rules={[{ required: true, message: translateUi("请选择不具备或具备") }]}
                      extra={
                        <div className="inquiry-availability-help">
                          <span>
                            <LocalizedText text={"具备："} />
                            <strong>
                              <LocalizedText text={"可直接用／可改造"} />
                            </strong>
                            <LocalizedText text={"，请填下方明细。"} />
                          </span>
                          <span>
                            <LocalizedText text={"不具备："} />
                            <strong>
                              <LocalizedText text={"无可用或可改造石料"} />
                            </strong>
                            。
                          </span>
                        </div>
                      }
                    >
                      <Radio.Group
                        onChange={(e) => {
                          if (
                            e.target.value === "PRESENT" &&
                            !form.getFieldValue(["results", line.id, "offers"])?.length
                          )
                            form.setFieldValue(
                              ["results", line.id, "offers"],
                              [
                                {
                                  kind: "AVAILABLE",
                                  stone_type: line.stone_type,
                                  unit: line.unit,
                                  input_unit: line.unit,
                                  weight_unit: "CT",
                                  ...(!internalCase ? { supply_room: room } : {}),
                                },
                              ],
                            );
                        }}
                        options={[
                          { value: "NONE", label: translateUi("不具备") },
                          { value: "PRESENT", label: translateUi("具备") },
                        ]}
                      />
                    </Form.Item>
                    {mode === "PRESENT" && (
                      <Form.List
                        name={["results", line.id, "offers"]}
                        rules={[
                          {
                            validator: async (_, v) => {
                              if (!v?.length) throw Error("請新增至少一條候選石料明細");
                            },
                          },
                        ]}
                      >
                        {(fields, { add, remove, move }, { errors }) => (
                          <>
                            {fields.map((field) => {
                              const cardKey = line.id + "-" + field.key;
                              const collapsed = !!folded[cardKey];
                              const offer = results?.[line.id]?.offers?.[field.name];
                              const title = translateUiText("候選石料 {value0}", {
                                value0: field.name + 1,
                              });
                              const summary = [
                                offer?.stone_type || line.stone_type,
                                offer?.quantity && offer.quantity + " " + line.unit,
                                offer?.supply_room && label(offer.supply_room),
                              ]
                                .filter(Boolean)
                                .join(" · ");
                              const stockFields = (
                                <>
                                  <Form.Item
                                    name={[field.name, "source_reference"]}
                                    label={translateUi("库存／批号")}
                                    dependencies={[["results", line.id, "offers"]]}
                                    rules={[
                                      { max: 120 },
                                      {
                                        validator: async (_, value) => {
                                          if (
                                            duplicateSource(
                                              form.getFieldValue(["results", line.id, "offers"]) || [],
                                              field.name,
                                              value,
                                            )
                                          )
                                            throw new Error(
                                              translateUiText(
                                                "石料 {value0} 的候選來源重複；同一來源請合併數量，不同來源請填不同批號。",
                                                { value0: index + 1 },
                                              ),
                                            );
                                        },
                                      },
                                    ]}
                                  >
                                    <Input />
                                  </Form.Item>
                                  <Form.Item
                                    name={[field.name, "description"]}
                                    label={translateUi("品质描述")}
                                    rules={[{ max: 500 }]}
                                  >
                                    <Input />
                                  </Form.Item>
                                </>
                              );
                              const canSort = editable && !busy && fields.length > 1;
                              const card = (
                                <Card
                                  key={field.key}
                                  size="small"
                                  className="named-candidate-card"
                                  styles={collapsed ? { body: { display: "none" } } : undefined}
                                  title={
                                    <button
                                      type="button"
                                      className="named-candidate-toggle"
                                      aria-expanded={!collapsed}
                                      onClick={() =>
                                        setFolded((old) => ({ ...old, [cardKey]: !collapsed }))
                                      }
                                    >
                                      <strong>{title}</strong>
                                      <span>{summary}</span>
                                      <ToggleAction expanded={!collapsed} />
                                    </button>
                                  }
                                  extra={
                                    <>
                                      {canSort && (
                                        <>
                                          <Button
                                            type="text"
                                            icon={<ArrowUpOutlined />}
                                            disabled={field.name === 0}
                                            aria-label={translateUiText("上移第{value0}行", {
                                              value0: field.name + 1,
                                            })}
                                            onClick={() => move(field.name, field.name - 1)}
                                          />
                                          <Button
                                            type="text"
                                            icon={<ArrowDownOutlined />}
                                            disabled={field.name === fields.length - 1}
                                            aria-label={translateUiText("下移第{value0}行", {
                                              value0: field.name + 1,
                                            })}
                                            onClick={() => move(field.name, field.name + 1)}
                                          />
                                        </>
                                      )}
                                      <Button
                                        type="text"
                                        danger
                                        icon={<DeleteOutlined />}
                                        aria-label={translateValue(
                                          translateUiText("刪除候選石料 {value0}-{value1}", {
                                            value0: index + 1,
                                            value1: field.name + 1,
                                          }),
                                          translateUi,
                                        )}
                                        onClick={() => remove(field.name)}
                                      />
                                    </>
                                  }
                                >
                                  <div className="inquiry-candidate-quantity named-offer-fields">
                                    <Form.Item
                                      name={[field.name, "kind"]}
                                      label={translateUi("配石方式")}
                                      rules={[
                                        {
                                          required: true,
                                          message: translateUi("请选择可直接用或可改造"),
                                        },
                                      ]}
                                    >
                                      <Radio.Group
                                        className="named-method-choice"
                                        optionType="button"
                                        buttonStyle="solid"
                                        aria-label={translateUi("配石方式")}
                                        options={[
                                          { value: "AVAILABLE", label: translateUi("可直接用") },
                                          { value: "REWORK", label: translateUi("可改造") },
                                        ]}
                                      />
                                    </Form.Item>
                                    <Form.Item
                                      name={[field.name, "quantity"]}
                                      label={translateValue(
                                        results?.[line.id]?.offers?.[field.name]?.kind === "REWORK"
                                          ? "確認可供量（改造後可用量）"
                                          : "確認可供量",
                                        translateUi,
                                      )}
                                      rules={[{ required: true }]}
                                    >
                                      <InputNumber
                                        stringMode
                                        min={"0.01"}
                                        precision={stoneQuantityPrecision(line.unit)}
                                        style={{ width: "100%" }}
                                      />
                                    </Form.Item>
                                    <Form.Item
                                      name={[field.name, "unit"]}
                                      label={translateUi("可用量单位（与需求一致）")}
                                      rules={[{ required: true }]}
                                    >
                                      <Select options={[{ value: line.unit, label: line.unit }]} />
                                    </Form.Item>
                                    {internalCase ? (
                                      <Form.Item
                                        name={[field.name, "supply_room"]}
                                        label={translateUi("供料石房")}
                                        rules={[{ required: true }]}
                                      >
                                        <Select
                                          options={["LF", "PY", "GEM_FACTORY", "HK"].map((value) => ({
                                            value,
                                            label: label(value),
                                          }))}
                                        />
                                      </Form.Item>
                                    ) : (
                                      <Form.Item label={translateUi("供料石房")}>
                                        <Input
                                          readOnly
                                          value={label(room)}
                                          aria-label={translateUi("供料石房")}
                                        />
                                        <Form.Item
                                          hidden
                                          name={[field.name, "supply_room"]}
                                          initialValue={room}
                                        >
                                          <Input />
                                        </Form.Item>
                                      </Form.Item>
                                    )}
                                    <Form.Item
                                      name={[field.name, "stone_type"]}
                                      label={translateUi("实际石种")}
                                      rules={[{ required: true, whitespace: true, max: 120 }]}
                                    >
                                      <Input />
                                    </Form.Item>
                                    {offer?.kind === "REWORK" && (
                                      <>
                                        <Form.Item
                                          name={[field.name, "input_quantity"]}
                                          label={translateUi("改造原料数量")}
                                          rules={[{ required: true }]}
                                        >
                                          <InputNumber
                                            stringMode
                                            min={"0.01"}
                                            precision={stoneQuantityPrecision(
                                              results?.[line.id]?.offers?.[field.name]?.input_unit,
                                            )}
                                            style={{ width: "100%" }}
                                          />
                                        </Form.Item>
                                        <Form.Item
                                          name={[field.name, "input_unit"]}
                                          label={translateUi("原料单位")}
                                          rules={[{ required: true, whitespace: true, max: 30 }]}
                                        >
                                          <Select options={stoneUnitOptions} />
                                        </Form.Item>
                                      </>
                                    )}
                                  </div>
                                  <div className="named-offer-fields named-optional-fields">
                                    <small className="named-optional-caption">
                                      {translateUi("选填资料")}
                                    </small>
                                    <Form.Item name={[field.name, "weight"]} label={translateUi("重量")}>
                                      <InputNumber
                                        precision={2}
                                        min={0.01}
                                        stringMode
                                        style={{ width: "100%" }}
                                      />
                                    </Form.Item>
                                    <Form.Item
                                      name={[field.name, "weight_unit"]}
                                      label={translateUi("重量单位")}
                                    >
                                      <Select allowClear placeholder="CT" options={stoneUnitOptions} />
                                    </Form.Item>
                                    {stockFields}
                                    {(
                                      [
                                        ["shape", "形狀"],
                                        ["size", "實際尺碼"],
                                        ["grade", "級別"],
                                        ["specification", "實際規格"],
                                      ] as const
                                    ).map(([key, title]) => (
                                      <Form.Item
                                        key={key}
                                        name={[field.name, key]}
                                        label={translateValue(title, translateUi)}
                                        rules={[{ max: 500 }]}
                                      >
                                        <Input />
                                      </Form.Item>
                                    ))}
                                    {offer?.kind === "REWORK" && (
                                      <>
                                        <Form.Item
                                          name={[field.name, "rework_plan"]}
                                          label={translateUi("改造备注")}
                                          rules={[{ max: 4000 }]}
                                        >
                                          <Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} />
                                        </Form.Item>
                                        <Form.Item
                                          hidden
                                          name={[field.name, "target_specification"]}
                                          rules={[{ max: 500 }]}
                                        >
                                          <Input />
                                        </Form.Item>
                                      </>
                                    )}
                                  </div>
                                </Card>
                              );
                              const acceptsDrop =
                                canSort && dragging?.lineId === line.id && dragging.key !== field.key;
                              return (
                                <div
                                  key={field.key}
                                  className="named-candidate-row"
                                  data-drop-target={acceptsDrop && dropTarget === cardKey}
                                  onDragOver={(e) => {
                                    if (acceptsDrop) {
                                      e.preventDefault();
                                      e.dataTransfer.dropEffect = "move";
                                      setDropTarget(cardKey);
                                    }
                                  }}
                                  onDragLeave={(e) => {
                                    if (!e.currentTarget.contains(e.relatedTarget as Node))
                                      setDropTarget(null);
                                  }}
                                  onDrop={(e) => {
                                    if (!acceptsDrop) return;
                                    e.preventDefault();
                                    const from = fields.findIndex((f) => f.key === dragging.key);
                                    if (from >= 0) move(from, field.name);
                                    endDrag();
                                  }}
                                >
                                  <span
                                    className="stone-drag-handle"
                                    draggable={canSort}
                                    aria-hidden="true"
                                    onDragStart={(e) => {
                                      if (!canSort) {
                                        e.preventDefault();
                                        return;
                                      }
                                      e.dataTransfer.effectAllowed = "move";
                                      e.dataTransfer.setData("application/x-candidate-stone", cardKey);
                                      e.dataTransfer.setDragImage(
                                        e.currentTarget.parentElement!,
                                        12,
                                        20,
                                      );
                                      setDragging({ lineId: line.id, key: field.key });
                                    }}
                                    onDragEnd={endDrag}
                                  >
                                    <HolderOutlined />
                                  </span>
                                  {card}
                                </div>
                              );
                            })}
                            <Form.ErrorList errors={errors} />
                            <Button
                              icon={<PlusOutlined />}
                              block
                              type="dashed"
                              className="inquiry-add-stone named-add-candidate"
                              onClick={() => {
                                setFolded((old) => ({
                                  ...old,
                                  ...Object.fromEntries(
                                    fields.map((f) => [line.id + "-" + f.key, true]),
                                  ),
                                }));
                                add({
                                  kind: "AVAILABLE",
                                  stone_type: line.stone_type,
                                  unit: line.unit,
                                  input_unit: line.unit,
                                  weight_unit: "CT",
                                  ...(!internalCase ? { supply_room: room } : {}),
                                });
                              }}
                            >
                              <LocalizedText text={"新增候选石料明细"} />
                            </Button>
                          </>
                        )}
                      </Form.List>
                    )}
                    <Form.Item name={["results", line.id, "comment"]} label={translateUi("石料备注")}>
                      <Input.TextArea rows={2} maxLength={4000} />
                    </Form.Item>
                  </Card>
                );
              })}
              <Form.Item
                name="comment"
                label={translateValue("工单回复备注（选填）", translateUi)}
                extra={translateUi(offlineConfirmation.check)}
              >
                <Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={4000} />
              </Form.Item>
              {error && (
                <div
                  id={`inquiry-reply-errors-${internalCase?.id || room}`}
                  className="section-card"
                  tabIndex={-1}
                >
                  <Alert
                    type="error"
                    showIcon
                    role="alert"
                    message={translateValue(error, translateUi)}
                    description={translateValue(
                      invalidFields.length > 0 ? (
                        <ul>
                          {invalidFields.map((field, index) => (
                            <li key={index}>
                              <Button
                                type="link"
                                onClick={() => form.scrollToField(field.name, { focus: true })}
                              >
                                {field.errors.join("；")}
                              </Button>
                            </li>
                          ))}
                        </ul>
                      ) : undefined,
                      translateUi,
                    )}
                  />
                </div>
              )}
              <p className="task-submit-note">
                <LocalizedText text="提交后进入预览，核对并确认后才会正式回复发起人。" />
              </p>
              <Space wrap>
                <Button type="primary" htmlType="submit" loading={busy}>
                  <LocalizedText text="提交核查结果" />
                </Button>
                <Button onClick={() => void saveDraft()} loading={busy}>
                  <LocalizedText text={"暂存草稿"} />
                </Button>
              </Space>
              {!internalCase && <ClaimHandoff room={room} onRelease={release} />}
            </Form>
          </div>
        </div>
      </Card>
      {reviewed && (
        <section
          id={`room-check-review-${room}`}
          tabIndex={-1}
          className="room-check-review"
          aria-label={translateUi("覆核已保存的本石房核查结果")}
        >
          <InquiryDraftReview
            order={order}
            draft={false}
            reviewNotice={translateUi(
              internalCase
                ? "以下内容已保存，尚未提交。请逐项核对后确认回复。"
                : "正式提交即完成本石房核查及签回，外购时沿用本次结果。",
            )}
            pendingCheck={{ room, values: reviewed }}
            reviewContent={<>{error && <Alert type="error" showIcon message={translateUi(error)} />}</>}
            actions={
              <>
                <Button disabled={busy} onClick={() => setReviewed(undefined)}>
                  {translateUi("返回编辑")}
                </Button>
                <Button
                  type="primary"
                  loading={busy}
                  disabled={!editable || dirty || reviewVersion !== order.version}
                  onClick={async () => {
                    if (reviewed && !dirty && reviewVersion === order.version && !(await send(reviewed)))
                      setReviewed(undefined);
                  }}
                >
                  {translateUi(internalCase ? "确认提交核查结果" : "确认核查并签回")}
                </Button>
              </>
            }
          />
        </section>
      )}
    </>
  );
}

export function InquirySupply({
  order,
  reload,
  showCoverage = true,
  onClose,
  onInternal,
  closing = false,
}: {
  order: InquiryOrder;
  reload: () => Promise<void>;
  showCoverage?: boolean;
  onClose?: (archive: boolean) => void;
  onInternal?: () => void;
  closing?: boolean;
}) {
  const translateUi = useTranslation();

  const offers = (order.inquiry.offers || []).filter(
    (o) => !order.lines.find((l) => l.id === o.line_id)?.data.retain_confirmations,
  );
  const coverage = order.inquiry.coverage || [];
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { message, modal } = App.useApp();
  const [dirty, setDirty] = useState(false);
  const [params, setParams] = useSearchParams();
  const saveLock = useSubmissionRef(false);
  const saved =
    order.data.adoption_saved_round === order.inquiry.round || order.inquiry.adoptions.length > 0;
  const savedRemarks = String(
    order.data.adoption_saved_round === order.inquiry.round
      ? order.data.adoption_remarks || ""
      : order.inquiry.adoptions[0]?.data.remarks || "",
  );
  const closeReview = params.get("closeReview") === "1" && order.inquiry.can_close && !dirty;
  function setCloseReview(value: boolean) {
    const next = new URLSearchParams(params);
    if (value) next.set("closeReview", "1");
    else next.delete("closeReview");
    setParams(next);
  }
  useEffect(() => {
    if (closeReview) document.getElementById("non-purchase-close-review")?.focus();
  }, [closeReview]);

  const canConfirm =
    order.inquiry.is_owner &&
    ["INQUIRY", "INQUIRY_REPLIED", "INQUIRY_TO_PURCHASE", "INQUIRY_READY_TO_CLOSE"].includes(
      order.status,
    ) &&
    !order.inquiry.internal?.started;
  const editable = canConfirm && !!order.inquiry.adoption_started;
  const canContinueInternal =
    editable && !!order.inquiry.internal?.can_start && !!onInternal && !order.inquiry.can_close;
  useUnsavedChanges(editable && dirty);
  const adopted = Object.fromEntries(
    (order.inquiry.adoptions || []).map((a) => [String(a.data.offer_id), a.quantity]),
  );
  const initialAmounts = Object.fromEntries(
    offers.map((o) => [o.id, adopted[o.id] ?? (saved ? "0" : undefined)]),
  );
  function changed(values: Dict) {
    const quantities = (values.amounts as Record<string, unknown>) || {};
    return (
      String(values.remarks || "") !== savedRemarks ||
      offers.some((o) => {
        const value = quantities[o.id],
          baseline = initialAmounts[o.id];
        return value == null || value === ""
          ? value !== baseline
          : baseline == null || Number(value) !== Number(baseline);
      })
    );
  }

  const watchedAmounts = Form.useWatch("amounts", form) as Record<string, string | null> | undefined;
  const amounts = watchedAmounts || initialAmounts;
  const preview = order.lines.map((line) => {
    const candidates = offers.filter((o) => o.line_id === line.id);
    const invalid =
      editable &&
      candidates.some(
        (o) =>
          amounts[o.id] === undefined ||
          amounts[o.id] === null ||
          amounts[o.id] === "" ||
          !Number.isFinite(Number(amounts[o.id])) ||
          Number(amounts[o.id]) < 0 ||
          Number(amounts[o.id]) > Number(o.quantity),
      );
    const quantity =
      editable && !line.data.retain_confirmations
        ? candidates.reduce((sum, o) => sum + Number(amounts[o.id] || 0), 0)
        : Number(coverage.find((c) => c.line_id === line.id)?.confirmed_quantity || 0);
    const remaining = Math.round((Number(line.quantity) - quantity) * 10000) / 10000;
    return {
      ...line,
      adopted: invalid ? "待修正" : String(Math.round(quantity * 10000) / 10000),
      remaining,
      invalid,
    };
  });
  const adoptedAmounts = JSON.stringify(initialAmounts);
  useEffect(() => {
    if (!dirty) form.setFieldsValue({ amounts: JSON.parse(adoptedAmounts), remarks: savedRemarks });
  }, [adoptedAmounts, savedRemarks, dirty, form]);
  async function save(values: Dict) {
    if (saveLock.current || !dirty) return;
    saveLock.current = true;
    setBusy(true);
    setError("");
    try {
      const amounts = (values.amounts as Record<string, string>) || {};
      await api.post(
        `/work-inquiries/${order.id}/adopt`,
        {
          expected_version: order.version,
          remarks: values.remarks,
          allocations: offers
            .filter((o) => Number(amounts[o.id] || 0) > 0)
            .map((o) => ({ offer_id: o.id, quantity: amounts[o.id] })),
        },
        { headers: { "Idempotency-Key": newKey() } },
      );
      await reload();
      setDirty(false);
      void message.success(translateUi("配石採用數量已確認，需求缺口已重新計算。"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      saveLock.current = false;
      setBusy(false);
    }
  }
  function suggest() {
    const amounts: Record<string, string> = {};
    const remaining = Object.fromEntries(order.lines.map((l) => [l.id, Number(l.quantity)]));
    for (const offer of [...offers].sort(
      (a, b) => Number(a.kind === "REWORK") - Number(b.kind === "REWORK"),
    )) {
      const qty = Math.min(remaining[offer.line_id] || 0, Number(offer.quantity));
      amounts[offer.id] = String(qty);
      remaining[offer.line_id] = Math.max(
        0,
        Math.round((remaining[offer.line_id] - qty) * 10000) / 10000,
      );
    }
    form.setFieldsValue({ amounts, remarks: "已逐項核對可直接用／可改造石料，按需求確認採用數量。" });
    setDirty(changed(form.getFieldsValue(true)));
  }
  if (closeReview)
    return (
      <Card
        id="non-purchase-close-review"
        tabIndex={-1}
        title={translateUi("审阅非外购结案")}
        className="section-card"
      >
        <Alert
          className="section-card"
          type="success"
          showIcon
          message={translateUi("配石已保存，全部需求已覆盖。请核对以下内容后确认非外购结案。")}
        />
        <h3>
          {order.title} · {order.number}
        </h3>
        <Table
          rowKey="line_id"
          pagination={false}
          dataSource={coverage}
          scroll={{ x: 550 }}
          columns={[
            {
              title: translateUi("需求石料"),
              render: (_, c) => stoneSummary(order.lines.find((l) => l.id === c.line_id)),
            },
            {
              title: translateUi("需求量"),
              render: (_, c) => {
                const l = order.lines.find((l) => l.id === c.line_id);
                return <StoneQuantity value={l?.quantity} unit={l?.unit} />;
              },
            },
            {
              title: translateUi("已确认采用量"),
              render: (_, c) => {
                const l = order.lines.find((l) => l.id === c.line_id);
                return <StoneQuantity value={c.confirmed_quantity} unit={l?.unit} />;
              },
            },
            {
              title: translateUi("尚缺量"),
              render: (_, c) => {
                const l = order.lines.find((l) => l.id === c.line_id);
                return <StoneQuantity value={c.gap} unit={l?.unit} />;
              },
            },
          ]}
        />
        <h4>{translateUi("已保存的配石明细")}</h4>
        {order.inquiry.adoptions.map((allocation) => {
          const o = allocation.data.offer_snapshot as SupplyOffer;
          return (
            <Card
              key={allocation.id}
              size="small"
              className="section-card"
              title={o?.source_reference || translateUi("石料")}
            >
              <p>
                {stoneSummary(order.lines.find((l) => l.id === allocation.line_id))} · {label(o?.room)} ·{" "}
                {translateUi(o?.kind === "REWORK" ? "可改造" : "可直接用")}
              </p>
              <p>
                {o?.description} · <StoneQuantity value={allocation.quantity} unit={allocation.unit} />
              </p>
              {o?.kind === "REWORK" && (
                <>
                  <p>
                    {translateUi("改造方法及可行性确认")}：{o.rework_plan}
                  </p>
                  <p>
                    {translateUi("改造后可用规格／品质")}：{o.target_specification}
                  </p>
                </>
              )}
            </Card>
          );
        })}
        <p style={{ whiteSpace: "pre-wrap" }}>
          {translateUi("配石核对及采用说明")}：{savedRemarks || "—"}
        </p>
        <div className="section-card">
          <Space wrap>
            <Button disabled={closing} onClick={() => setCloseReview(false)}>
              {translateUi("返回编辑")}
            </Button>
            <Button
              type="primary"
              loading={closing}
              disabled={!order.inquiry.can_close || !onClose}
              onClick={() => onClose?.(true)}
            >
              {translateUi("确认非外购结案")}
            </Button>
          </Space>
        </div>
      </Card>
    );
  return (
    <>
      {showCoverage && coverage.length > 0 && (
        <Card title={translateUi("逐项可用状态与需求缺口")} className="section-card">
          <Table
            rowKey="line_id"
            pagination={false}
            dataSource={coverage}
            scroll={{ x: 850 }}
            columns={[
              {
                title: translateUi("原需求石料"),
                render: (_, s) => stoneSummary(order.lines.find((l) => l.id === s.line_id)),
              },
              {
                title: translateUi("状态"),
                render: (_, s) => (
                  <Tag color={s.fully_covered ? "green" : s.status === "NONE" ? "red" : "gold"}>
                    {availabilityLabels[s.status] || s.status}
                    {s.fully_covered ? translateUiText(" · 已全部找到可用") : ""}
                  </Tag>
                ),
              },
              {
                title: translateUi("需求量"),
                render: (_, s) => {
                  const l = order.lines.find((v) => v.id === s.line_id);
                  return `${formatStoneQuantity(l?.quantity)} ${l?.unit}`;
                },
              },
              {
                title: translateUi("石房提供量"),
                dataIndex: "offered_quantity",
                render: (value: unknown) => formatStoneQuantity(value),
              },
              {
                title: translateUi("已确认采用量"),
                dataIndex: "confirmed_quantity",
                render: (value: unknown) => formatStoneQuantity(value),
              },
              {
                title: translateUi("尚未覆盖／待采购"),
                dataIndex: "gap",
                render: (value: unknown) => formatStoneQuantity(value),
              },
            ]}
          />
          <p className="muted">
            <LocalizedText
              text={
                "可直接用与可改造可以合并覆盖同一需求；按发起人确认采用量抵扣，未采用的候选量不会重复计入。"
              }
            />
          </p>
          {order.status === "INQUIRY_TO_PURCHASE" && (
            <Alert
              type="warning"
              showIcon
              message={translateUi("仍有未满足需求，不能结案。缺口保留待下一步采购流程处理。")}
            />
          )}
          {order.inquiry.can_close && (
            <Alert
              type="success"
              showIcon
              message={translateUi(
                "全部需求已被确认的可直接用／可改造石料覆盖，可由发起人确认非外购结案。",
              )}
            />
          )}
        </Card>
      )}
      {offers.length > 0 && (
        <Card
          title={translateValue(
            editable ? "可用／可改造明細與採用確認" : "可用／可改造石料明細",
            translateUi,
          )}
          className="section-card"
        >
          {error && <Alert type="error" showIcon message={translateValue(error, translateUi)} />}
          {canConfirm && !editable && (
            <Button
              className="section-card"
              type="primary"
              loading={busy}
              onClick={() =>
                modal.confirm(
                  actionConfirmation({
                    centered: true,
                    title: translateUi("开始配石确认？"),
                    content: translateUi("开始后，石房不能再撤回本轮回复。"),
                    okText: translateUi("确认开始"),
                    cancelText: translateUi("取消"),
                    onOk: async () => {
                      setBusy(true);
                      try {
                        await api.post(
                          `/work-inquiries/${order.id}/adopt-start`,
                          { expected_version: order.version },
                          { headers: { "Idempotency-Key": newKey() } },
                        );
                        await reload();
                      } catch (e) {
                        setError(errorMessage(e));
                      } finally {
                        setBusy(false);
                      }
                    },
                  }),
                )
              }
            >
              <LocalizedText text={"开始配石确认"} />
            </Button>
          )}
          <Form
            form={form}
            name="inquiry-adoption"
            layout="vertical"
            disabled={busy || closing}
            initialValues={{ amounts: initialAmounts, remarks: savedRemarks }}
            scrollToFirstError={{ focus: true }}
            onValuesChange={(_, values) => {
              setDirty(changed(values));
              setError("");
            }}
            onFinish={(v) => void save(v)}
            onFinishFailed={() => setError("配石確認尚未保存，請修正標示的採用量或必填欄位。")}
          >
            <Card size="small" className="section-card" title={translateUi("配石后需求缺口")}>
              <p className="muted">
                {editable
                  ? translateUiText("依目前填寫的採用量即時計算；保存成功後才正式更新缺口。")
                  : translateUiText("依已保存的確認採用量顯示。")}
              </p>
              <Table
                size="small"
                rowKey="id"
                dataSource={preview}
                pagination={false}
                scroll={{ x: 550 }}
                columns={[
                  { title: translateUi("需求石料"), dataIndex: "stone_type" },
                  {
                    title: translateUi("需求量"),
                    render: (_, line) => <StoneQuantity value={line.quantity} unit={line.unit} />,
                  },
                  {
                    title: editable ? translateUiText("本次採用合計") : translateUiText("已確認採用量"),
                    render: (_, line) => (line.invalid ? "待修正" : `${line.adopted} ${line.unit}`),
                  },
                  {
                    title: translateUi("尚缺量"),
                    render: (_, line) => (
                      <Tag
                        color={
                          line.invalid || line.remaining < 0
                            ? "red"
                            : line.remaining === 0
                              ? "green"
                              : "orange"
                        }
                      >
                        {line.invalid
                          ? translateUiText("請填寫有效採用量")
                          : line.remaining < 0
                            ? translateUiText("超出需求 {value0} {value1}", {
                                value0: Math.abs(line.remaining),
                                value1: line.unit,
                              })
                            : `${formatStoneQuantity(line.remaining)} ${line.unit}`}
                      </Tag>
                    ),
                  },
                ]}
              />
            </Card>
            {editable && (
              <Space wrap className="section-card">
                <Button onClick={suggest}>
                  <LocalizedText text={"按需求带入建议采用量"} />
                </Button>
                <span className="muted">
                  <LocalizedText text={"先选用直接可用石料，再补可改造量；核对后仍须保存确认。"} />
                </span>
              </Space>
            )}
            {editable && (
              <p>
                <LocalizedText text={"每条候选的采用量均为必填；不采用请填 0，不可留空。"} />
              </p>
            )}
            <DetailsTable
              rowKey="id"
              dataSource={offers}
              pagination={false}
              scroll={{ x: 950 }}
              columns={[
                {
                  title: translateUi("需求石料／石房"),
                  render: (_, o) =>
                    `${stoneSummary(order.lines.find((l) => l.id === o.line_id))}／${label(o.room)}`,
                },
                {
                  title: translateUi("类型"),
                  render: (_, o) => (
                    <Tag color={o.kind === "AVAILABLE" ? "green" : "blue"}>
                      {availabilityLabels[o.kind]}
                    </Tag>
                  ),
                },
                {
                  title: translateUi("来源／实际石料"),
                  render: (_, o) => (
                    <Space direction="vertical">
                      <strong>{o.source_reference}</strong>
                      <span>{stoneSummary(o)}</span>
                      <span>
                        {[o.shape, o.size, o.grade, o.specification].filter(Boolean).join("／")}
                      </span>
                    </Space>
                  ),
                },
                {
                  title: translateUi("确认可用量"),
                  render: (_, o) => <StoneQuantity value={o.quantity} unit={o.unit} />,
                },
                {
                  title: editable ? translateUiText("採用量（必填）") : translateUiText("採用量"),
                  render: (_, o) =>
                    editable ? (
                      <Form.Item
                        name={["amounts", o.id]}
                        style={{ margin: 0 }}
                        rules={[
                          { required: true, message: translateUi("请填写采用量，不采用请填 0") },
                          {
                            validator: async (_, value) => {
                              if (
                                value !== undefined &&
                                value !== null &&
                                value !== "" &&
                                (!Number.isFinite(Number(value)) ||
                                  Number(value) < 0 ||
                                  Number(value) > Number(o.quantity))
                              )
                                throw Error(
                                  translateUiText("採用量須為 0 至 {value0} {value1}", {
                                    value0: formatStoneQuantity(o.quantity),
                                    value1: o.unit,
                                  }),
                                );
                            },
                          },
                        ]}
                      >
                        <InputNumber
                          aria-label={translateValue(
                            translateUiText("採用量 {value0}", { value0: o.source_reference }),
                            translateUi,
                          )}
                          aria-required="true"
                          placeholder={translateUi("请填采用量")}
                          stringMode
                          precision={stoneQuantityPrecision(o.unit)}
                          style={{ width: 150, maxWidth: "100%" }}
                        />
                      </Form.Item>
                    ) : (
                      `${initialAmounts[o.id] || "0"} ${o.unit}`
                    ),
                },
              ]}
              expandable={{
                expandedRowRender: (o) => (
                  <div>
                    <p>
                      <LocalizedText text={"确认人："} />
                      {order.people[String(o.actor_id)] || translateUiText("姓名資料待確認")}
                    </p>
                    {o.kind === "REWORK" ? (
                      <>
                        <p>
                          <LocalizedText text={"原料："} />
                          {formatStoneQuantity(o.input_quantity)} {o.input_unit}
                          <LocalizedText text={"；改造方法："} />
                          {o.rework_plan}
                        </p>
                        <p>
                          <LocalizedText text={"改造后规格："} />
                          {o.target_specification}
                          <LocalizedText text={"；确认可用量："} />
                          {formatStoneQuantity(o.quantity)} {o.unit}
                        </p>
                      </>
                    ) : (
                      <p>
                        <LocalizedText text={"石房确认可直接符合原需求使用。"} />
                      </p>
                    )}
                  </div>
                ),
              }}
            />
            {editable && (
              <Form.Item
                name="remarks"
                label={translateUi("配石核对及采用说明")}
                rules={[{ required: true, whitespace: true }]}
              >
                <Input.TextArea rows={2} maxLength={4000} />
              </Form.Item>
            )}
            {(editable || canContinueInternal || order.inquiry.can_close) && (
              <Space wrap>
                {editable && (
                  <Button
                    type={
                      (order.inquiry.can_close || canContinueInternal) && !dirty ? "default" : "primary"
                    }
                    htmlType="submit"
                    loading={busy}
                    disabled={!dirty || busy || closing}
                  >
                    <LocalizedText text={"保存配石确认"} />
                  </Button>
                )}
                {canContinueInternal && (
                  <Button
                    type="primary"
                    htmlType="button"
                    disabled={dirty || busy || closing}
                    onClick={onInternal}
                  >
                    <LocalizedText text={"下一步：具名核查／内调交收"} />
                  </Button>
                )}
                {canContinueInternal && (
                  <span className="muted">
                    {dirty
                      ? translateUiText("採用量或說明已修改，請先保存，再處理缺口。")
                      : translateUiText("配石已保存，仍有缺口；前往下一步核對並派給指定負責人。")}
                  </span>
                )}
                {order.inquiry.can_close && onClose && (
                  <Button
                    type="primary"
                    htmlType="button"
                    disabled={dirty || busy || closing}
                    onClick={() => setCloseReview(true)}
                  >
                    <LocalizedText text={"下一步：审阅非外购结案"} />
                  </Button>
                )}
                {order.inquiry.can_close && (
                  <span className="muted">
                    {dirty
                      ? translateUiText("採用量或說明已修改，請先保存，再確認結案。")
                      : translateUiText("配石已保存，全部需求已覆蓋，請前往審閱結案。")}
                  </span>
                )}
              </Space>
            )}
          </Form>
        </Card>
      )}
    </>
  );
}
