import ApprovalSupplierLines, {
  supplierSelectionRequired,
  defaultSupplierSelections,
  selectionsComplete,
  approvalStones,
  stoneQuotes,
  addApprovalQuote,
  addedSupplierQuotes,
  removeApprovalQuote,
  removedSupplierQuotes,
  type Quote,
} from "./ApprovalSupplierLines";
import { stoneSummary } from "./stoneSummary";
import { supplierDisplay } from "./supplierDisplay";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatDate } from "../../utils/dateFormat";
import StoneQuantity from "./StoneQuantity";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import DocumentAccess from "./DocumentAccess";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Card, Empty, Input, Modal, Spin } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { CheckOutlined, CloseOutlined, EyeOutlined } from "@ant-design/icons";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "../../components/ActionButton";
import { PageHeader } from "../../components/PageHeader";
import { api, errorMessage } from "../../api/client";
import { publishWorkOrderUpdate } from "../../api/workOrderUpdates";
import { get, newKey, type Dict } from "./domain";
import { approvalDocuments, approvalOutcome } from "./bossApproval";
import type { Envelope } from "../../types";
import type { InquiryOrder } from "./Inquiry";
import type { ApprovalDocument, ApprovalPacket } from "./InquiryApprovals";
import { claimTime } from "./InquiryRoomTask";

type Entry = {
  stageLabel: string;
  stage: "A" | "B";
  orderId: string;
  targetId: string;
  supplemental: boolean;
  number: string;
  title: string;
};
type Preview = { order: InquiryOrder; packet: ApprovalPacket; document: ApprovalDocument };
const show = (v: unknown) => (v == null || v === "" ? "—" : String(v));
type SnapshotLine = {
  item: { id: string; stone_type: string; description: string; unit: string; data: Dict };
  quantity: string;
  choice: Dict;
};

export function BossSummary({
  preview: { order, packet, document },
  selections,
  onSelect,
  onAdd,
  onRemove,
  disabled,
}: {
  preview: Preview;
  selections?: Record<string, string>;
  onSelect?: (lineId: string, quoteId: string) => void;
  onAdd?: (lineId: string, quote: Quote) => void;
  onRemove?: (lineId: string, quoteId: string) => void;
  disabled?: boolean;
}) {
  const translateUi = useTranslation();

  const lines = approvalStones(document).map((line) =>
    onSelect
      ? {
          ...line,
          choice: {
            ...line.choice,
            quote_snapshot: stoneQuotes(line).find((q) => q.id === selections?.[line.item.id]),
          },
        }
      : line,
  );
  const awaitingWeight = lines.some((line) => {
    const quote = (line.choice.quote_snapshot as { data?: Dict } | undefined)?.data;
    return quote?.unit && quote.unit !== line.item.unit;
  });
  const totals = lines.reduce<Record<string, number>>((sum, line) => {
    const quote = (line.choice.quote_snapshot as { data?: Dict } | undefined)?.data;
    if (
      quote &&
      (!quote.unit || quote.unit === line.item.unit) &&
      Number.isFinite(Number(quote.price)) &&
      Number.isFinite(Number(line.quantity))
    ) {
      const currency = show(quote.currency);
      sum[currency] = (sum[currency] || 0) + Number(quote.price) * Number(line.quantity);
    }
    return sum;
  }, {});
  const previous = document.data.previous_quote as Dict | undefined;
  return (
    <article className="boss-summary">
      <p className="muted">
        {order.number}
        <LocalizedText text={" · 第 "} />
        {packet.revision}
        <LocalizedText text={" 版 · "} />
        {packet.assignee}
      </p>
      <h2>{order.title}</h2>
      <p>
        <LocalizedText text={"生产单："} />
        {show(order.data.source_reference)}
        <LocalizedText text={" · 客户："} />
        {show(order.data.customer)}
        <LocalizedText text={" · 款号："} />
        {show(order.data.style)}
      </p>
      {previous && (
        <Card size="small" title={translateUi("上次確定的供應商（唯讀）")}>
          <strong>{supplierDisplay(previous.supplier_name)}</strong>
          <p>
            {previous.supplier_private
              ? translateUi("已批報價保密，無需填寫單價。")
              : `${previous.currency} ${previous.price} / ${previous.unit}`}
          </p>
        </Card>
      )}
      {previous ? (
        <h3>{translateUi("本次補充供應商報價")}</h3>
      ) : (
        <>
          <Tag>
            <LocalizedText text={"整张订购子单 · "} />
            {lines.length}
            <LocalizedText text={" 项石料"} />
          </Tag>
          <p className="boss-total">
            <LocalizedText text={"采购金额："} />
            {awaitingWeight ? (
              <LocalizedText text="需求单位与计价单位不同，总额待实际计价数量确认。" />
            ) : (
              Object.entries(totals)
                .map(
                  ([currency, amount]) =>
                    `${currency} ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`,
                )
                .join(" ／ ") || "—"
            )}
          </p>
        </>
      )}
      <ApprovalSupplierLines
        pricing={order.inquiry?.quotation?.packets.find((p) => p.id === packet.id)?.pricing}
        supplierNames={
          (document.data.supplier_names as string[] | undefined) ||
          order.inquiry?.approval?.supplier_names ||
          []
        }
        document={document}
        selections={selections}
        onSelect={onSelect}
        onAdd={onAdd}
        onRemove={onRemove}
        disabled={disabled}
      />
      {!lines.length && <Alert type="error" message={translateUi("送审内容不完整，请重新载入。")} />}
      <DocumentAccess id={order.id} />
    </article>
  );
}

export default function BossApprovals() {
  const translateUi = useTranslation();

  const [params, setParams] = useSearchParams();
  const [queue, setQueue] = useState<Entry[]>([]),
    [preview, setPreview] = useState<Preview>();
  const [loading, setLoading] = useState(false),
    [sending, setSending] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [note, setNote] = useState("");
  const [intro, setIntro] = useState(false),
    [rapid, setRapid] = useState(false),
    [done, setDone] = useState(0);
  const [search, setSearch] = useState("");
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [directOrders, setDirectOrders] = useState<Dict[]>([]);
  const lock = useRef(false),
    generation = useRef(0);
  const pending = useRef({ fingerprint: "", key: "" });
  const initialOrder = params.get("order");
  const initialTarget = params.get("target");
  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await get<{ items: Dict[] }>("/work-tasks?scope=mine");
      setDirectOrders(data.items.filter((t) => t.action === "diamond_boss"));
      const entries = data.items
        .filter((t) =>
          ["approval_a", "approval_b", "supplement_review", "supplement_boss"].includes(
            String(t.action),
          ),
        )
        .map((t) => ({
          stageLabel: String(t.label || ""),
          stage: (t.action === "approval_b" || t.action === "supplement_boss" ? "B" : "A") as "A" | "B",
          orderId: String(t.order_id),
          targetId: String(t.target_id),
          supplemental: String(t.action).startsWith("supplement_"),
          number: String(t.number),
          title: String(t.title || ""),
        }));
      setQueue(entries);
      return entries;
    } catch (e) {
      setError(errorMessage(e));
      return undefined;
    } finally {
      setLoading(false);
    }
  }, []);
  const open = useCallback(async (entry: Entry) => {
    const seq = ++generation.current;
    setLoading(true);
    setError("");
    setPreview(undefined);
    setNote("");
    try {
      let order = await get<InquiryOrder>(`/work-orders/${entry.orderId}`);
      if (generation.current !== seq) return;
      const findCurrent = (o: InquiryOrder) =>
        approvalDocuments(o, entry.stage).find((p) =>
          entry.supplemental
            ? p.document.id === entry.targetId
            : !p.document.data.supplement_resource && p.packet.id === entry.targetId,
        );
      let current = findCurrent(order);
      if (entry.supplemental && current?.document.can_start) {
        const response = await api.post<Envelope<InquiryOrder>>(
          `/work-inquiries/${order.id}/fulfil-supplement-start`,
          {
            resource_id: current.document.data.supplement_resource,
            supplement_id: entry.targetId,
            expected_version: order.version,
          },
          { headers: { "Idempotency-Key": newKey() } },
        );
        if (generation.current !== seq) return;
        order = response.data.data;
        current = findCurrent(order);
      }
      if (!current)
        throw new Error(translateUiText("這張訂購單已處理、撤回或不再由你審批。請返回清單重新整理。"));
      setSelections(
        supplierSelectionRequired(current.document) ? defaultSupplierSelections(current.document) : {},
      );
      setPreview({ order, ...current });
    } catch (e) {
      if (generation.current === seq)
        setError(e instanceof Error && !("isAxiosError" in e) ? e.message : errorMessage(e));
    } finally {
      if (generation.current === seq) setLoading(false);
    }
  }, []);
  useEffect(() => {
    let active = true;
    void loadQueue().then((entries) => {
      const entry = entries?.find(
        (e) => e.orderId === initialOrder && (!initialTarget || e.targetId === initialTarget),
      );
      if (active && entry) void open(entry);
    });
    return () => {
      active = false;
      generation.current++;
    };
  }, [loadQueue, open, initialOrder, initialTarget]);
  async function decide(decision: "APPROVED" | "RETURNED") {
    if (!preview || lock.current) return;
    if (
      decision === "APPROVED" &&
      supplierSelectionRequired(preview.document) &&
      !selectionsComplete(preview.document, selections)
    ) {
      setError(translateUi("請為每項石料選定一家供應商後再批准"));
      return;
    }
    lock.current = true;
    setSending(true);
    setError("");
    const body = {
      expected_version: preview.order.version,
      packet_id: preview.packet.id,
      document_id: preview.document.id,
      stage: String(preview.document.data.stage),
      decision,
      remarks: note.trim(),
      ...(decision === "APPROVED" && supplierSelectionRequired(preview.document)
        ? {
            supplier_selections: selections,
            new_supplier_quotes: addedSupplierQuotes(preview.document),
            removed_supplier_quotes: removedSupplierQuotes(preview.document),
          }
        : {}),
    };
    const resource = preview.document.data.supplement_resource;
    const fingerprint = JSON.stringify(body);
    if (pending.current.fingerprint !== fingerprint) pending.current = { fingerprint, key: newKey() };
    try {
      const response = await api.post<Envelope<InquiryOrder>>(
        `/work-inquiries/${preview.order.id}/${resource ? "fulfil-supplement-decide" : "approval-quick-decision"}`,
        resource ? { ...body, resource_id: resource, supplement_id: preview.document.id } : body,
        { headers: { "Idempotency-Key": pending.current.key } },
      );
      publishWorkOrderUpdate(preview.order.id);
      window.dispatchEvent(new Event("notifications-updated"));
      const remaining = queue.filter(
        (e) =>
          !(
            e.orderId === preview.order.id &&
            e.targetId === (resource ? preview.document.id : preview.packet.id)
          ),
      );
      const outcome = resource
        ? translateUi(decision === "RETURNED" ? "已退回" : body.stage === "A" ? "待老闆審批" : "已批准")
        : approvalOutcome(response.data.data, body.stage, decision);
      setQueue(remaining);
      setDone((n) => n + 1);
      setNotice(`${preview.order.number}：${outcome}`);
      setPreview(undefined);
      setNote("");
      if (rapid && remaining.length) await open(remaining[0]);
      else if (rapid) {
        setRapid(false);
        setNotice(
          translateUiText("{value0}：{value1} 本輪待審訂購單已全部處理完成。", {
            value0: preview.order.number,
            value1: outcome,
          }),
        );
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  function back() {
    generation.current++;
    setPreview(undefined);
    setRapid(false);
    setError("");
    setParams({});
    void loadQueue();
  }
  const visible = queue.filter((e) =>
    `${e.number} ${e.title}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <div className="boss-approvals">
      {!!directOrders.length && (
        <Card title={translateUiText("鑽石指定採購待批准")}>
          {directOrders.map((t) => (
            <p key={String(t.id)}>
              <Link to={`/work-orders/${t.order_id}?section=diamond`}>
                {String(t.number)} · {String(t.title)} <LocalizedText text={"· 指定供應商及定價"} />
              </Link>
            </p>
          ))}
        </Card>
      )}
      <PageHeader
        title={translateValue(rapid ? "快速審批" : "我的審批", translateUi)}
        subtitle={
          rapid
            ? translateUiText("本輪已處理 {value0} 張 · 尚餘 {value1} 張", {
                value0: done,
                value1: queue.length,
              })
            : translateUiText("查看整張訂購單，直接通過或退回。")
        }
        actions={
          preview || rapid ? (
            <Button disabled={sending} onClick={back}>
              <LocalizedText text={"退出审批／返回清单"} />
            </Button>
          ) : (
            <Button loading={loading} onClick={() => void loadQueue()}>
              <LocalizedText text={"刷新"} />
            </Button>
          )
        }
      />
      {notice && (
        <p role="status" className="boss-notice">
          {notice}
        </p>
      )}
      {error && (
        <Alert
          showIcon
          type="error"
          message={translateValue(error, translateUi)}
          action={
            <Button disabled={sending} onClick={back}>
              <LocalizedText text={"返回清单"} />
            </Button>
          }
        />
      )}
      {loading && (
        <div className="boss-loading">
          <Spin tip="載入工單" />
        </div>
      )}
      {!preview && !loading && !rapid && (
        <>
          <div className="boss-list-tools">
            <Input.Search
              aria-label={translateUi("搜寻待审工单")}
              placeholder={translateUi("工单号或需求")}
              onSearch={setSearch}
              allowClear
            />
            <Button type="primary" disabled={!queue.length} onClick={() => setIntro(true)}>
              <LocalizedText text={"开始审批所有工单（"} />
              {queue.length}）
            </Button>
          </div>
          {!visible.length && <Empty description={translateUi("目前没有待审工单")} />}
          {visible.map((e) => (
            <Card key={`${e.orderId}-${e.targetId}`} className="boss-list-card">
              <div>
                <strong>{e.number}</strong>
                <Tag>{translateUi(e.stageLabel)}</Tag>
                <p>{e.title}</p>
              </div>
              <Button disabled={loading} icon={<EyeOutlined />} onClick={() => void open(e)}>
                <LocalizedText text={"预览及审批"} />
              </Button>
            </Card>
          ))}
        </>
      )}
      {preview && !loading && (
        <>
          <Card>
            <BossSummary
              preview={preview}
              onRemove={
                supplierSelectionRequired(preview.document) && preview.document.data.stage === "B"
                  ? (lineId, quoteId) => {
                      setPreview((p) =>
                        p ? { ...p, document: removeApprovalQuote(p.document, lineId, quoteId) } : p,
                      );
                      setSelections((s) => (s[lineId] === quoteId ? { ...s, [lineId]: "" } : s));
                    }
                  : undefined
              }
              onAdd={
                supplierSelectionRequired(preview.document) && preview.document.data.stage === "B"
                  ? (lineId, quote) => {
                      setPreview((p) =>
                        p ? { ...p, document: addApprovalQuote(p.document, lineId, quote) } : p,
                      );
                      setSelections((s) => ({ ...s, [lineId]: quote.id }));
                    }
                  : undefined
              }
              selections={selections}
              disabled={sending}
              onSelect={
                supplierSelectionRequired(preview.document)
                  ? (lineId, quoteId) => setSelections((s) => ({ ...s, [lineId]: quoteId }))
                  : undefined
              }
            />
            <label htmlFor="boss-note">
              <LocalizedText text={"审批备注（选填）"} />
            </label>
            <Input.TextArea
              id="boss-note"
              value={note}
              maxLength={4000}
              rows={2}
              disabled={sending}
              onChange={(e) => setNote(e.target.value)}
              placeholder={translateUi("如需说明退回原因，可在此补充")}
            />
          </Card>
          <div className="boss-decision-bar">
            <p>
              {preview.document.data.stage === "B"
                ? translateUiText(
                    preview.document.data.supplement_resource
                      ? "批准後買手可按本次選定的報價購買。"
                      : "通過後，全部子單批准才授權購買；退回則重新送審。點擊即生效。",
                  )
                : translateUiText("批准後自動送交下一級審批；退回則交經辦修訂。點擊即生效。")}
            </p>
            <div>
              <Button
                size="large"
                intent="recall"
                icon={<CloseOutlined />}
                disabled={sending}
                onClick={() => void decide("RETURNED")}
              >
                <LocalizedText text={"退回买手修订"} />
              </Button>
              <Button
                size="large"
                intent="submit"
                icon={<CheckOutlined />}
                disabled={
                  sending ||
                  !(preview.document.data.snapshot as { lines?: unknown[] })?.lines?.length ||
                  (supplierSelectionRequired(preview.document) &&
                    !selectionsComplete(preview.document, selections))
                }
                onClick={() => void decide("APPROVED")}
              >
                {sending
                  ? translateUiText("正在提交…")
                  : preview.document.data.stage === "B"
                    ? translateUiText("通過最終審批")
                    : translateUiText("通過整張單")}
              </Button>
            </div>
          </div>
        </>
      )}
      <Modal
        title={translateUi("即将进入快速审批模式")}
        open={intro}
        onCancel={() => setIntro(false)}
        okText={translateUi("我明白，开始审批")}
        cancelText={translateUi("暂不开始")}
        onOk={() => {
          setIntro(false);
          setRapid(true);
          setDone(0);
          setNotice("");
          if (queue[0]) void open(queue[0]);
        }}
      >
        <p>
          <LocalizedText text={"将依次展示目前全部 "} />
          {queue.length}
          <LocalizedText text={" 张待审订购单，每张包含完整石料及价格摘要。"} />
        </p>
        <p>
          <strong>
            <LocalizedText
              text={
                "每次点击「通过」或「退回」即立即生效，不会再次确认。退回交买手修订；最终审批须全部子单通过后才派发购买任务。"
              }
            />
          </strong>
        </p>
        <p>
          <LocalizedText
            text={"提交成功后自动显示下一张；退出时，已提交结果保留，未处理工单留在待审清单。"}
          />
        </p>
      </Modal>
    </div>
  );
}
