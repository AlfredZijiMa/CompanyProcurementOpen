import { DetailsCollapse } from "../../components/DetailsDisclosure";
import { FactoryPriceSummary } from "./FactoryPrice";
import { stoneSummary } from "./stoneSummary";
import { formatDate } from "../../utils/dateFormat";
import PoReference from "./PoReference";
import type { ReactNode } from "react";
import { Alert, Card, Descriptions, Space } from "antd";
import { useTranslation } from "../../i18n/LocalizedText";
import { label, type Dict } from "./domain";
import { RoomCheckDetails } from "./RoomCheckPreview";
import type { ReplyChoice } from "./inquiryReply";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import type { InquiryOrder } from "./Inquiry";

/** Saved data only. Editing and workflow mutations stay outside the preview. */
export default function InquiryDraftReview({
  order,
  actions,
  draft = true,
  expanded = true,
  reviewContent,
  lineReview,
  reviewNotice,
  pendingCheck,
}: {
  order: InquiryOrder;
  actions?: ReactNode;
  draft?: boolean;
  expanded?: boolean;
  reviewContent?: ReactNode;
  lineReview?: (line: InquiryOrder["lines"][number]) => ReactNode;
  reviewNotice?: string;
  pendingCheck?: { room: string; values: Dict };
}) {
  const t = useTranslation();
  const show = (value: unknown) =>
    value === undefined || value === null || value === "" ? "—" : formatDate(value);
  const checks = new Map<string, { results: Record<string, ReplyChoice>; comment: string }>();
  for (const reply of order.inquiry.replies || []) {
    const room = String(reply.data.room);
    const check = checks.get(room) || { results: {}, comment: "" };
    check.results[String(reply.line_id)] = {
      result: String(reply.data.result),
      offers: reply.data.offers as Dict[] | undefined,
      comment: String(reply.data.comment || ""),
    };
    check.comment = String(reply.data.order_comment || "");
    checks.set(room, check);
  }
  if (pendingCheck)
    checks.set(pendingCheck.room, {
      results: pendingCheck.values.results as Record<string, ReplyChoice>,
      comment: String(pendingCheck.values.comment || ""),
    });
  const fields = [
    ["customer", "客名"],
    ["style", "款号"],
    ["document_date", "日期"],
    ["applicant_phone", "联络电话"],
    ["comment", "申请备注"],
  ] as const;
  return (
    <Card
      className="section-card inquiry-draft-review"
      title={t(draft ? "提交前核对工单" : "工单内容预览")}
    >
      <Alert
        type={reviewNotice ? "success" : "info"}
        showIcon
        message={
          reviewNotice ||
          t(
            draft
              ? "以下为已保存的草稿，只读不可修改。请核对后返回编辑、正式提交或删除。"
              : "以下为当前已保存的工单内容，只读不可修改；处理进度及后续操作以当前流程为准。",
          )
        }
      />
      <DetailsCollapse
        className="inquiry-draft-preview"
        defaultActiveKey={expanded ? ["draft"] : []}
        items={[
          {
            key: "draft",
            label: t(draft ? "查看工单草稿 · {count} 项石料" : "查看工单内容 · {count} 项石料", {
              count: order.lines.length,
            }),
            children: (
              <div className="inquiry-draft-readonly">
                <Descriptions
                  bordered
                  size="small"
                  column={{ xs: 1, sm: 2 }}
                  items={[
                    { key: "title", label: t("工单标题"), children: order.title },
                    { key: "number", label: t("表单编号"), children: order.number },
                    {
                      key: "source",
                      label: t("訂購表 PO／來源單號"),
                      children: <PoReference value={order.source_reference} />,
                    },
                    { key: "room", label: t("需求石房"), children: label(order.data.demand_room) },
                    ...fields.map(([key, title]) => ({
                      key,
                      label: t(title),
                      children: show(order.data[key]),
                    })),
                    {
                      key: "rooms",
                      label: t("派发查询石房"),
                      children: order.inquiry.query_rooms.map(label).join(" / "),
                    },
                  ]}
                />
                {order.lines.map((line, index) => (
                  <Card
                    key={line.id}
                    size="small"
                    className="inquiry-draft-stone"
                    title={
                      <span className="stone-summary" title={stoneSummary(line)}>
                        {t("石料 {index} · {stone}", { index: index + 1, stone: stoneSummary(line) })}
                      </span>
                    }
                  >
                    <Descriptions
                      size="small"
                      column={{ xs: 1, sm: 2 }}
                      items={[
                        { key: "category", label: t("石料大类"), children: label(line.category) },
                        ...(
                          [
                            "shape",
                            "size",
                            "grade",
                            "specification",
                            "selling_price_text",
                            "order_date",
                            "due_date",
                            "request_note",
                          ] as const
                        ).map((key, i) => ({
                          key,
                          label: t(
                            [
                              "形状",
                              "尺码",
                              "级别",
                              "其他规格／备注",
                              "賣價",
                              "开单期",
                              "交货期",
                              "原Excel申请备注",
                            ][i],
                          ),
                          children: show(line.data[key]),
                        })),
                        {
                          key: "description",
                          label: t("石料描述／品质要求"),
                          children: line.description,
                        },
                        ...(order.inquiry.quotation?.can_view_prices
                          ? order.inquiry.quotation.packets.flatMap((packet) => {
                              const choice = (packet.data.choices as Record<string, Dict> | undefined)?.[
                                line.id
                              ];
                              return choice?.factory_price != null && choice.factory_price !== ""
                                ? [
                                    {
                                      key: "factory-" + packet.id,
                                      label: t("厂价"),
                                      children: <FactoryPriceSummary choice={choice} />,
                                    },
                                  ]
                                : [];
                            })
                          : []),
                        ...(["customer", "order_reference", "style"] as const).map((key, i) => ({
                          key,
                          label: t(["客名", "柯打／生产单号", "款号"][i]),
                          children: show(
                            line.data[key] ||
                              (key === "order_reference" ? order.source_reference : order.data[key]),
                          ),
                        })),
                        {
                          key: "rooms",
                          label: t("本石料确认石房"),
                          children: (Array.isArray(line.data.query_rooms) && line.data.query_rooms.length
                            ? line.data.query_rooms
                            : order.inquiry.query_rooms
                          )
                            .map(label)
                            .join(" / "),
                        },
                      ]}
                    />
                    {Array.from(checks, ([room, check]) => {
                      const item = check.results[line.id];
                      return item ? (
                        <div key={room} className="room-check-inline">
                          <Space wrap>
                            <strong>
                              {t(label(room))} · {t("结果")}
                            </strong>
                            <Tag color={item.result === "NONE" ? "red" : "green"}>
                              {t(item.result === "NONE" ? "不具备" : "具备")}
                            </Tag>
                          </Space>
                          <RoomCheckDetails item={item} />
                        </div>
                      ) : null;
                    })}
                    {lineReview?.(line)}
                  </Card>
                ))}
              </div>
            ),
          },
        ]}
      />
      {Array.from(checks, ([room, check]) => (
        <p key={room}>
          {checks.size > 1 ? `${t(label(room))} · ` : ""}
          {t("整张工单备注")}：{check.comment || "—"}
        </p>
      ))}
      {reviewContent}
      {actions && (
        <Space wrap className="inquiry-draft-actions">
          {actions}
        </Space>
      )}
    </Card>
  );
}
