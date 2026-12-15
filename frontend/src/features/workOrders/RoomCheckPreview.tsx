import { DetailsCollapse } from "../../components/DetailsDisclosure";
import StoneSummary from "./StoneSummaryText";
import StoneQuantity from "./StoneQuantity";
import { Descriptions, Space } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import type { InquiryOrder } from "./Inquiry";
import { label, type Dict } from "./domain";
import type { ReplyChoice } from "./inquiryReply";
import { useTranslation } from "../../i18n/LocalizedText";

export default function RoomCheckPreview({
  lines,
  values,
}: {
  lines: InquiryOrder["lines"];
  values: Dict;
}) {
  const t = useTranslation();
  const results = values.results as Record<string, ReplyChoice>;
  return (
    <>
      <DetailsCollapse
        defaultActiveKey={lines.map((l) => l.id)}
        items={lines.map((line) => {
          const item = results[line.id];
          return {
            key: line.id,
            label: (
              <Space>
                <StoneSummary stone={line} />
                <Tag color={item?.result === "NONE" ? "red" : "green"}>
                  {t(item?.result === "NONE" ? "不具备" : "具备")}
                </Tag>
              </Space>
            ),
            children: <RoomCheckDetails item={item} />,
          };
        })}
      />
      <p>
        {t("整张工单备注")}：{String(values.comment || "—")}
      </p>
    </>
  );
}

export function RoomCheckDetails({ item }: { item?: ReplyChoice }) {
  const t = useTranslation();
  return (
    <>
      {item?.offers?.map((offer, index) => (
        <Descriptions
          key={index}
          className="section-card"
          bordered
          size="small"
          column={{ xs: 1, sm: 1, md: 2, lg: 2, xl: 2, xxl: 2 }}
          title={<StoneSummary stone={offer} />}
          items={[
            { key: "source", label: t("來源"), children: String(offer.source_reference || "—") },
            ...(
              ["kind", "stone_type", "description", "shape", "size", "grade", "specification"] as const
            ).map((key, i) => ({
              key,
              label: t(
                ["配石方式", "实际石种", "实际石料／品质描述", "形状", "实际尺码", "级别", "实际规格"][
                  i
                ],
              ),
              children:
                key === "kind"
                  ? t(offer[key] === "REWORK" ? "可改造" : "可直接用")
                  : String(offer[key] || "—"),
            })),
            {
              key: "quantity",
              label: t("确认可供量"),
              children: <StoneQuantity value={offer.quantity} unit={offer.unit} />,
            },
            ...("supply_room" in offer
              ? [
                  { key: "supply_room", label: t("供料石房"), children: t(label(offer.supply_room)) },
                  {
                    key: "weight",
                    label: t("确认重量"),
                    children: offer.weight
                      ? String(offer.weight) + " " + String(offer.weight_unit || "CT")
                      : "—",
                  },
                ]
              : []),
            ...(offer.kind === "REWORK"
              ? [
                  {
                    key: "input",
                    label: t("改造原料数量"),
                    children: <StoneQuantity value={offer.input_quantity} unit={offer.input_unit} />,
                  },
                  ...("supply_room" in offer
                    ? [
                        {
                          key: "notes",
                          label: t("改造备注（选填）"),
                          children:
                            [offer.rework_plan, offer.target_specification]
                              .filter(Boolean)
                              .join(" · ") || "—",
                        },
                      ]
                    : [
                        {
                          key: "plan",
                          label: t("改造方法及可行性确认"),
                          children: String(offer.rework_plan),
                        },
                        {
                          key: "target",
                          label: t("改造后可用规格／品质"),
                          children: String(offer.target_specification),
                        },
                      ]),
                ]
              : []),
          ]}
        />
      ))}
      <p>
        {t("石料备注")}：{item?.comment || "—"}
      </p>
    </>
  );
}
