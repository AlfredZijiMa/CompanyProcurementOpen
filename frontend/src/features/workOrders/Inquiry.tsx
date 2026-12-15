import { DetailsCollapse } from "../../components/DetailsDisclosure";
import RecallActions from "./RecallActions";
import { workflowNodeDetails } from "./workflowNodeDetails";
import WorkAreaTabLabel from "./WorkAreaTabLabel";
import { workAreaProgress } from "./workAreaProgress";
import WorkflowProgressDetails from "./WorkflowProgressDetails";
import { workOrderReturnTarget } from "./workOrderReturn";
import WorkOrderContextDrawer, {
  alignOperation,
  WorkOrderContextButton,
} from "./WorkOrderContextDrawer";
import { stoneSummary } from "./stoneSummary";
import InquiryStoneList from "./InquiryStoneList";
import { prepareStoneNotes, saveStoneNotes } from "./stoneEntryNotes";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatDateTime } from "../../utils/dateFormat";
import Input from "../../components/DateInput";
import SubmissionError from "../../components/SubmissionError";
import PoReference from "./PoReference";
import DiamondOfflineEntry from "./DiamondOfflineEntry";
import StoneQuantity from "./StoneQuantity";
import { stoneQuantityPrecision } from "./quantity";
import { syncDispatchRooms } from "./dispatchRooms";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import DocumentAccess from "./DocumentAccess";
import type { SavedReviews } from "./SubmissionReview";
import InquiryDraftReview from "./InquiryDraftReview";
import WorkMoreActions from "./WorkMoreActions";
import { sectionGuidance } from "./taskWorkspace";
import { Button, actionConfirmation } from "../../components/ActionButton";
import { useCallback, useEffect, useRef, useState } from "react";
import SupplierSupplements, { type SupplementState, hasSupplementDraft } from "./SupplierSupplements";
import { DraftActivity } from "./SupplementSelection";
import {
  Alert,
  App,
  Breadcrumb,
  Card,
  Checkbox,
  Empty,
  Form,
  Grid,
  Progress,
  Select,
  Space,
  Spin,
  Steps,
  Table,
  Tabs,
} from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { ArrowLeftOutlined, ExclamationCircleOutlined } from "@ant-design/icons";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api, errorMessage } from "../../api/client";
import { PageHeader } from "../../components/PageHeader";
import { useUnsavedChanges, confirmLeaveUnsaved } from "../../hooks/useUnsavedChanges";
import { label, newKey } from "./domain";
import { useMetadata } from "./WorkMetadata";
import type { Dict, Metadata, Order, Row } from "./domain";
import { InquirySupply, availabilityLabels, inquiryActive } from "./InquirySupply";
import type { Coverage, SupplyOffer } from "./InquirySupply";
import WorkPoolLink from "./WorkPoolLink";
import InternalSourcing from "./InternalSourcing";
import InquiryRoomTask from "./InquiryRoomTask";
import type { RoomClaim } from "./InquiryRoomTask";
import type { InternalState } from "./InternalSourcing";
import ExternalApplication from "./ExternalApplication";
import type { ExternalState, WorkflowProgress } from "./ExternalApplication";
import PurchasePaper from "./PurchasePaper";
import InquiryExcel from "./InquiryExcel";
import { excelBatchProblem, excelRows } from "./excelImport";
import { detailSnapshot } from "./inquiryDetailState";
import type { ExcelPreview, ExcelImportRecord } from "./excelImport";
import { canProcessInquiry, canHandleQuotation, documentUrl, taskSection } from "./documentNavigation";
import StaticOrderDocument from "./StaticOrderDocument";
import InquiryQuotations from "./InquiryQuotations";
import type { QuotationState } from "./InquiryQuotations";
import InquiryApprovals, { canHandleApproval } from "./InquiryApprovals";
import type { ApprovalState } from "./InquiryApprovals";
import InquiryFulfilment, { canHandleFulfilment } from "./InquiryFulfilment";
import InquiryBilling, { canHandleBilling } from "./InquiryBilling";
import type { BillingState } from "./InquiryBilling";
import type { FulfilState } from "./InquiryFulfilment";
import WorkArchive from "./WorkArchive";

interface Item {
  key: string;
  id?: string;
  saved: boolean;
  category: string;
  stone_type: string;
  description: string;
  quantity: string;
  unit: string;
  shape?: string;
  size?: string;
  grade?: string;
  specification?: string;
  query_rooms?: string[];
  retain_confirmations?: boolean;
  selling_price_text?: string;
  customer?: string;
  order_reference?: string;
  style?: string;
  order_date?: string;
  due_date?: string;
  request_note?: string;
}
import DiamondCase, { type DiamondState } from "./DiamondCase";
import { type CombinedState } from "./CombinedSettlement";
export interface InquiryOrder extends Order {
  can_delete?: boolean;
  inquiry: {
    combined_settlement?: CombinedState | null;
    diamond_case?: DiamondState | null;
    is_owner: boolean;
    creator: string;
    query_rooms: string[];
    round: number;
    external?: ExternalState | null;
    quotation?: QuotationState;
    approval?: ApprovalState;
    fulfilment?: FulfilState;
    billing?: BillingState;
    workflow_progress?: WorkflowProgress;
    room_targets?: Record<string, string[]>;
    excel_imports?: ExcelImportRecord[];
    claims?: Record<string, RoomClaim>;
    internal?: InternalState;
    completed_rooms: string[];
    reply_rooms: string[];
    progress: { room: string; status: string; members?: string[]; can_remind?: boolean }[];
    replies: Row[];
    submission_reviews?: SavedReviews;
    supplement_rooms: string[];
    can_recall?: boolean;
    adoption_started?: boolean;
    recall_reply_rooms?: string[];
    offers: SupplyOffer[];
    coverage: Coverage[];
    adoptions: Row[];
    can_close: boolean;
  };
}
const statusText: Record<string, string> = {
  DRAFT: "草稿",
  WITHDRAWN: "已撤回",
  INQUIRY: "石房查詢中",
  INTERNAL_REVIEW: "具名找料／內調核對中",
  INQUIRY_REPLIED: "待發起人確認配石",
  INQUIRY_READY_TO_CLOSE: "需求已覆蓋，待結案",
  INQUIRY_TO_PURCHASE: "仍有缺口，待採購",
  CLOSED_STOCK: "可用／可改造配石完成結案",
};
function payloadItems(items: Item[]) {
  return items.map(({ key: _key, saved: _saved, ...value }) => saveStoneNotes(value));
}
function DispatchRoomNotice({
  rooms,
  submitting = false,
  lines = [],
}: {
  rooms: string[];
  submitting?: boolean;
  lines: { stone_type: string; query_rooms?: string[] }[];
}) {
  const translateUi = useTranslation();

  return (
    <Alert
      type="warning"
      showIcon
      message={translateUi("请核对派发石房，避免送错处理人员")}
      description={
        <>
          <p>
            {submitting
              ? translateUiText("正式提交後，工單將分發給以下石房，接收石房會收到通知和待辦。")
              : translateUiText("儲存僅保存草稿，不會派發；正式提交時會使用以下派發範圍。")}
          </p>
          <p>
            <strong>
              <LocalizedText text={"已选 "} />
              {rooms.length}
              <LocalizedText text={" 个石房："} />
              {rooms.length ? rooms.map(label).join("、") : translateUiText("尚未選擇")}
            </strong>
          </p>
          {lines.map((line, i) =>
            line.query_rooms?.length &&
            [...line.query_rooms].sort().join() !== [...rooms].sort().join() ? (
              <p key={i}>
                <strong>
                  {i + 1}. {line.stone_type}：{line.query_rooms.map(label).join("、")}
                </strong>
              </p>
            ) : null,
          )}
          <p>
            <LocalizedText text={"如有选错，请返回修改后再确认。"} />
          </p>
        </>
      }
    />
  );
}
export function InquiryEditor({
  initial,
  meta,
  onSaved,
}: {
  initial?: InquiryOrder;
  meta: Metadata;
  onSaved: (id: string) => void;
}) {
  const translateUi = useTranslation();

  const [form] = Form.useForm();
  const [detailsForm] = Form.useForm();
  const { message, modal } = App.useApp();
  const [items, setItems] = useState<Item[]>(() =>
    initial
      ? (initial.lines
          .map((l) => ({
            key: l.id,
            id: l.id,
            saved: true,
            category: l.category,
            stone_type: l.stone_type,
            description: l.description,
            quantity: l.quantity || "",
            unit: l.unit || "",
            ...Object.fromEntries(
              Object.entries(l.data).filter(([k]) =>
                [
                  "shape",
                  "size",
                  "grade",
                  "specification",
                  "selling_price_text",
                  "customer",
                  "order_reference",
                  "style",
                  "order_date",
                  "due_date",
                  "request_note",
                  "diamond_origin",
                  "query_rooms",
                  "retain_confirmations",
                ].includes(k),
              ),
            ),
          }))
          .map(prepareStoneNotes) as Item[])
      : [],
  );
  const detailRows = Form.useWatch("lines", detailsForm) as Item[] | undefined;
  const rows = detailRows || items;
  const diamondOnly = rows.length > 0 && rows.every((r) => r.category === "DIAMOND");
  const dispatchOptions = meta.rooms.filter((r) => !diamondOnly || r !== "GEM_FACTORY");

  const [savedDetailSnapshot, setSavedDetailSnapshot] = useState(() => detailSnapshot(items));
  const [detailValidationAttempt, setDetailValidationAttempt] = useState(0);
  const [detailsConfirmed, setDetailsConfirmed] = useState(!!initial);
  const detailsModified = detailSnapshot(rows) !== savedDetailSnapshot;
  const detailsSaved = detailsConfirmed && !detailsModified;

  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [excelImports, setExcelImports] = useState<ExcelImportRecord[]>([]);
  const [excelPending, setExcelPending] = useState(false);
  const [excelProcessing, setExcelProcessing] = useState(false);
  const orderSaveBlocked = excelPending || !detailsSaved || !rows.length;
  const orderSaveLabel = excelPending
    ? "请先确认带入或移除Excel文件"
    : !detailsSaved || !rows.length
      ? "请先保存石料明细"
      : "储存工单";
  const knownHashes = [...(initial?.inquiry.excel_imports || []), ...excelImports].map((p) => p.sha256);
  const allow = useUnsavedChanges(dirty || excelPending);
  const defaultRoom = String(
    initial?.data.demand_room ||
      meta.bindings.find((b) => ["ROOM", "REQUESTER"].includes(b.role) && meta.rooms.includes(b.room))
        ?.room ||
      "LF",
  );
  const [demandRoom, setDemandRoom] = useState(defaultRoom);
  const [queryRooms, setQueryRooms] = useState<string[]>(
    (initial?.data.dispatch_rooms as string[] | undefined) ||
      initial?.inquiry.query_rooms ||
      meta.rooms.filter((r) => r !== defaultRoom),
  );
  const visibleRooms = queryRooms.filter((r) => dispatchOptions.includes(r));

  useEffect(() => {
    const current = (detailsForm.getFieldValue("lines") || items) as Item[];
    const next = syncDispatchRooms(current, queryRooms, false);
    if (JSON.stringify(current) !== JSON.stringify(next)) detailsForm.setFieldValue("lines", next);
  }, [queryRooms, items, detailsForm]);
  function detailsChanged() {
    setDirty(true);
  }
  function requireSavedDetails() {
    const current = (detailsForm.getFieldValue("lines") || items) as Item[];
    if (detailsConfirmed && current.length && detailSnapshot(current) === savedDetailSnapshot)
      return true;
    setError("請先保存石料明細，再儲存工單。");
    return false;
  }
  function importExcel(
    previews: ExcelPreview[],
    mode: "append" | "replace",
    headerIndex: number | null,
  ): string | void {
    const selected = headerIndex !== null ? previews[headerIndex] : undefined;
    const problem = excelBatchProblem(
      previews,
      knownHashes,
      initial || !selected ? demandRoom : undefined,
    );
    if (problem) return problem;
    if (knownHashes.length + previews.length > 100) return "每張工單最多記錄100份Excel帶入資料。";
    const current = (detailsForm.getFieldValue("lines") || []) as Item[];
    const nonempty = current.filter((r) =>
      Object.entries(r).some(
        ([k, v]) =>
          !["key", "id", "saved", "category", "unit"].includes(k) &&
          v !== "" &&
          v !== undefined &&
          v !== null,
      ),
    );
    const incoming = previews.flatMap(excelRows).map((line) =>
      prepareStoneNotes({
        ...line,
        description: String(line.description || ""),
        key: newKey(),
        saved: false,
      }),
    ) as unknown as Item[];
    const next = [...(mode === "append" ? nonempty : []), ...incoming];
    if (next.length > 100) return "帶入後超過100條石料，請減少明細或選擇取代方式。";
    if (selected) {
      const { query_rooms, demand_room, ...header } = selected.header;
      form.setFieldsValue(
        Object.fromEntries(Object.entries(header).filter(([, v]) => v !== "" && v !== undefined)),
      );
      if (demand_room && !initial) setDemandRoom(String(demand_room));
      if (Array.isArray(query_rooms) && query_rooms.length) setQueryRooms(query_rooms as string[]);
      else if (demand_room && !initial) setQueryRooms(meta.rooms.filter((r) => r !== demand_room));
    }
    detailsForm.setFieldValue("lines", next);
    setItems(next);
    detailsChanged();
    setError("");
    setExcelImports((old) => [
      ...old,
      ...previews.map((p) => ({ sha256: p.sha256, filename: p.filename, line_count: p.lines.length })),
    ]);
  }
  async function save(values: Dict) {
    if (busy || excelProcessing || !requireSavedDetails()) return;
    if (excelPending) {
      setError("上傳區尚有未確認文件；請先確認帶入或移除，再儲存工單。");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const validated = await detailsForm.validateFields();
      const saved = (validated.lines as Item[]).map((item) => ({ ...item, saved: true }));
      const effectiveRooms = [...new Set(saved.flatMap((item) => item.query_rooms || []))];
      const confirmed = await new Promise<boolean>((resolve) =>
        modal.confirm(
          actionConfirmation({
            centered: true,
            title: translateUi("储存前，请确认派发石房"),
            content: <DispatchRoomNotice rooms={effectiveRooms} lines={saved} />,
            okText: translateUi("确认储存"),
            cancelText: translateUi("返回修改"),
            onOk: () => {
              resolve(true);
            },
            onCancel: () => {
              resolve(false);
            },
          }),
        ),
      );
      if (!confirmed) return;
      setItems(saved);
      const payload = {
        ...values,
        demand_room: demandRoom,
        query_rooms: effectiveRooms,
        lines: payloadItems(saved),
        expected_version: initial?.version || 0,
        excel_imports: excelImports,
      };
      const response = await api[initial ? "patch" : "post"]<{ data: InquiryOrder }>(
        initial ? `/work-inquiries/${initial.id}` : "/work-inquiries",
        payload,
        { headers: { "Idempotency-Key": newKey() } },
      );
      setDirty(false);
      allow();
      void message.success(translateUi("工單已儲存；確認後才會正式提交派發。"));
      onSaved(response.data.data.id);
    } catch (e) {
      const fields = (e as { errorFields?: { name: (string | number)[] }[] }).errorFields;
      if (fields) {
        setDetailValidationAttempt((value) => value + 1);
        setError("請完成石料明細中標示的欄位，再儲存工單。");
      } else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Alert
        className="section-card"
        type="info"
        showIcon
        message={translateUi("按原订购表填写需求；先查石，仍有缺口才申购。")}
      />
      {error && (
        <SubmissionError
          type="error"
          showIcon
          role="alert"
          message={translateValue(error, translateUi)}
        />
      )}
      {(!initial || ["DRAFT", "REVISION_DRAFT"].includes(initial.status)) && (
        <InquiryExcel
          orderId={initial?.id}
          version={initial?.version}
          knownHashes={knownHashes}
          onPendingChange={setExcelPending}
          onProcessingChange={setExcelProcessing}
          hasContent={rows.some(
            (r) => !!r.stone_type?.trim() || !!r.description?.trim() || Number(r.quantity) > 0,
          )}
          onApply={importExcel}
        />
      )}
      <div
        className={`inquiry-entry-forms${excelProcessing ? " inquiry-entry-forms-loading" : ""}`}
        inert={excelProcessing}
        aria-busy={excelProcessing}
      >
        {!!excelImports.length && (
          <Alert
            className="section-card"
            type="info"
            showIcon
            message={translateUi(
              "Excel资料已带入，原档不保存。请自行检查下方工单内容是否正确，再保存及正式提交。",
            )}
          />
        )}
        <Card title={translateUi("工单资料")} className="section-card">
          <Form
            form={form}
            name="inquiry-header"
            layout="vertical"
            initialValues={
              initial
                ? { title: initial.title, source_reference: initial.source_reference, ...initial.data }
                : { title: translateUi("石料查询"), demand_room: defaultRoom }
            }
            onValuesChange={() => setDirty(true)}
            onFinish={(v) => void save(v)}
            onFinishFailed={() => setError("請完成工單必填欄位。")}
          >
            <div className="v1-form-grid">
              <Form.Item
                name="title"
                label={translateUi("工单标题")}
                rules={[{ required: true, whitespace: true, max: 200 }]}
              >
                <Input />
              </Form.Item>
              <Form.Item name="document_date" label={translateUi("日期（选填）")}>
                <Input type="date" />
              </Form.Item>
              <Form.Item
                name="source_reference"
                label={translateUi("訂購表 PO／來源單號（如 PO001）")}
                rules={[{ required: true, whitespace: true, max: 100 }]}
              >
                <Input />
              </Form.Item>
              <Form.Item label={translateUi("需求工厂／石房")}>
                <Select
                  aria-label={translateUi("需求工厂／石房")}
                  value={demandRoom}
                  disabled={!!initial}
                  options={[
                    ...new Set(
                      meta.bindings
                        .filter(
                          (b) => ["ROOM", "REQUESTER"].includes(b.role) && meta.rooms.includes(b.room),
                        )
                        .map((b) => b.room),
                    ),
                  ].map((r) => ({ value: r, label: label(r) }))}
                  onChange={(r) => {
                    setDemandRoom(r);
                    setQueryRooms(meta.rooms.filter((v) => v !== r));
                    setDirty(true);
                  }}
                />
              </Form.Item>
              <Form.Item
                name="applicant_phone"
                label={translateUi("申请人联络电话（选填）")}
                rules={[{ max: 60 }]}
              >
                <Input type="tel" />
              </Form.Item>
            </div>
            <Form.Item name="comment" label={translateUi("申请备注")}>
              <Input.TextArea rows={2} maxLength={4000} />
            </Form.Item>
            <DetailsCollapse
              items={[
                {
                  key: "bulk-dispatch",
                  label: translateUi("批量修改派发石房（选用）"),
                  children: (
                    <section className="inquiry-dispatch-rooms" aria-label={translateUi("派发石房核对")}>
                      <Alert
                        type="warning"
                        showIcon
                        message={translateUi("各石料按类别预选石房，可逐条调整")}
                        description={translateUi(
                          "仅点击「套用至全部石料」才会覆盖每条石料的派发设置。保存后正式提交才会派发。",
                        )}
                      />
                      <Form.Item label={translateUi("批量派发石房")}>
                        <Space wrap>
                          <Checkbox
                            checked={visibleRooms.length === dispatchOptions.length}
                            indeterminate={
                              visibleRooms.length > 0 && visibleRooms.length < dispatchOptions.length
                            }
                            onChange={(e) => {
                              setQueryRooms(e.target.checked ? dispatchOptions : []);
                              setDirty(true);
                            }}
                          >
                            <LocalizedText text={"全选"} />
                          </Checkbox>
                          <Checkbox.Group
                            value={visibleRooms}
                            options={dispatchOptions.map((r) => ({ value: r, label: label(r) }))}
                            onChange={(v) => {
                              setQueryRooms(v as string[]);
                              setDirty(true);
                            }}
                          />
                        </Space>
                      </Form.Item>
                      <p role="status">
                        <strong>
                          <LocalizedText text={"已选 "} />
                          {visibleRooms.length}
                          <LocalizedText text={" 个石房："} />
                          {visibleRooms.length
                            ? visibleRooms.map(label).join("、")
                            : translateUiText("尚未選擇，請至少選擇一個石房")}
                        </strong>
                      </p>
                      <Button
                        disabled={!visibleRooms.length || !rows.length}
                        onClick={() => {
                          detailsForm.setFieldValue(
                            "lines",
                            syncDispatchRooms(
                              detailsForm.getFieldValue("lines") || items,
                              visibleRooms,
                              true,
                            ),
                          );
                          setDirty(true);
                        }}
                      >
                        {translateUi("套用至全部石料")}
                      </Button>
                    </section>
                  ),
                },
              ]}
            />
          </Form>
        </Card>
        <Card
          className="section-card inquiry-details"
          title={
            <Space wrap>
              <span>
                <LocalizedText text={"石料明细"} />
              </span>
              <Tag>{rows.length}</Tag>
              <Tag color={detailsSaved ? "green" : "gold"}>
                {translateUi(detailsSaved ? "已保存" : "待保存")}
              </Tag>
            </Space>
          }
        >
          <Form
            form={detailsForm}
            disabled={busy}
            name="inquiry-details"
            layout="vertical"
            initialValues={{ lines: items }}
            onValuesChange={detailsChanged}
            onFinish={(values) => {
              if (busy || !detailsModified) return;
              const saved = (values.lines as Item[]).map((v) => ({ ...v, saved: true }));
              setItems(saved);
              setSavedDetailSnapshot(detailSnapshot(saved));
              setDetailsConfirmed(true);
              setError("");
              setDirty(true);
              void message.success(translateUi("石料明細已保存，請繼續儲存工單。"));
            }}
            onFinishFailed={({ errorFields }) => {
              setDetailValidationAttempt((value) => value + 1);
              setError("請完成石料明細中標示的必填欄位。");
              if (errorFields[0])
                detailsForm.scrollToField(errorFields[0].name, { block: "center", focus: true });
            }}
          >
            <InquiryStoneList
              expandToken={detailValidationAttempt}
              meta={meta}
              revision={initial?.status === "REVISION_DRAFT"}
              onChange={detailsChanged}
            />
            <div className="inquiry-details-footer">
              <span className="muted">
                <LocalizedText text={"共 "} />
                {rows.length}
                <LocalizedText text={" 条石料 · 保存明细不会派发工单"} />
              </span>
              <Button type="primary" htmlType="submit" disabled={!detailsModified || busy}>
                <LocalizedText text={"保存石料明细"} />
              </Button>
            </div>
          </Form>
        </Card>
        <div className="inquiry-order-footer" aria-live="polite">
          <Button
            intent="submit"
            className={orderSaveBlocked ? "inquiry-order-save-blocked" : undefined}
            type="primary"
            icon={orderSaveBlocked ? <ExclamationCircleOutlined aria-hidden="true" /> : undefined}
            loading={busy}
            disabled={orderSaveBlocked || busy}
            onClick={() => {
              if (requireSavedDetails()) form.submit();
            }}
          >
            {translateUi(orderSaveLabel)}
          </Button>
        </div>
      </div>
    </>
  );
}

export function NewInquiry() {
  const translateUi = useTranslation();

  const { meta, error } = useMetadata();
  const navigate = useNavigate();
  if (error) return <Alert type="error" message={translateValue(error, translateUi)} />;
  if (!meta) return <Spin />;
  if (!meta.step1_inquiry_version)
    return (
      <Alert
        type="warning"
        showIcon
        message={translateUi("石料查询更新尚未载入")}
        description={translateUi("请完成资料库升级并重新启动后端服务，再重新整理此页。")}
      />
    );
  if (!meta.can_create)
    return <Alert type="warning" message={translateUi("须由需求石房的个人帐号建立查询工单。")} />;
  return (
    <>
      <Breadcrumb
        className="section-card"
        items={[
          {
            title: (
              <Link to="/work-orders">
                <LocalizedText text={"我的工单"} />
              </Link>
            ),
          },
          { title: translateUi("新建石料查询工单") },
        ]}
      />
      <PageHeader
        title={translateUi("新建石料查询工单")}
        subtitle={translateUiText(
          "本石房先查庫存；不足量再發起跨石房查詢。保存後仍是草稿，正式提交才會派發。",
        )}
        actions={<WorkPoolLink back />}
      />
      <InquiryEditor meta={meta} onSaved={(id) => navigate(`/work-orders/${id}`)} />
    </>
  );
}

export function InquiryDetail({
  documentMode = false,
  ...props
}: {
  order: InquiryOrder;
  meta: Metadata;
  reload: () => Promise<void>;
  documentMode?: boolean;
}) {
  return documentMode ? (
    <StaticOrderDocument order={props.order}>
      <PurchasePaper order={props.order} />
    </StaticOrderDocument>
  ) : (
    <InquiryDocument {...props} />
  );
}

function InquiryDocument({
  order,
  meta,
  reload,
}: {
  order: InquiryOrder;
  meta: Metadata;
  reload: () => Promise<void>;
}) {
  const translateUi = useTranslation();

  const [params, setParams] = useSearchParams();

  const [replyNotice, setReplyNotice] = useState("");
  const [contextOpen, setContextOpen] = useState(false);
  const location = useLocation();
  const pendingSectionAlignment = useRef<string | null>(null);
  const returnTarget = useRef("/work-orders");
  const returnOrder = useRef("");
  if (returnOrder.current !== order.id || location.state?.workOrderFrom) {
    let saved: string | null = null;
    try {
      saved = sessionStorage.getItem("work-order-return:" + order.id);
    } catch {}
    returnTarget.current = workOrderReturnTarget(location.state?.workOrderFrom || saved);
    returnOrder.current = order.id;
    try {
      sessionStorage.setItem("work-order-return:" + order.id, returnTarget.current);
    } catch {}
  }
  const [roomReviews, setRoomReviews] = useState<Record<string, boolean>>({});
  const [activeDrafts, setActiveDrafts] = useState<string[]>([]);
  const reportDraft = useCallback(
    (id: string, active: boolean) =>
      setActiveDrafts((old) =>
        old.includes(id) === active ? old : active ? [...old, id] : old.filter((key) => key !== id),
      ),
    [],
  );
  const onRoomReviewChange = useCallback(
    (room: string, reviewing: boolean) =>
      setRoomReviews((previous) =>
        previous[room] === reviewing ? previous : { ...previous, [room]: reviewing },
      ),
    [],
  );
  useEffect(() => {
    if (replyNotice) {
      document.getElementById("inquiry-reply-success")?.focus();
      document.getElementById("inquiry-reply-success")?.scrollIntoView({ block: "center" });
    }
  }, [replyNotice]);
  const [editing, setEditing] = useState(params.get("edit") === "1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { modal, message } = App.useApp();
  const navigate = useNavigate();
  const editable = ["DRAFT", "WITHDRAWN", "REVISION_DRAFT"].includes(order.status);
  const active = inquiryActive(order.status);
  const closed = order.status.startsWith("CLOSED");
  useEffect(() => {
    if (!active || editing) return;
    const refresh = () => void reload();
    const timer = setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [active, editing, reload]);
  async function mutate(name: string, data: Dict = {}, remove = false) {
    setBusy(true);
    setError("");
    try {
      const url = `/work-inquiries/${order.id}${name ? "/" + name : ""}`;
      const payload = { expected_version: order.version, ...data };
      const headers = { "Idempotency-Key": newKey() };
      if (remove) await api.delete(url, { data: payload, headers });
      else await api.post(url, payload, { headers });
      setReplyNotice("");
      void message.success(
        remove
          ? translateUiText("工單已刪除")
          : name === "close"
            ? translateUiText("工單已完成非外購結案，可下載或打印流轉明細")
            : name === "submit"
              ? translateUiText("工單已正式提交派發")
              : name === "recall"
                ? translateUiText("工單已撤回，接收方已無法查閱及回覆")
                : name === "recall-reply"
                  ? translateUi("本石房回复已撤回，已返回核查结果预览，无需重新领取。")
                  : translateUiText("已發送催單通知"),
      );
      if (remove) navigate("/work-orders");
      else {
        await reload();
        if (name === "recall-reply") {
          const next = new URLSearchParams(params);
          next.set("section", "room");
          next.set("room", String(data.room));
          next.delete("target");
          next.delete("action");
          setParams(next, { replace: true });
        }
      }
    } catch (e) {
      const response = (
        e as {
          response?: {
            headers?: Record<string, string>;
            data?: { error?: { code: string; message: string } };
          };
        }
      ).response;
      const error = response?.data?.error;
      if (error?.code === "REMINDER_COOLDOWN") {
        const remaining = Number(response?.headers?.["retry-after"]);
        void message.info(
          Number.isFinite(remaining)
            ? translateUiText("已發送過通知，請{minutes}分{seconds}秒後再試", {
                minutes: Math.floor(remaining / 60),
                seconds: remaining % 60,
              })
            : translateUi(error.message),
        );
        return;
      }
      setError(errorMessage(e));
      throw e;
    } finally {
      setBusy(false);
    }
  }
  const confirm = (name: string) => {
    const archiveOnClose = true;
    return modal.confirm(
      actionConfirmation({
        centered: true,
        title:
          name === "close"
            ? translateUiText("確認全部需求已找到可用石料並結案？")
            : name === "submit"
              ? translateUiText("確認正式提交查詢工單？")
              : name === "recall"
                ? translateUiText("確認撤回工單？")
                : translateUiText("確認刪除工單？"),
        content:
          name === "close" ? (
            "所有所需石房已簽回，確認採用的可直接用／可改造石料已覆蓋全部需求，無須外購。結案後鎖定工單與回覆，可下載完整流轉明細作電子存單或打印。"
          ) : name === "submit" ? (
            <>
              <p>
                <LocalizedText text={"本次提交共 "} />
                {order.lines.length}
                <LocalizedText text={" 项石料。"} />
              </p>
              <DispatchRoomNotice
                rooms={order.inquiry.query_rooms}
                lines={order.lines.map((line) => ({
                  stone_type: line.stone_type,
                  query_rooms: line.data.query_rooms as string[] | undefined,
                }))}
                submitting
              />
            </>
          ) : name === "recall" ? (
            "僅所有接收石房尚未開始處理才可撤回；若有人已開始，本次操作將被拒絕。"
          ) : (
            <>
              <p>
                <strong>
                  {order.number} · {order.title}
                </strong>
              </p>
              <p>
                <LocalizedText text="确认删除此工单？删除后将从我的工单移除，相关待办停止，不能继续提交或处理。原始资料及稽核历史仍会保留。" />
              </p>
            </>
          ),
        okText:
          name === "close"
            ? translateUiText("確認非外購結案")
            : name === "submit"
              ? translateUiText("確認提交")
              : name === "recall"
                ? translateUiText("撤回工單")
                : translateUiText("刪除工單"),
        cancelText: name === "submit" ? translateUiText("返回修改") : translateUiText("取消"),
        ...(name === "close"
          ? {
              content: (
                <>
                  <p>
                    <LocalizedText
                      text={"已核对采用量覆盖全部需求、所需石房均已回复且交收已完成。结案后工单唯读。"}
                    />
                  </p>
                </>
              ),
            }
          : {}),
        okButtonProps: { danger: ["recall", "delete"].includes(name) },
        onOk: () =>
          mutate(
            name === "delete" ? "" : name,
            name === "close"
              ? {
                  remarks: "已核對全部可直接用／可改造石料及採用數量，全部需求已覆蓋，無需外購。",
                  archive_on_close: archiveOnClose,
                }
              : {},
            name === "delete",
          ),
      }),
    );
  };
  const done = order.inquiry.completed_rooms.length,
    total = order.inquiry.query_rooms.length;
  const progress = order.inquiry.workflow_progress;
  const nodeDetails = workflowNodeDetails(order);
  function openPricingSection(
    section: "quotation" | "approval" | "fulfilment" | "supplement",
    supplementId?: string,
  ) {
    const next = new URLSearchParams(params);
    next.set("section", section);
    next.delete("room");
    next.delete("action");
    next.delete("target");
    if (supplementId) {
      if (section === "supplement") next.set("action", "supplement_quote");
      next.set("target", supplementId);
    }
    pendingSectionAlignment.current = section;
    setParams(next, { replace: true });
  }
  const supplementRequest =
    params.get("action")?.startsWith("supplement_") || params.get("section") === "supplement";
  const supplementTarget = supplementRequest ? params.get("target") : null;
  const supplementRecords = (order.inquiry.fulfilment?.records || []).filter((record) => {
    const state = record.data.supplier_supplements as SupplementState | undefined;
    return (
      state &&
      (state.entries.some((e) => e.status === "REVIEW" || e.status === "BOSS") ||
        hasSupplementDraft(record) ||
        (state.buyer && params.get("action") === "supplement_quote" && record.id === supplementTarget))
    );
  });
  const visibleSupplements = supplementRecords.filter(
    (record) =>
      !supplementTarget ||
      record.id === supplementTarget ||
      (record.data.supplier_supplements as SupplementState).entries.some(
        (entry) => entry.id === supplementTarget,
      ),
  );
  const sections = editable
    ? []
    : [
        ...(supplementRecords.length
          ? [
              {
                key: "supplement",
                label: translateUi("補充供應商"),
                children: (visibleSupplements.length ? visibleSupplements : supplementRecords).map(
                  (record) => (
                    <SupplierSupplements
                      key={record.id}
                      record={record}
                      order={order}
                      state={record.data.supplier_supplements as SupplementState}
                      reload={reload}
                      onSubmitted={() => openPricingSection("supplement")}
                      onPurchased={() => openPricingSection("fulfilment", record.id)}
                    />
                  ),
                ),
              },
            ]
          : []),
        ...(order.inquiry.diamond_case
          ? [
              {
                key: "diamond",
                label: translateUi(
                  order.inquiry.diamond_case.can_record_offline
                    ? "老板线下指定／批准登记"
                    : order.inquiry.diamond_case.can_proxy
                      ? "HK 代理核查"
                      : "钻石指定采购／LF 收退货",
                ),
                children: <DiamondCase key={order.id} order={order} reload={reload} />,
              },
            ]
          : []),
        ...(order.inquiry.billing?.records.length || order.inquiry.billing?.can_initialize
          ? [
              {
                key: "billing",
                label: translateUi(
                  order.inquiry.external?.application?.data.reuse_room_checks
                    ? "發票結算／驗收結單"
                    : "发票／香港关单",
                ),
                children: <InquiryBilling order={order} reload={reload} />,
              },
            ]
          : []),
        ...(!order.inquiry.diamond_case?.mandate &&
        !order.inquiry.diamond_case?.can_receive &&
        !order.inquiry.diamond_case?.sheets.length &&
        (order.inquiry.fulfilment?.records.length || order.inquiry.fulfilment?.can_initialize)
          ? [
              {
                key: "fulfilment",
                label: translateUi("购买／收货／选石退货"),
                children: (
                  <InquiryFulfilment
                    order={order}
                    reload={reload}
                    onOpenSupplier={(id) =>
                      void confirmLeaveUnsaved(modal).then((leave) => {
                        if (leave) openPricingSection("supplement", id);
                      })
                    }
                  />
                ),
              },
            ]
          : []),
        ...(!order.inquiry.diamond_case?.mandate &&
        order.inquiry.approval?.packets.length &&
        ([
          "PRE_APPROVAL_READY",
          "APPROVAL_IN_PROGRESS",
          "APPROVAL_RETURNED",
          "PURCHASE_AUTHORIZED",
        ].includes(order.status) ||
          order.inquiry.approval.packets.some((p) => p.documents.length))
          ? [
              {
                key: "approval",
                label: translateUi("审批主管审批／老板最终确认"),
                children: (
                  <InquiryApprovals
                    order={order}
                    reload={reload}
                    onQuotationRecalled={() => openPricingSection("quotation")}
                  />
                ),
              },
            ]
          : []),
        ...(!["PENDING", "APPROVED"].includes(order.inquiry.diamond_case?.mandate?.status || "") &&
        (canHandleQuotation(order.inquiry.quotation) || !!order.inquiry.quotation?.packets.length)
          ? [
              {
                key: "quotation",
                label: translateUi("供应商报价"),
                children: (
                  <InquiryQuotations
                    order={order}
                    reload={reload}
                    onSubmitted={() => openPricingSection("approval")}
                  />
                ),
              },
            ]
          : []),
        ...(order.inquiry.reply_rooms.length || order.inquiry.supplement_rooms.length
          ? [
              {
                key: "room",
                label: translateUi("本石房查料"),
                children: (
                  <>
                    {order.inquiry.reply_rooms
                      .filter((room) => !params.get("room") || params.get("room") === room)
                      .map((room) => (
                        <InquiryRoomTask
                          key={`${order.inquiry.round}-${room}`}
                          order={order}
                          room={room}
                          reload={reload}
                          onReplied={setReplyNotice}
                          onReviewChange={onRoomReviewChange}
                        />
                      ))}
                    {order.inquiry.supplement_rooms.map((room) => (
                      <InquiryRoomTask
                        key={`supplement-${room}`}
                        order={order}
                        room={room}
                        reload={reload}
                        supplement
                        onReplied={setReplyNotice}
                        onReviewChange={onRoomReviewChange}
                      />
                    ))}
                  </>
                ),
              },
            ]
          : []),
        ...(order.inquiry.offers.length
          ? [
              {
                key: "adoption",
                label: translateUi("配石确认"),
                children: (
                  <InquirySupply
                    order={order}
                    reload={reload}
                    showCoverage={false}
                    onClose={(archive) =>
                      void mutate("close", {
                        remarks: "已核對保存的配石明細，全部需求已覆蓋，確認非外購結案。",
                        archive_on_close: archive,
                      }).catch(() => undefined)
                    }
                    onInternal={() => {
                      const next = new URLSearchParams(params);
                      next.set("section", "internal");
                      next.delete("room");
                      next.delete("target");
                      setParams(next, { replace: true });
                      requestAnimationFrame(() => {
                        const target = document.getElementById("current-order-operation");
                        target?.focus({ preventScroll: true });
                        target?.scrollIntoView({ block: "start" });
                      });
                    }}
                    closing={busy}
                  />
                ),
              },
            ]
          : []),
        ...(order.inquiry.internal &&
        (order.inquiry.internal.cases.length || order.inquiry.internal.can_start)
          ? [
              {
                key: "internal",
                label: translateUi("具名核查／内调交收"),
                children: (
                  <InternalSourcing
                    order={order}
                    reload={reload}
                    caseId={params.get("target") || undefined}
                  />
                ),
              },
            ]
          : []),
        ...(order.inquiry.external &&
        (order.inquiry.external.application ||
          order.inquiry.external.can_start ||
          order.inquiry.external.can_revise ||
          order.inquiry.external.can_discard)
          ? [
              {
                key: "external",
                label: translateUi("外购申请／签回"),
                children: <ExternalApplication order={order} reload={reload} showShortages={false} />,
              },
            ]
          : []),
      ];
  const preferredSection = canHandleQuotation(order.inquiry.quotation)
    ? "quotation"
    : order.inquiry.reply_rooms.length
      ? "room"
      : order.inquiry.external?.signatures.some((s) => s.can_sign) ||
          order.inquiry.external?.can_submit ||
          (order.inquiry.external?.can_amend &&
            order.inquiry.external.application?.status === "REVISING")
        ? "external"
        : order.inquiry.internal?.cases.some(
              (c) => c.can_check || c.can_ship || c.can_receive || c.can_complete,
            )
          ? "internal"
          : sections[0]?.key;
  const requestedSection = supplementRequest
    ? "supplement"
    : params.get("section") || taskSection(params.get("action") || "");
  const candidateSection = order.inquiry.diamond_case?.can_receive
    ? "diamond"
    : canHandleBilling(order.inquiry.billing)
      ? "billing"
      : order.inquiry.diamond_case?.mandate
        ? "diamond"
        : canHandleFulfilment(order.inquiry.fulfilment)
          ? "fulfilment"
          : canHandleApproval(order.inquiry.approval)
            ? "approval"
            : preferredSection;
  const sectionProgress = Object.fromEntries(
    sections.map((section) => [section.key, workAreaProgress(order, section.key)]),
  );
  if (activeDrafts.length && sectionProgress.supplement) sectionProgress.supplement.state = "action";
  const actionSection =
    sections.find(
      (section) =>
        sectionProgress[section.key].state === "action" && sectionProgress[section.key].current,
    )?.key || sections.find((section) => sectionProgress[section.key].state === "action")?.key;
  const activeSection = sections.some((s) => s.key === requestedSection)
    ? requestedSection
    : actionSection ||
      (sections.some((s) => s.key === candidateSection) ? candidateSection : sections[0]?.key);
  useEffect(() => {
    if (!activeSection || pendingSectionAlignment.current !== activeSection) return;
    const frame = requestAnimationFrame(() => {
      const area = document.getElementById("current-order-operation");
      if (!area) return;
      alignOperation(area);
      area.scrollIntoView({ block: "start" });
      pendingSectionAlignment.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [activeSection, location.key]);
  const openOffline = () =>
    void confirmLeaveUnsaved(modal).then((leave) => {
      if (!leave) return;
      const next = new URLSearchParams(params);
      next.set("section", "diamond");
      next.delete("room");
      next.delete("target");
      next.delete("action");
      setParams(next, { replace: true });
      requestAnimationFrame(() => {
        const el = document.getElementById("current-order-operation");
        el?.focus({ preventScroll: true });
        el?.scrollIntoView({ block: "start" });
      });
    });
  return (
    <DraftActivity.Provider value={reportDraft}>
      <div className="task-first-workspace">
        {order.status.startsWith("CLOSED") && (
          <Link to="/po-associations">{translateUi("多PO关联")}</Link>
        )}
        <PageHeader
          leading={
            <Button
              icon={<ArrowLeftOutlined />}
              onClick={() =>
                void confirmLeaveUnsaved(modal).then((leave) => {
                  if (leave) navigate(returnTarget.current);
                })
              }
            >
              {translateUi("返回")}
            </Button>
          }
          title={translateValue(order.title, translateUi)}
          subtitle={translateUi("{number} · 工单处理 · 版次 {version} · 发起人 {creator}", {
            number: order.number,
            version: order.version,
            creator: order.inquiry.creator,
          })}
          actions={
            <Space wrap>
              <DocumentAccess id={order.id} />
              <WorkMoreActions
                disabled={busy}
                onRefresh={() =>
                  void confirmLeaveUnsaved(modal).then((leave) => {
                    if (leave) void reload();
                  })
                }
              />
              {order.can_delete && (!editable || !order.inquiry.is_owner) && (
                <Button danger disabled={busy} onClick={() => confirm("delete")}>
                  <LocalizedText text={"删除工单"} />
                </Button>
              )}
            </Space>
          }
        />
        <WorkOrderContextButton
          showOperation={!editing && sections.length > 0}
          canRemind={nodeDetails.some((entries) => entries.some((e) => e.action))}
          open={contextOpen}
          onClick={() => setContextOpen(true)}
        />
        <WorkArchive order={order} reload={reload} />
        {order.inquiry.approval?.packets.map(
          (p) =>
            p.revision_notice && (
              <Alert
                key={p.id}
                className="section-card"
                type="warning"
                showIcon
                message={translateUi("退回买手修订") + " · " + p.revision_notice.document_number}
                description={
                  <>
                    <strong>
                      {translateUi("负责修订的买手")}：{p.assignee}
                    </strong>
                    <div style={{ whiteSpace: "pre-wrap" }}>
                      {translateUi("退回原因")}：{p.revision_notice.reason || translateUi("未填写")}
                    </div>
                  </>
                }
              />
            ),
        )}
        {error && <SubmissionError type="error" showIcon message={translateValue(error, translateUi)} />}
        {!canProcessInquiry(order) && !meta.is_admin && (
          <Alert
            className="section-card"
            type="info"
            showIcon
            message={translateUi(
              "目前没有本人可处理的节点，可查看进度或展示完整工单；不能修改其他人的作业。",
            )}
          />
        )}
        {replyNotice && (
          <div id="inquiry-reply-success" tabIndex={-1} className="section-card">
            <Alert
              type="success"
              showIcon
              message={translateValue(
                translateUiText("{value0}查詢結果已提交", { value0: label(replyNotice) }),
                translateUi,
              )}
              description={translateUi(
                "已返回工单发起人，本石房待办已完成。整张工单进度请查看下方状态。",
              )}
            />
          </div>
        )}
        <div className="work-context-strip">
          <Tag color="blue">{statusText[order.status] || label(order.status)}</Tag>
          <PoReference value={order.source_reference} />
          <span>
            <LocalizedText text={"需求石房："} />
            {label(order.data.demand_room)}
          </span>
          <span>
            <LocalizedText text={"石料 "} />
            {order.lines.length}
            <LocalizedText text={" 项"} />
          </span>
          <span>
            <LocalizedText text={"发起人："} />
            {order.inquiry.creator}
          </span>
        </div>
        <div className="task-workspace-grid task-workspace-full">
          <section className="task-workspace-main" aria-label={translateUi("本次工单作业")}>
            {order.inquiry.can_close && !order.inquiry.offers.length && (
              <Button type="primary" disabled={busy} onClick={() => confirm("close")}>
                <LocalizedText text={"确认非外购结案"} />
              </Button>
            )}
            {!editing && !(activeSection === "room" && Object.values(roomReviews).some(Boolean)) && (
              <InquiryDraftReview
                key={editable ? "draft" : sections.length ? "task-preview" : "saved-preview"}
                order={order}
                draft={editable}
                expanded={true}
                actions={
                  editable && order.inquiry.is_owner ? (
                    <>
                      <Button disabled={busy} onClick={() => setEditing(true)}>
                        <LocalizedText text="返回编辑" />
                      </Button>
                      <Button
                        type="primary"
                        disabled={busy}
                        onClick={() => void mutate("submit").catch(() => undefined)}
                      >
                        <LocalizedText text={"正式提交工单"} />
                      </Button>
                      {order.can_delete && (
                        <Button danger disabled={busy} onClick={() => confirm("delete")}>
                          <LocalizedText text={"删除工单"} />
                        </Button>
                      )}
                    </>
                  ) : null
                }
              />
            )}
            {editing && editable && order.inquiry.is_owner ? (
              <>
                <Button
                  onClick={() =>
                    void confirmLeaveUnsaved(modal).then((leave) => {
                      if (leave) setEditing(false);
                    })
                  }
                >
                  <LocalizedText text={"返回已储存工单"} />
                </Button>
                <InquiryEditor
                  key={order.version}
                  initial={order}
                  meta={meta}
                  onSaved={() => {
                    setEditing(false);
                    void reload();
                  }}
                />
              </>
            ) : null}
            {!editable &&
              !closed &&
              !!sections.length &&
              !(activeSection === "room" && Object.values(roomReviews).some(Boolean)) && (
                <div className="purchase-current-work">
                  <h2>{translateUi(sectionGuidance[activeSection]?.title || "本次作業")}</h2>
                  <span className="muted">
                    {translateUi(
                      sectionGuidance[activeSection]?.description || "選擇需要查閱或處理的項目。",
                    )}
                  </span>
                </div>
              )}
            {!editing && !!sections.length && (
              <section id="current-order-operation" tabIndex={-1} aria-label={translateUi("工单作业")}>
                {order.inquiry.diamond_case?.can_record_offline && activeSection !== "diamond" && (
                  <DiamondOfflineEntry onOpen={openOffline} />
                )}
                {sections.length > 1 && (
                  <p className="work-area-switch-hint">{translateUi("点击下方分页切换工作区")}</p>
                )}
                <Tabs
                  className={`document-operation-tabs${sections.length === 1 ? " single-section" : ""}`}
                  destroyOnHidden
                  activeKey={activeSection}
                  onChange={(key) =>
                    void confirmLeaveUnsaved(modal).then((leave) => {
                      if (leave) {
                        const next = new URLSearchParams(params);
                        next.set("section", key);
                        next.delete("room");
                        next.delete("target");
                        next.delete("action");
                        setParams(next, { replace: true });
                      }
                    })
                  }
                  items={[...sections]
                    .sort(
                      (a, b) =>
                        Number(b.key === "supplement") - Number(a.key === "supplement") ||
                        sectionProgress[b.key].lastNode - sectionProgress[a.key].lastNode,
                    )
                    .map((section) => ({
                      ...section,
                      label: (
                        <WorkAreaTabLabel
                          title={section.label}
                          progress={sectionProgress[section.key]}
                          supplierCount={order.inquiry.fulfilment?.confirmed_supplier_count}
                          supplementCount={
                            section.key === "fulfilment"
                              ? order.inquiry.fulfilment?.supplement_history?.length
                              : 0
                          }
                        />
                      ),
                    }))}
                />
              </section>
            )}
            {(order.inquiry.can_recall || !!order.inquiry.recall_reply_rooms?.length) && (
              <RecallActions>
                <Space wrap>
                  {order.inquiry.can_recall && (
                    <Button danger disabled={busy} onClick={() => confirm("recall")}>
                      <LocalizedText text={"撤回工单"} />
                    </Button>
                  )}
                  {(order.inquiry.recall_reply_rooms || []).map((room) => (
                    <Button
                      key={room}
                      danger
                      disabled={busy}
                      onClick={() =>
                        modal.confirm(
                          actionConfirmation({
                            centered: true,
                            title: translateUiText("撤回{value0}的查詢回覆？", { value0: label(room) }),
                            content: translateUi(
                              "撤回后由你继续处理，直接返回已保存核查结果的预览，无需重新领取。可返回编辑或再次确认提交；原回复保留历史，尚未重提的候选不计入可用量，其他石房回复不变。",
                            ),
                            okText: translateUi("确认撤回回复"),
                            cancelText: translateUi("保留回复"),
                            okButtonProps: { danger: true },
                            onOk: () => mutate("recall-reply", { room }),
                          }),
                        )
                      }
                    >
                      <LocalizedText text={"撤回"} />
                      {label(room)}
                      <LocalizedText text={"回复"} />
                    </Button>
                  ))}
                </Space>
              </RecallActions>
            )}
          </section>
          <WorkOrderContextDrawer open={contextOpen} onClose={() => setContextOpen(false)}>
            <Card className="section-card" title={translateUi("本单需求摘要")}>
              <Space wrap className="section-card">
                <PoReference value={order.source_reference} />
                <span>
                  <LocalizedText text={"石料 "} />
                  {order.lines.length}
                  <LocalizedText text={" 项"} />
                </span>
              </Space>
              <div className="work-demand-lines">
                {order.lines.map((l) => {
                  const c = order.inquiry.coverage.find((c) => c.line_id === l.id);
                  return (
                    <article key={l.id}>
                      <strong className="stone-summary" title={stoneSummary(l)}>
                        {stoneSummary(l)}
                      </strong>
                      <p>
                        {[l.description, l.data.shape, l.data.size, l.data.grade]
                          .filter(Boolean)
                          .map((v) => translateUi(String(v)))
                          .join(" · ")}
                      </p>
                      <dl>
                        <div>
                          <dt>
                            <LocalizedText text={"需求"} />
                          </dt>
                          <dd>
                            <StoneQuantity value={l.quantity} unit={l.unit} />
                          </dd>
                        </div>
                        <div>
                          <dt>
                            <LocalizedText text={"已确认"} />
                          </dt>
                          <dd>
                            <StoneQuantity value={c?.confirmed_quantity || "0"} unit={l.unit} />
                          </dd>
                        </div>
                        <div>
                          <dt>
                            <LocalizedText text={"尚缺"} />
                          </dt>
                          <dd>
                            <Tag color={c?.fully_covered ? "green" : "orange"}>
                              <StoneQuantity value={c?.gap ?? l.quantity} unit={l.unit} />
                            </Tag>
                          </dd>
                        </div>
                      </dl>
                    </article>
                  );
                })}
              </div>
              <p className="muted">
                <LocalizedText text={"完整规格、备注及历次确认可随时开启「完整工单／打印」。"} />
              </p>
            </Card>
            <DetailsCollapse
              className="section-card document-flow"
              defaultActiveKey={["status"]}
              items={[
                {
                  key: "status",
                  label: (
                    <Space wrap>
                      <Tag color={closed ? "green" : "blue"}>
                        {statusText[order.status] || label(order.status)}
                      </Tag>
                      <span>
                        <LocalizedText text={"流转进度／石房处理状态"} />
                      </span>
                    </Space>
                  ),
                  children: (
                    <>
                      <Space wrap>
                        <span>
                          <LocalizedText text={"需求石房："} />
                          {label(order.data.demand_room)}
                        </span>
                        <span>
                          <LocalizedText text={"查询轮次："} />
                          {order.inquiry.round}
                        </span>
                        <span>
                          <LocalizedText text={"已回复 "} />
                          {done}／{total}
                          <LocalizedText text={" 石房"} />
                        </span>
                      </Space>
                      <WorkflowProgressDetails
                        onRelease={(room) =>
                          modal.confirm(
                            actionConfirmation({
                              title: translateUi("管理员解除认领"),
                              content: translateUi(
                                "解除后保留草稿与历史，旧处理页立即失效；管理员不代签。请先与处理人确认。",
                              ),
                              okText: translateUi("解除认领"),
                              cancelText: translateUi("取消"),
                              onOk: () =>
                                mutate("claim-admin-release", {
                                  room,
                                  remarks: "管理員手動解除認領（保留草稿及歷史）",
                                }).catch(() => undefined),
                            }),
                          )
                        }
                        supplementHistory={order.inquiry.fulfilment?.supplement_history}
                        nodeDetails={nodeDetails}
                        busy={busy}
                        onRemind={(entry) => {
                          if (entry.action)
                            void mutate(entry.action, entry.payload || {}).catch((e) => {
                              void message.error(errorMessage(e));
                            });
                        }}
                        completed={closed}
                        progress={progress}
                        fallback={statusText[order.status] || label(order.status)}
                        detail={translateUiText("{value0}/{value1} 石房已回覆", {
                          value0: done,
                          value1: total,
                        })}
                      />
                    </>
                  ),
                },
              ]}
            />
          </WorkOrderContextDrawer>
        </div>
        {(!editable || !!order.inquiry.replies.length) && (
          <DetailsCollapse
            className="section-card purchase-history"
            items={[
              {
                key: "replies",
                label: translateUi("查阅石房回复纪录"),
                forceRender: true,
                children: order.inquiry.replies.length ? (
                  <Table
                    rowKey="id"
                    dataSource={order.inquiry.replies}
                    pagination={false}
                    scroll={{ x: 700 }}
                    columns={[
                      { title: translateUi("石房"), render: (_, r) => label(r.data.room) },
                      {
                        title: "Item",
                        render: (_, r) => order.lines.find((l) => l.id === r.line_id)?.stone_type,
                      },
                      {
                        title: translateUi("结果"),
                        render: (_, r) => (
                          <Space wrap>
                            <Tag color={r.data.result === "NONE" ? "red" : "green"}>
                              {availabilityLabels[String(r.data.result)] || String(r.data.result)}
                            </Tag>
                            {!!r.data.carried_from && (
                              <Tag>
                                <LocalizedText text={"沿用原确认"} />
                              </Tag>
                            )}
                          </Space>
                        ),
                      },
                      { title: "Item comment", render: (_, r) => String(r.data.comment || "—") },
                      {
                        title: translateUi("工单comment"),
                        render: (_, r) => String(r.data.order_comment || "—"),
                      },
                      {
                        title: translateUi("回复时间"),
                        render: (_, r) => formatDateTime(String(r.data.replied_at)),
                      },
                    ]}
                  />
                ) : (
                  <Empty description={translateUi("尚未收到石房回复")} />
                ),
              },
            ]}
          />
        )}
      </div>
    </DraftActivity.Provider>
  );
}
