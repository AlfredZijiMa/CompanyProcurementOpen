import PaperLetterhead from "./PaperLetterhead";
import { supplierDisplay } from "./supplierDisplay";
import { stoneSummary } from "./stoneSummary";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatDate } from "../../utils/dateFormat";
import StoneQuantity from "./StoneQuantity";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Card, Descriptions, Space, Table } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import type { Order } from "./domain";
import { label } from "./domain";
import { documentTitle } from "./documentNavigation";
import { claimTime } from "./InquiryRoomTask";

/** The downstream workflow's read-only paper, populated only from authorized API data. */
export default function OrderDocumentSheet({ order }: { order: Order }) {
  const translateUi = useTranslation();

  const confirmations = order.resources.filter((r) =>
    ["APPROVAL", "INVENTORY", "SUPPLY", "RECEIPT", "QC", "HK_REVIEW"].includes(r.kind || ""),
  );
  return (
    <Card
      className="purchase-paper section-card downstream-paper"
      title={translateUi(documentTitle(order.lines))}
    >
      <PaperLetterhead order={order} />
      <Descriptions
        column={{ xs: 1, md: 3 }}
        items={[
          { key: "title", label: translateUi("申请"), children: order.title },
          {
            key: "source",
            label: translateUi("柯打／生产单"),
            children: order.source_reference || "見原件",
          },
          { key: "room", label: translateUi("需求石房"), children: label(order.data.demand_room) },
          {
            key: "date",
            label: translateUi("日期"),
            children: formatDate(order.data.document_date || "—"),
          },
          { key: "status", label: translateUi("目前状态"), children: label(order.status) },
        ]}
      />
      <h2 className="purchase-paper-section">
        <LocalizedText text={"一、石料及订单明细"} />
      </h2>
      <Table
        className="purchase-paper-lines"
        rowKey="id"
        pagination={false}
        dataSource={order.lines}
        scroll={{ x: 1180 }}
        columns={[
          { title: translateUi("编号"), render: (_, l, i) => i + 1 },
          { title: translateUi("石类"), dataIndex: "stone_type" },
          ...(["shape", "size", "grade"] as const).map((key, i) => ({
            title: ["形狀", "尺碼", "級別"][i],
            render: (_: unknown, l: Order["lines"][number]) => String(l.data[key] || "—"),
          })),
          {
            title: translateUi("数量／单位"),
            render: (_, l) => <StoneQuantity value={l.quantity} unit={l.unit} />,
          },
          ...(["customer", "order_reference", "style", "order_date", "due_date"] as const).map(
            (key, i) => ({
              title: ["客名", "柯打NO", "款號", "開單期", "交貨期"][i],
              render: (_: unknown, l: Order["lines"][number]) =>
                String(l.data[key] || (key === "order_reference" ? order.source_reference : "") || "—"),
            }),
          ),
          {
            title: translateUi("品质／备注"),
            render: (_, l) => (
              <>
                {l.description}
                {!!l.data.specification && <p>{String(l.data.specification)}</p>}
              </>
            ),
          },
        ]}
      />
      {!!order.packets.length && (
        <>
          <h2 className="purchase-paper-section">
            <LocalizedText text={"二、订购及报价记录"} />
          </h2>
          {order.packets.map((p, index) => (
            <section className="section-card" key={p.id}>
              <Space wrap>
                <strong>
                  <LocalizedText text={"订购单 "} />
                  {index + 1}
                  <LocalizedText text={" · 第 "} />
                  {p.revision}
                  <LocalizedText text={" 版"} />
                </strong>
                <Tag>{label(p.status)}</Tag>
                <span>
                  <LocalizedText text={"买手："} />
                  {order.people[String(p.buyer_id)] || translateUiText("姓名資料待確認")}
                </span>
              </Space>
            </section>
          ))}
          <Table
            rowKey="id"
            dataSource={order.resources.filter((r) => r.kind === "QUOTE")}
            pagination={false}
            scroll={{ x: 700 }}
            columns={[
              {
                title: translateUi("石料"),
                render: (_, r) =>
                  stoneSummary(order.lines.find((l) => l.id === r.line_id)) || "見訂購明細",
              },
              {
                title: translateUi("供应商"),
                render: (_, r) => supplierDisplay(r.data.supplier_name || translateUi("見供應商記錄")),
              },
              {
                title: translateUi("单价／币种"),
                render: (_, r) => `${r.data.price ?? "—"} ${r.data.currency || ""}`,
              },
              {
                title: translateUi("状态"),
                render: (_, r) => (r.status === "RECORDED" ? "已記錄" : label(r.status)),
              },
            ]}
          />
        </>
      )}
      <h2 className="purchase-paper-section">
        <LocalizedText text={"前序处理及确认"} />
      </h2>
      {confirmations.length ? (
        <Table
          className="paper-upstream-records"
          rowKey="id"
          pagination={false}
          dataSource={confirmations}
          scroll={{ x: 850 }}
          columns={[
            {
              title: translateUi("确认项目"),
              render: (_, r) =>
                r.kind === "APPROVAL" ? (
                  <>
                    {r.data.stage === "A"
                      ? translateUiText("A預審")
                      : r.data.stage === "B"
                        ? translateUiText("B終審")
                        : translateUiText("採購審批")}
                    <LocalizedText text={" · 订购版次 "} />
                    {String(r.data.revision || "—")}
                    {order.packets.find((p) => p.id === r.packet_id)?.revision !== r.data.revision && (
                      <p>
                        <LocalizedText text={"历史版，不代表本版批准"} />
                      </p>
                    )}
                  </>
                ) : (
                  label(r.kind)
                ),
            },
            {
              title: translateUi("石料"),
              render: (_, r) => stoneSummary(order.lines.find((l) => l.id === r.line_id)) || "本張工單",
            },
            {
              title: translateUi("处理人"),
              render: (_, r) => order.people[String(r.actor_id)] || "姓名資料待確認",
            },
            { title: translateUi("确认结果"), render: (_, r) => label(r.status) },
            {
              title: translateUi("说明"),
              render: (_, r) => String(r.data.remarks || r.data.comment || r.data.reference || "—"),
            },
            {
              title: translateUi("时间（香港）"),
              render: (_, r) =>
                claimTime(
                  String(
                    r.data.signed_at ||
                      r.data.confirmed_at ||
                      r.data.approved_at ||
                      r.data.received_at ||
                      r.created_at ||
                      "",
                  ),
                ),
            },
          ]}
        />
      ) : (
        <p className="muted">
          <LocalizedText text={"尚无可查阅的前序确认记录；不代表已批准。"} />
        </p>
      )}
    </Card>
  );
}
