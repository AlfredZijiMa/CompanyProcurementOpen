import { ToggleAction } from "../../components/DetailsDisclosure";
import { stoneCategoryOptions } from "./stoneCategories";
import { defaultDispatchRooms } from "./dispatchRooms";
import { stoneSummary } from "./stoneSummary";
import { useEffect, useState } from "react";
import { Checkbox, Form, InputNumber, Select } from "antd";
import {
  DeleteOutlined,
  PlusOutlined,
  HolderOutlined,
  ArrowUpOutlined,
  ArrowDownOutlined,
  ExclamationCircleOutlined,
} from "@ant-design/icons";
import Input from "../../components/DateInput";
import { Button } from "../../components/ActionButton";
import { useTranslation } from "../../i18n/LocalizedText";
import { label, newKey } from "./domain";
import type { Metadata } from "./domain";
import { stoneUnitOptions } from "./quantity";

export default function InquiryStoneList({
  meta,
  revision,
  onChange,
  expandToken = 0,
}: {
  meta: Metadata;
  revision: boolean;
  onChange: () => void;
  expandToken?: number;
}) {
  const t = useTranslation(),
    form = Form.useFormInstance();
  const [selected, setSelected] = useState<string[]>([]);
  const [drag, setDrag] = useState<string>();
  const [over, setOver] = useState<string>();
  const [collapsed, setCollapsed] = useState<string[]>([]);
  useEffect(() => {
    setCollapsed([]);
  }, [expandToken]);
  const watched = Form.useWatch("lines", form);
  return (
    <Form.List
      name="lines"
      rules={[
        {
          validator: async (_, value) => {
            if (!value?.length) throw Error(t("請至少新增一條石料。"));
          },
        },
      ]}
    >
      {(fields, { add, remove, move }, errors) => {
        const keyOf = (index: number): string => form.getFieldValue(["lines", index, "key"]);
        const selectedFields = fields.filter((field) => selected.includes(keyOf(field.name)));
        function deleteRows(indices: number[]) {
          const keys = indices.map(keyOf);
          remove(indices);
          setSelected((old) => old.filter((key) => !keys.includes(key)));
          onChange();
        }
        function reorder(from: number, to: number) {
          if (from !== to) {
            move(from, to);
            onChange();
          }
          setDrag(undefined);
          setOver(undefined);
        }
        return (
          <>
            <div className="stone-list-toolbar">
              <Checkbox
                checked={fields.length > 0 && selectedFields.length === fields.length}
                indeterminate={selectedFields.length > 0 && selectedFields.length < fields.length}
                onChange={(e) =>
                  setSelected(e.target.checked ? fields.map((field) => keyOf(field.name)) : [])
                }
              >
                {t("全選")}
              </Checkbox>
              <span>{t("已選 {count} 項", { count: selectedFields.length })}</span>
              <Button
                danger
                disabled={!selectedFields.length}
                icon={<DeleteOutlined />}
                onClick={() => deleteRows(selectedFields.map((field) => field.name))}
              >
                {t("刪除所選")}
              </Button>
              <div className="stone-card-collapse-tools">
                <Button onClick={() => setCollapsed([])}>{t("全部展開")}</Button>
                <Button onClick={() => setCollapsed(fields.map((field) => keyOf(field.name)))}>
                  {t("全部收合")}
                </Button>
              </div>
            </div>
            <div className="stone-card-list" role="region" aria-label={t("石料訂購列表")}>
              <div id="inquiry-stone-list" role="list">
                {fields.map((field) => {
                  const item = watched?.[field.name] || form.getFieldValue(["lines", field.name]);
                  const separateDispatch =
                    [...(item.query_rooms || [])].sort().join() !==
                    defaultDispatchRooms(item.category).sort().join();
                  const isCollapsed = collapsed.includes(item.key);
                  const summary = stoneSummary(item);
                  const accessible = (title: string) => `${field.name + 1} · ${t(title)}`;
                  const text = (name: string, title: string, max = 120) => (
                    <Form.Item label={t(title)} name={[field.name, name]} rules={[{ max }]}>
                      <Input
                        aria-label={accessible(title)}
                        title={form.getFieldValue(["lines", field.name, name]) || undefined}
                      />
                    </Form.Item>
                  );
                  return (
                    <div
                      className={`stone-entry-card${over === item.key && drag !== item.key ? " is-drop-target" : ""}${isCollapsed ? " is-collapsed" : ""}`}
                      role="listitem"
                      key={field.key}
                      onDragOver={(e) => {
                        if (!drag) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        setOver(item.key);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const from = fields.findIndex((f) => keyOf(f.name) === drag);
                        if (from >= 0) reorder(from, field.name);
                      }}
                    >
                      <span
                        className="stone-drag-handle"
                        draggable
                        role="img"
                        aria-label={t("拖動第{value0}行排序", { value0: field.name + 1 })}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("application/x-stone-card", item.key);
                          e.dataTransfer.effectAllowed = "move";
                          setDrag(item.key);
                        }}
                        onDragEnd={() => {
                          setDrag(undefined);
                          setOver(undefined);
                        }}
                      >
                        <HolderOutlined />
                      </span>
                      <div className="stone-card-heading">
                        <div className="stone-entry-selection">
                          <Checkbox
                            aria-label={accessible("選取石料")}
                            checked={selected.includes(item.key)}
                            onChange={(e) =>
                              setSelected((old) =>
                                e.target.checked
                                  ? [...old, item.key]
                                  : old.filter((key) => key !== item.key),
                              )
                            }
                          />
                          <strong>{t("石料 {value0}", { value0: field.name + 1 })}</strong>
                          <div className="stone-card-category" hidden={isCollapsed}>
                            <Form.Item
                              label={t("石料大類")}
                              name={[field.name, "category"]}
                              rules={[{ required: true }]}
                              getValueProps={(value) => ({
                                value: value === "DIAMOND" ? item.diamond_origin || "NATURAL" : value,
                              })}
                              getValueFromEvent={(value) => {
                                const diamond = ["NATURAL", "LAB_GROWN"].includes(value);
                                const category = diamond ? "DIAMOND" : value;
                                if (category !== item.category)
                                  form.setFieldValue(
                                    ["lines", field.name, "query_rooms"],
                                    defaultDispatchRooms(category),
                                  );
                                form.setFieldValue(
                                  ["lines", field.name, "diamond_origin"],
                                  diamond ? value : "",
                                );
                                return diamond ? "DIAMOND" : value;
                              }}
                            >
                              <Select
                                aria-label={accessible("石料大類")}
                                options={stoneCategoryOptions(meta.categories, t)}
                              />
                            </Form.Item>
                            <Form.Item name={[field.name, "diamond_origin"]} hidden>
                              <Input />
                            </Form.Item>
                          </div>
                          <span className="stone-card-summary" title={summary}>
                            {isCollapsed ? summary : item.stone_type}
                          </span>
                          {isCollapsed && separateDispatch && (
                            <ExclamationCircleOutlined
                              className="stone-summary-warning"
                              role="img"
                              aria-label={t("派发石房：本石料已单独设置")}
                              title={t("派发石房：本石料已单独设置")}
                            />
                          )}
                        </div>
                        <div className="stone-card-actions">
                          <Button
                            className="stone-card-toggle details-action-button"
                            type="text"
                            aria-expanded={!isCollapsed}
                            aria-controls={"stone-card-body-" + item.key}
                            onClick={() =>
                              setCollapsed((old) =>
                                isCollapsed ? old.filter((key) => key !== item.key) : [...old, item.key],
                              )
                            }
                          >
                            <ToggleAction expanded={!isCollapsed} />
                          </Button>
                          <Button
                            type="text"
                            icon={<ArrowUpOutlined />}
                            disabled={field.name === 0}
                            aria-label={t("上移第{value0}行", { value0: field.name + 1 })}
                            onClick={() => reorder(field.name, field.name - 1)}
                          />
                          <Button
                            type="text"
                            icon={<ArrowDownOutlined />}
                            disabled={field.name === fields.length - 1}
                            aria-label={t("下移第{value0}行", { value0: field.name + 1 })}
                            onClick={() => reorder(field.name, field.name + 1)}
                          />
                          <Button
                            type="text"
                            danger
                            icon={<DeleteOutlined />}
                            aria-label={t("刪除石料 {value0}", { value0: field.name + 1 })}
                            onClick={() => deleteRows([field.name])}
                          />
                        </div>
                      </div>
                      <div id={"stone-card-body-" + item.key} hidden={isCollapsed}>
                        <div className="stone-card-fields">
                          <Form.Item
                            label={t("石類")}
                            name={[field.name, "stone_type"]}
                            rules={[{ required: true, whitespace: true, max: 120 }]}
                          >
                            <Input aria-label={accessible("石類")} />
                          </Form.Item>
                          {text("shape", "形狀", 500)}
                          {text("size", "尺碼", 500)}
                          {text("grade", "級別", 500)}
                          <div className="stone-card-amount">
                            <Form.Item
                              label={t("數量")}
                              name={[field.name, "quantity"]}
                              rules={[{ required: true }]}
                            >
                              <InputNumber
                                aria-label={accessible("數量")}
                                stringMode
                                min="0.01"
                                precision={2}
                                style={{ width: "100%" }}
                              />
                            </Form.Item>
                            <Form.Item
                              label={t("單位")}
                              name={[field.name, "unit"]}
                              rules={[{ required: true }]}
                            >
                              <Select aria-label={accessible("數量單位")} options={stoneUnitOptions} />
                            </Form.Item>
                          </div>
                          {text("selling_price_text", "賣價", 500)}
                          {text("customer", "客名")}
                          {text("order_reference", "柯打NO")}
                          {text("style", "款號")}
                          <Form.Item label={t("開單日期")} name={[field.name, "order_date"]}>
                            <Input aria-label={accessible("開單日期")} type="date" />
                          </Form.Item>
                          <Form.Item label={t("交貨期")} name={[field.name, "due_date"]}>
                            <Input aria-label={accessible("交貨期")} type="date" />
                          </Form.Item>
                        </div>
                        <div className="stone-card-bottom">
                          <div
                            className={
                              separateDispatch ? "stone-card-dispatch is-custom" : "stone-card-dispatch"
                            }
                          >
                            <Form.Item
                              label={t("派發石房")}
                              name={[field.name, "query_rooms"]}
                              rules={[
                                {
                                  required: true,
                                  type: "array",
                                  min: 1,
                                  message: t("請至少選擇一個派發石房"),
                                },
                              ]}
                            >
                              <Checkbox.Group
                                aria-label={accessible("派發石房")}
                                options={meta.rooms
                                  .filter(
                                    (room) => item?.category !== "DIAMOND" || room !== "GEM_FACTORY",
                                  )
                                  .map((value) => ({ value, label: label(value) }))}
                              />
                            </Form.Item>
                            {separateDispatch && (
                              <div className="stone-dispatch-notice" role="status">
                                <ExclamationCircleOutlined /> {t("派发石房：本石料已单独设置")}
                              </div>
                            )}
                            {revision && item?.id && (
                              <Form.Item
                                name={[field.name, "retain_confirmations"]}
                                valuePropName="checked"
                              >
                                <Checkbox>{t("保留上一輪確認")}</Checkbox>
                              </Form.Item>
                            )}
                          </div>
                          <Form.Item
                            label={t("要求／備註（選填）")}
                            name={[field.name, "_notes"]}
                            rules={[{ max: 6000 }]}
                          >
                            <Input.TextArea
                              aria-label={accessible("要求／備註（選填）")}
                              autoSize={{ minRows: 2, maxRows: 5 }}
                              maxLength={6000}
                            />
                          </Form.Item>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <Form.ErrorList errors={errors.errors} />
            <Button
              className="inquiry-add-stone"
              block
              type="dashed"
              disabled={fields.length >= 100}
              icon={<PlusOutlined />}
              onClick={() => {
                add({
                  key: newKey(),
                  saved: false,
                  category: "GEMSTONE",
                  stone_type: "",
                  description: "",
                  quantity: "",
                  unit: "粒",
                  _notes: "",
                  query_rooms: defaultDispatchRooms("GEMSTONE"),
                });
                onChange();
              }}
            >
              {t("新增石料")}
            </Button>
          </>
        );
      }}
    </Form.List>
  );
}
