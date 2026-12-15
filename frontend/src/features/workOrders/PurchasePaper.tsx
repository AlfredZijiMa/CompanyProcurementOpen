import PaperLetterhead from "./PaperLetterhead";
import { stoneSummary } from "./stoneSummary";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "./quantity";
import { formatDate } from "../../utils/dateFormat";
import StoneQuantity from "./StoneQuantity";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Card, Descriptions, Space, Steps, Table, Typography } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { label } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import { claimTime } from "./InquiryRoomTask";
import { documentTitle } from "./documentNavigation";
import { internalStatusLabel } from "./InternalSourcing";
import type { Dict } from "./domain";
import { QuotationPaper } from "./InquiryQuotations";
import { ApprovalPaper } from "./InquiryApprovals";
import { BillingPaper } from "./InquiryBilling";
import { FulfilPaper } from "./InquiryFulfilment";
import { SupplementOperationLog } from "./SupplementHistory";

const roomColumns = ["GEM_FACTORY", "LF", "PY", "HK"];
const resultText: Record<string, string> = {
  NONE: "無可用料",
  AVAILABLE: "可直接用",
  REWORK: "可改石",
  MIXED: "可用＋可改石",
  HAVE: "具備，待補明細",
};

/** A familiar paper-order reading order, with no synthetic prices or signatures. */
export default function PurchasePaper({ order }: { order: InquiryOrder }) {
  const translateUi = useTranslation();

  const value = (line: InquiryOrder["lines"][number], key: string, fallback = "") =>
    String(line.data[key] || fallback || "—");
  const coverage = (id: string) => order.inquiry.coverage.find((c) => c.line_id === id);
  return (
    <Card
      className="section-card purchase-paper"
      title={
        <Space wrap>
          <span>{translateUi(documentTitle(order.lines))}</span>
          <Tag>
            <LocalizedText text={"需求记录 · 非正式采购单"} />
          </Tag>
        </Space>
      }
    >
      <PaperLetterhead order={order} />
      <Descriptions
        size="small"
        column={{ xs: 1, md: 3 }}
        items={[
          { key: "number", label: translateUi("表单编号"), children: order.number },
          {
            key: "date",
            label: translateUi("日期"),
            children: formatDate(order.data.document_date || "未另填"),
          },
          { key: "applicant", label: translateUi("申请人"), children: order.inquiry.creator },
          { key: "room", label: translateUi("申请石房"), children: label(order.data.demand_room) },
          {
            key: "phone",
            label: translateUi("联络电话"),
            children: String(order.data.applicant_phone || "—"),
          },
          { key: "source", label: translateUi("柯打／生产单号"), children: order.source_reference },
        ]}
      />
      <h2 className="purchase-paper-section">
        <LocalizedText text={"一、石料及订单明细"} />
      </h2>
      <p className="muted">
        <LocalizedText text={"栏位沿用原订购表次序；客名、柯打及款号可逐项填写，空白沿用表头。"} />
      </p>
      <Table
        className="purchase-paper-lines"
        rowKey="id"
        pagination={false}
        dataSource={order.lines}
        scroll={{ x: 1180 }}
        columns={[
          { title: translateUi("编号"), width: 65, render: (_, line, index) => index + 1 },
          { title: translateUi("石类"), dataIndex: "stone_type", width: 110 },
          { title: translateUi("形状"), render: (_, line) => value(line, "shape") },
          { title: translateUi("尺码"), render: (_, line) => value(line, "size") },
          { title: translateUi("级别"), render: (_, line) => value(line, "grade") },
          {
            title: translateUi("数量／单位"),
            render: (_, line) => <StoneQuantity value={line.quantity} unit={line.unit} />,
          },
          {
            title: translateUi("客名"),
            render: (_, line) => value(line, "customer", String(order.data.customer || "")),
          },
          {
            title: translateUi("柯打NO"),
            render: (_, line) => value(line, "order_reference", order.source_reference),
          },
          {
            title: translateUi("款号"),
            render: (_, line) => value(line, "style", String(order.data.style || "")),
          },
          { title: translateUi("开单期"), render: (_, line) => value(line, "order_date") },
          { title: translateUi("交货期"), render: (_, line) => value(line, "due_date") },
          {
            title: translateUi("品质要求／备注"),
            width: 200,
            render: (_, line) => (
              <>
                {line.description}
                {!!line.data.specification && <p>{String(line.data.specification)}</p>}
                {!!line.data.request_note && (
                  <p>
                    <LocalizedText text={"原表申请备注："} />
                    {String(line.data.request_note)}
                  </p>
                )}
              </>
            ),
          },
        ]}
      />
      <h2 className="purchase-paper-section">
        <LocalizedText text={"二、存货有无石／相近尺码、级别可改石资料"} />
      </h2>
      <Table
        className="purchase-paper-stock"
        rowKey="id"
        pagination={false}
        dataSource={order.lines}
        scroll={{ x: 1080 }}
        columns={[
          {
            title: translateUi("编号／石类"),
            width: 150,
            render: (_, line, index) => `${index + 1} · ${line.stone_type}`,
          },
          ...roomColumns.map((room) => ({
            title: label(room),
            render: (_: unknown, line: InquiryOrder["lines"][number]) => {
              const target = order.inquiry.room_targets?.[line.id] || order.inquiry.query_rooms;
              if (!target.includes(room))
                return (
                  <span className="muted">
                    <LocalizedText text={"本轮未查询"} />
                  </span>
                );
              const reply = order.inquiry.replies.find(
                (r) => r.line_id === line.id && r.data.room === room,
              );
              if (!reply)
                return (
                  <span className="muted">
                    {order.inquiry.completed_rooms.includes(room)
                      ? translateUiText("已回覆（依權限查閱）")
                      : ["DRAFT", "WITHDRAWN", "REVISION_DRAFT"].includes(order.status)
                        ? translateUiText("尚未派發")
                        : translateUiText("待查詢")}
                  </span>
                );
              return (
                <Space direction="vertical" size={2}>
                  <Tag color={reply.data.result === "NONE" ? "red" : "green"}>
                    {resultText[String(reply.data.result)] || translateUiText("已回覆")}
                  </Tag>
                  <small>
                    {order.people[String(reply.actor_id)] || translateUiText("姓名資料待確認")}
                  </small>
                </Space>
              );
            },
          })),
          {
            title: translateUi("已确认采用"),
            render: (_, line) => (
              <StoneQuantity value={coverage(line.id)?.confirmed_quantity || "0"} unit={line.unit} />
            ),
          },
          {
            title: translateUi("尚缺"),
            render: (_, line) => (
              <Tag color={coverage(line.id)?.fully_covered ? "green" : "orange"}>
                <StoneQuantity value={coverage(line.id)?.gap || line.quantity} unit={line.unit} />
              </Tag>
            ),
          },
        ]}
      />
      <Typography.Paragraph className="purchase-paper-note">
        <LocalizedText
          text={
            "价格及供应商报价在询价阶段填写。石房签回、价格确认及打印资料，均不等同老板／审批主管的采购批准。"
          }
        />
      </Typography.Paragraph>
      {!!order.inquiry.offers.length && (
        <>
          <h2 className="purchase-paper-section">
            <LocalizedText text={"可用／可改造石料与采用现状"} />
          </h2>
          <Table
            rowKey="id"
            pagination={false}
            scroll={{ x: 900 }}
            dataSource={order.inquiry.offers}
            columns={[
              {
                title: translateUi("需求石料"),
                render: (_, o) => stoneSummary(order.lines.find((l) => l.id === o.line_id)) || "—",
              },
              {
                title: translateUi("供料石房／确认人"),
                render: (_, o) => (
                  <>
                    {label(o.room)}
                    <br />
                    {order.people[String(o.actor_id)] || translateUiText("姓名資料待確認")}
                  </>
                ),
              },
              {
                title: translateUi("来源／实际石料"),
                render: (_, o) => (
                  <>
                    <strong>{o.source_reference}</strong>
                    <br />
                    {stoneSummary(o)}
                    <br />
                    {[o.shape, o.size, o.grade, o.specification].filter(Boolean).join("／")}
                  </>
                ),
              },
              {
                title: translateUi("配石方式"),
                render: (_, o) => (
                  <>
                    <Tag color={o.kind === "REWORK" ? "orange" : "green"}>{resultText[o.kind]}</Tag>
                    {o.kind === "REWORK" && (
                      <p>
                        {o.rework_plan} · <StoneQuantity value={o.input_quantity} unit={o.input_unit} />{" "}
                        → {o.target_specification}
                      </p>
                    )}
                  </>
                ),
              },
              {
                title: translateUi("确认可供量"),
                render: (_, o) => <StoneQuantity value={o.quantity} unit={o.unit} />,
              },
              {
                title: translateUi("已确认采用量"),
                render: (_, o) => (
                  <StoneQuantity
                    value={order.inquiry.adoptions
                      .filter((a) => a.data.offer_id === o.id)
                      .reduce((sum, a) => sum + Number(a.quantity || 0), 0)}
                    unit={o.unit}
                  />
                ),
              },
            ]}
          />
        </>
      )}
      {!!order.inquiry.adoptions.length && (
        <>
          <h2 className="purchase-paper-section">
            <LocalizedText text={"配石采用确认"} />
          </h2>
          {order.inquiry.adoptions.map((a) => (
            <p key={a.id}>
              {stoneSummary(order.lines.find((l) => l.id === a.line_id))} ·{" "}
              {String((a.data.offer_snapshot as Dict | undefined)?.source_reference || "—")}
              <LocalizedText text={" · 采用 "} />
              {formatStoneQuantity(a.quantity)} {a.unit} ·{" "}
              {order.people[String(a.actor_id)] || translateUiText("姓名資料待確認")} ·{" "}
              {claimTime(String(a.data.confirmed_at || ""))}
              {!!a.data.remarks && <> · {String(a.data.remarks)}</>}
            </p>
          ))}
        </>
      )}
      {!!order.inquiry.internal?.cases.length && (
        <>
          <h2 className="purchase-paper-section">
            <LocalizedText text={"具名核查／内调交收进度"} />
          </h2>
          {order.inquiry.internal.cases.map((c) => (
            <section
              className="paper-internal-case"
              key={c.id}
              aria-label={translateValue(
                translateUiText("{value0}內調進度", { value0: c.assignee }),
                translateUi,
              )}
            >
              <Space wrap>
                <strong>{c.assignee}</strong>
                <Tag color={c.handoff_complete ? "green" : "blue"}>{internalStatusLabel(c)}</Tag>
              </Space>
              {["CHECKING", "READY_TO_SHIP", "IN_TRANSIT", "RECEIPT_ACCEPTED", "RECEIVED"].includes(
                c.status,
              ) ? (
                <Steps
                  className="status-flow-steps"
                  size="small"
                  current={["CHECKING", "READY_TO_SHIP"].includes(c.status) ? 0 : 1}
                  status={c.status === "RECEIVED" ? "finish" : undefined}
                  items={["核查及发出", "验收及办结"].map((title) => ({
                    title: <LocalizedText text={title} />,
                  }))}
                />
              ) : (
                <p>
                  <LocalizedText
                    text={
                      c.handoff_complete
                        ? "核查已完成，缺口已转外购"
                        : "核查结果已返回，仍有缺口需处理。"
                    }
                  />
                </p>
              )}
              <p>
                <LocalizedText text={"本次待补："} />
                {order.lines
                  .filter((l) => (c.data.line_ids as string[]).includes(l.id))
                  .map(
                    (l) => `${l.stone_type} ${(c.data.gaps as Record<string, string>)[l.id]} ${l.unit}`,
                  )
                  .join("；")}
              </p>
              {c.checks.map((r) => (
                <div key={r.id}>
                  <strong
                    className="stone-summary"
                    title={stoneSummary(order.lines.find((l) => l.id === r.line_id))}
                  >
                    {stoneSummary(order.lines.find((l) => l.id === r.line_id))}：
                    {resultText[String(r.data.result)] || translateUiText("已核對")}
                  </strong>
                  {((r.data.offers as Dict[]) || []).map((o) => (
                    <p key={String(o.id)}>
                      {String(o.source_reference)} · {String(o.stone_type)} · {String(o.description)} ·{" "}
                      {resultText[String(o.kind)]} · {String(o.quantity)} {String(o.unit)}
                      <LocalizedText text={"／重量 "} />
                      {o.weight ? String(o.weight) + " " + String(o.weight_unit || "CT") : "—"}
                      {o.kind === "REWORK"
                        ? translateUiText(" · 改造：{value0}", { value0: String(o.rework_plan || "—") })
                        : ""}
                    </p>
                  ))}
                  {!!r.data.comment && (
                    <p>
                      <LocalizedText text={"石料备注："} />
                      {String(r.data.comment)}
                    </p>
                  )}
                </div>
              ))}
              {!!c.data.check_remarks && (
                <p>
                  <LocalizedText text={"核对说明："} />
                  {String(c.data.check_remarks)}
                </p>
              )}
              {!!c.data.shipped_at && (
                <p>
                  <LocalizedText text={"送货单："} />
                  {String(c.data.delivery_number || "—")}
                  <LocalizedText text={" · 快递单号："} />
                  {String(c.data.tracking_number || "未登記")}
                  <LocalizedText text={" · 运输："} />
                  {String(c.data.transport_reference || "—")}
                  <LocalizedText text={" · 发料时间："} />
                  {claimTime(String(c.data.shipped_at))}
                </p>
              )}
              {((c.data.receipts as Dict[]) || []).map((r) => (
                <p key={String(r.offer_id)}>
                  <LocalizedText text={"验收："} />
                  {String(r.source_reference)} · {String(r.stone_type)}
                  <LocalizedText text={" · 可用量 "} />
                  {String(r.quantity)} {String(r.unit)}
                  <LocalizedText text={"／重量 "} />
                  {String(r.weight)} {String(r.weight_unit)}
                </p>
              ))}
              {!!c.data.receipt_remarks && (
                <p>
                  <LocalizedText text={"验收说明："} />
                  {String(c.data.receipt_remarks)}
                </p>
              )}
              {!!c.data.completion_remarks && (
                <p>
                  <LocalizedText text={"办结说明："} />
                  {String(c.data.completion_remarks)}
                </p>
              )}
            </section>
          ))}
        </>
      )}
      <h2 className="purchase-paper-section">
        <LocalizedText text={"历次具名确认"} />
      </h2>
      <div className="paper-confirmations">
        {roomColumns.map((room) => {
          const replies = order.inquiry.replies.filter((r) => r.data.room === room);
          return (
            <div key={room}>
              <strong>
                {label(room)}
                <LocalizedText text={"确认"} />
              </strong>
              {replies.length ? (
                replies.map((r) => (
                  <p key={r.id}>
                    <LocalizedText text={"石料 "} />
                    {order.lines.findIndex((l) => l.id === r.line_id) + 1} ·{" "}
                    {order.people[String(r.actor_id)] || translateUiText("姓名資料待確認")}
                    <br />
                    {resultText[String(r.data.result)] || translateUiText("已回覆")} ·{" "}
                    {claimTime(String(r.data.replied_at || ""))}
                    {!!r.data.comment && (
                      <>
                        <br />
                        {String(r.data.comment)}
                      </>
                    )}
                  </p>
                ))
              ) : (
                <span className="muted">
                  <LocalizedText text={"尚无可查阅的确认"} />
                </span>
              )}
            </div>
          );
        })}
      </div>
      {!!order.inquiry.internal?.cases.length && (
        <div className="paper-confirmations">
          {order.inquiry.internal.cases.map((c) => (
            <div key={c.id}>
              <strong>
                <LocalizedText text={"具名核对 · "} />
                {c.assignee}
              </strong>
              {c.checks.map((check) => (
                <p key={check.id}>
                  {stoneSummary(order.lines.find((l) => l.id === check.line_id))} ·{" "}
                  {check.data.result === "NONE"
                    ? translateUiText("不具備")
                    : translateUiText("已核查候選石料")}
                  <br />
                  {claimTime(String(check.data.checked_at || ""))}
                </p>
              ))}
              {!!c.data.received_at && (
                <p>
                  <LocalizedText text={"验收："} />
                  {order.inquiry.creator} · {claimTime(String(c.data.received_at))}
                </p>
              )}
              {!!c.data.completed_at && (
                <p>
                  <LocalizedText text={"办结："} />
                  {c.assignee} · {claimTime(String(c.data.completed_at))}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
      {!!order.inquiry.replies.some((r) => r.data.order_comment) && (
        <section>
          <h2 className="purchase-paper-section">
            <LocalizedText text={"石房整单回复备注"} />
          </h2>
          {order.inquiry.replies
            .filter(
              (r, i, all) =>
                r.data.order_comment &&
                all.findIndex(
                  (other) =>
                    other.data.room === r.data.room && other.data.order_comment === r.data.order_comment,
                ) === i,
            )
            .map((r) => (
              <p key={r.id}>
                {label(r.data.room)} ·{" "}
                {order.people[String(r.actor_id)] || translateUiText("姓名資料待確認")} ·{" "}
                {claimTime(String(r.data.replied_at || ""))}：{String(r.data.order_comment)}
              </p>
            ))}
        </section>
      )}
      {!!order.inquiry.external?.application && (
        <section>
          <h2 className="purchase-paper-section">
            <LocalizedText text={"外购申请资料"} />
          </h2>
          <Descriptions
            size="small"
            column={{ xs: 1, md: 2 }}
            items={[
              {
                key: "number",
                label: translateUi("申购编号"),
                children: String(order.inquiry.external.application.data.number || "—"),
              },
              {
                key: "remarks",
                label: translateUi("申购说明"),
                children: String(order.inquiry.external.application.data.remarks || "—"),
              },
              {
                key: "origin",
                label: translateUi("采购来源"),
                children:
                  ({ MAINLAND: "內地", HK: "香港", OVERSEAS: "海外" } as Record<string, string>)[
                    String(order.inquiry.external.application.data.origin)
                  ] || "尚未選擇",
              },
              {
                key: "date",
                label: translateUi("申请时间"),
                children: claimTime(String(order.inquiry.external.application.data.requested_at || "")),
              },
              {
                key: "submitted",
                label: translateUi("正式提交时间"),
                children: claimTime(String(order.inquiry.external.application.data.submitted_at || "")),
              },
            ]}
          />
        </section>
      )}
      {!!order.inquiry.external?.application &&
        ((order.inquiry.external.application.data.items || []) as Record<string, unknown>[])
          .filter((i) => i.amendment_note)
          .map((i) => (
            <section key={String(i.id)}>
              <h3>
                {String(i.stone_type)} · {translateUi("申購補充說明")}
              </h3>
              <p style={{ whiteSpace: "pre-wrap" }}>
                {String(i.amendment_note)}
                <br />
                {String(i.amendment_reference || "")}
              </p>
            </section>
          ))}
      {!!order.data.comment && (
        <p>
          <LocalizedText text={"申请备注："} />
          {String(order.data.comment)}
        </p>
      )}
      {!!order.inquiry.excel_imports?.length && (
        <div className="purchase-paper-note">
          <LocalizedText text={"Excel带入记录："} />
          {order.inquiry.excel_imports.map((p) => p.filename).join("、")}
          <LocalizedText text={"。仅保留记录，不保存原档，以工单内容为准。"} />
        </div>
      )}
      {!!order.inquiry.external?.signatures.length && (
        <>
          <h2 className="purchase-paper-section">
            <LocalizedText text={"三、石房申购签回"} />
          </h2>
          <Space wrap>
            {order.inquiry.external.signatures.map((s) => (
              <div className="purchase-paper-signature" key={s.id}>
                <strong>
                  {label(s.data.room)} · {String((s.data.item as Record<string, unknown>).stone_type)}
                </strong>
                <Tag
                  color={
                    s.status === "CONFIRMED" ? "green" : s.status === "RETURNED" ? "red" : "default"
                  }
                >
                  {s.status === "CONFIRMED"
                    ? translateUiText("已簽回")
                    : s.status === "RETURNED"
                      ? translateUiText("已退回")
                      : translateUiText("待簽回")}
                </Tag>
                <span>{s.signer || translateUiText("尚未簽回")}</span>
                {!!s.data.signed_at && <small>{claimTime(String(s.data.signed_at))}</small>}
                {!!s.data.remarks && <p>{String(s.data.remarks)}</p>}
              </div>
            ))}
          </Space>
        </>
      )}
      <QuotationPaper order={order} />
      <ApprovalPaper order={order} />
      <FulfilPaper order={order} />
      <SupplementOperationLog items={order.inquiry.fulfilment?.supplement_operations} />
      <BillingPaper order={order} />
    </Card>
  );
}
