import { DetailsSummary } from "../../components/DetailsDisclosure";
import { useState } from "react";
import { Form, InputNumber, Select } from "antd";
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  HolderOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import { Button } from "../../components/ActionButton";
import { useTranslation } from "../../i18n/LocalizedText";
import QuantityInput from "./QuantityInput";
import { stoneUnitOptions } from "./quantity";
import { supplierDisplay } from "./supplierDisplay";
import type { FulfilRecord } from "./InquiryFulfilment";

export default function DispatchStoneList({
  record,
  disabled,
  supplier,
}: {
  record: FulfilRecord;
  disabled: boolean;
  supplier?: string;
}) {
  const t = useTranslation();
  const form = Form.useFormInstance();
  const items = Form.useWatch("items", form) as { line_id?: string; quantity?: string }[] | undefined;
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const endDrag = () => {
    setDrag(null);
    setOver(null);
  };
  const options = record.lines
    .filter((line) => supplier === undefined || (line.supplier_key ?? line.supplier) === supplier)
    .map((l) => ({
      value: l.id,
      label: t("{value0} · {value1} · 待送 {value2} {value3}", {
        value0: l.stone_type,
        value1: [
          l.supplier_round === 0
            ? t("初始供应商（0 次新增）")
            : l.supplier_round
              ? t("第 {round} 次新增供应商", { round: l.supplier_round })
              : "",
          supplierDisplay(l.supplier),
        ]
          .filter(Boolean)
          .join(" · "),
        value2: record.remaining[l.id],
        value3: l.unit,
      }),
    }));
  return (
    <Form.List name="items">
      {(fields, { add, remove, move }) => (
        <>
          {fields.map((f) => {
            const item = items?.[f.name];
            const line = record.lines.find((l) => l.id === item?.line_id);
            const rowLabel = t("石料 {value0}", { value0: f.name + 1 });
            const canDrop = !disabled && drag !== null && drag !== f.key;
            return (
              <section
                key={f.key}
                className={"stone-entry-card dispatch-stone" + (over === f.key ? " is-drop-target" : "")}
                onDragOver={(e) => {
                  if (canDrop) {
                    e.preventDefault();
                    setOver(f.key);
                  }
                }}
                onDrop={(e) => {
                  if (!canDrop) return;
                  e.preventDefault();
                  const index = fields.findIndex((row) => row.key === drag);
                  if (index >= 0) move(index, f.name);
                  endDrag();
                }}
              >
                <span
                  className="stone-drag-handle"
                  aria-hidden="true"
                  draggable={!disabled && fields.length > 1}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", rowLabel);
                    setDrag(f.key);
                  }}
                  onDragEnd={endDrag}
                >
                  <HolderOutlined />
                </span>
                <details open id={`dispatch-stone-${record.id}-${f.name}`}>
                  <DetailsSummary>
                    <strong>{rowLabel}</strong>{" "}
                    {line &&
                      [line.stone_type, item?.quantity && `${item.quantity} ${line.unit}`]
                        .filter(Boolean)
                        .join(" · ")}
                  </DetailsSummary>
                  <div className="dispatch-stone-fields">
                    <Form.Item
                      name={[f.name, "line_id"]}
                      label={t("本次石料")}
                      rules={[{ required: true }]}
                    >
                      <Select options={options} />
                    </Form.Item>
                    <Form.Item
                      name={[f.name, "quantity"]}
                      label={`${t("送貨數量（需求單位）")} · ${line?.unit || "—"}`}
                      rules={[{ required: true }]}
                    >
                      <QuantityInput
                        unitPath={["items", f.name, "line_id"]}
                        resolveUnit={(id) => record.lines.find((l) => l.id === id)?.unit}
                        min={0.01}
                        stringMode
                      />
                    </Form.Item>
                    <Form.Item
                      name={[f.name, "reference_quantity"]}
                      label={t("送貨參考數量（選填）")}
                      extra={t("参考数量和单位可一起留空；如需填写，请两项都填。")}
                      dependencies={[["items", f.name, "reference_unit"]]}
                      rules={[
                        ({ getFieldValue }) => ({
                          required: !!getFieldValue(["items", f.name, "reference_unit"]),
                          message: t("已选参考单位，请填写参考数量。"),
                        }),
                      ]}
                    >
                      <InputNumber stringMode min={0.0001} precision={4} />
                    </Form.Item>
                    <Form.Item
                      name={[f.name, "reference_unit"]}
                      label={t("送貨參考單位（選填）")}
                      dependencies={[["items", f.name, "reference_quantity"]]}
                      rules={[
                        ({ getFieldValue }) => ({
                          required: !!getFieldValue(["items", f.name, "reference_quantity"]),
                          message: t("已填参考数量，请选择参考单位。"),
                        }),
                      ]}
                    >
                      <Select allowClear options={stoneUnitOptions} />
                    </Form.Item>
                  </div>
                </details>
                <div className="dispatch-stone-actions">
                  <Button
                    type="text"
                    disabled={disabled || f.name === 0}
                    icon={<ArrowUpOutlined />}
                    aria-label={t("上移第{value0}行", { value0: f.name + 1 })}
                    onClick={() => move(f.name, f.name - 1)}
                  />
                  <Button
                    type="text"
                    disabled={disabled || f.name === fields.length - 1}
                    icon={<ArrowDownOutlined />}
                    aria-label={t("下移第{value0}行", { value0: f.name + 1 })}
                    onClick={() => move(f.name, f.name + 1)}
                  />
                  <Button
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    aria-label={t("刪除石料 {value0}", { value0: f.name + 1 })}
                    onClick={() => remove(f.name)}
                  />
                </div>
              </section>
            );
          })}
          <Button
            block
            type="dashed"
            icon={<PlusOutlined />}
            className="inquiry-add-stone"
            onClick={() => add({})}
          >
            {t("新增本次送貨石料")}
          </Button>
        </>
      )}
    </Form.List>
  );
}
