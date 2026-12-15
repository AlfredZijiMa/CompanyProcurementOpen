import { Card, Form, Input, InputNumber, Tag, Select, Space } from "antd";
import { useState } from "react";
import LotAutoBalance from "./LotAutoBalance";
import { PlusOutlined } from "@ant-design/icons";
import { Button } from "../../components/ActionButton";
import { useTranslation } from "../../i18n/LocalizedText";

export function lotBalance(
  lot: { received?: unknown; returned?: unknown; splits?: { weight?: unknown }[] } = {},
) {
  const retained = Number(lot.received || 0) - Number(lot.returned || 0);
  const allocated = (lot.splits || []).reduce((sum, row) => sum + Number(row.weight || 0), 0);
  const remaining = Number((retained - allocated).toFixed(8)) || 0;
  return { retained, allocated, remaining };
}
export default function LfLots({
  onUserChange,
  options = [],
}: {
  onUserChange: () => void;
  options?: { value: string; label: string }[];
}) {
  const [modes, setModes] = useState<Record<number, boolean>>({});
  const t = useTranslation();
  const required = [{ required: true, message: t("请填写此栏") }];
  return (
    <section className="lf-lots">
      <h3>{t("来石与分石明细")}</h3>
      <p className="muted">{t("一张收退货表可有多笔来石。每笔先填收量和退量，再按尺寸分配留用量。")}</p>
      <Form.List name="lots">
        {(lots, { add, remove }) => (
          <>
            {!lots.length && (
              <div className="lf-empty">{t("还没有来石记录。点击下方按钮，开始填写第 1 笔。")}</div>
            )}
            {lots.map((lot) => (
              <Card
                className="lf-lot"
                key={lot.key}
                size="small"
                title={t("来石第 {number} 笔", { number: lot.name + 1 })}
                extra={
                  <Button type="text" size="small" onClick={() => remove(lot.name)}>
                    {t("删除这笔来石")}
                  </Button>
                }
              >
                <h4>{t("1. 收货与退货")}</h4>
                {!!options.length && (
                  <Form.Item
                    name={[lot.name, "line_id"]}
                    label={t("对应订购石料（每笔独立选择）")}
                    rules={required}
                  >
                    <Select options={options} />
                  </Form.Item>
                )}
                <Space wrap>
                  <Form.Item
                    name={[lot.name, "received_pieces"]}
                    label={t("收货粒数（按粒申请时必填）")}
                  >
                    <InputNumber min={0} precision={2} />
                  </Form.Item>
                  <Form.Item
                    name={[lot.name, "returned_pieces"]}
                    label={t("退货粒数（按粒申请时必填）")}
                  >
                    <InputNumber min={0} precision={2} />
                  </Form.Item>
                  <Form.Item noStyle shouldUpdate>
                    {({ getFieldValue }) => {
                      const r = getFieldValue(["lots", lot.name, "received_pieces"]),
                        b = getFieldValue(["lots", lot.name, "returned_pieces"]);
                      return r != null && b != null ? (
                        <strong>
                          {t("留用粒数")} {Number(r) - Number(b)}
                        </strong>
                      ) : null;
                    }}
                  </Form.Item>
                </Space>
                <div className="lf-receipt-grid">
                  <Form.Item name={[lot.name, "received"]} label={t("收量／CT")} rules={required}>
                    <InputNumber precision={2} min={0.01} stringMode style={{ width: "100%" }} />
                  </Form.Item>
                  <Form.Item name={[lot.name, "returned"]} label={t("退量／CT")} rules={required}>
                    <InputNumber precision={2} min={0} stringMode style={{ width: "100%" }} />
                  </Form.Item>
                  <Form.Item noStyle shouldUpdate>
                    {({ getFieldValue }) => {
                      const b = lotBalance(getFieldValue(["lots", lot.name]));
                      return (
                        <div className="lf-retained">
                          <span>{t("本笔留用量／CT")}</span>
                          <strong>{b.retained.toFixed(2)}</strong>
                          <small>{t("收量 − 退量（自动计算）")}</small>
                        </div>
                      );
                    }}
                  </Form.Item>
                </div>
                <div className="lf-splits">
                  <h4>{t("2. 按尺寸填写分石用量")}</h4>
                  <LotAutoBalance
                    index={lot.name}
                    onUserChange={onUserChange}
                    onMode={(auto) =>
                      setModes((previous) =>
                        previous[lot.key] === auto ? previous : { ...previous, [lot.key]: auto },
                      )
                    }
                  />
                  <p className="muted">
                    {t("下方每行对应本笔来石的一项分石尺寸；各行用量合计须等于本笔留用量。")}
                  </p>
                  <Form.List name={[lot.name, "splits"]}>
                    {(splits, { add: addSplit, remove: removeSplit }) => (
                      <>
                        {splits.map((split) => (
                          <div className="lf-split-row" key={split.key}>
                            <span className="lf-split-index">
                              {t("分石 {number}", { number: split.name + 1 })}
                            </span>
                            <Form.Item name={[split.name, "size"]} label={t("尺寸")} rules={required}>
                              <Input />
                            </Form.Item>
                            <Form.Item
                              name={[split.name, "weight"]}
                              label={t(
                                modes[lot.key] && split.name === splits.length - 1
                                  ? "自动计算用量／CT"
                                  : "本尺寸用量／CT",
                              )}
                              rules={required}
                            >
                              <InputNumber
                                precision={2}
                                readOnly={modes[lot.key] && split.name === splits.length - 1}
                                min={0.01}
                                stringMode
                                style={{ width: "100%" }}
                              />
                            </Form.Item>
                            <Form.Item name={[split.name, "description"]} label={t("分石描述（选填）")}>
                              <Input />
                            </Form.Item>
                            <Form.Item name={[split.name, "pieces"]} label={t("分石粒数（未知留空）")}>
                              <InputNumber min={0} precision={2} placeholder={t("待确认")} />
                            </Form.Item>
                            <Form.Item
                              name={[split.name, "suborder_number"]}
                              label={t("分单编号（选填）")}
                            >
                              <Input maxLength={100} />
                            </Form.Item>
                            <Button type="text" size="small" onClick={() => removeSplit(split.name)}>
                              {t("删除此分石行")}
                            </Button>
                          </div>
                        ))}
                        <Button icon={<PlusOutlined />} onClick={() => addSplit({})}>
                          {t("为本笔增加一个分石尺寸")}
                        </Button>
                      </>
                    )}
                  </Form.List>
                  <Form.Item noStyle shouldUpdate>
                    {({ getFieldValue }) => {
                      const b = lotBalance(getFieldValue(["lots", lot.name]));
                      const filled = !!getFieldValue(["lots", lot.name, "received"]);
                      return (
                        <div className="lf-balance" role="status">
                          <span>
                            {t("分石合计：{quantity} CT", { quantity: b.allocated.toFixed(2) })}
                          </span>
                          {filled &&
                            (b.retained < 0 ? (
                              <Tag color="error">{t("退量不能超过收量")}</Tag>
                            ) : b.remaining < 0 ? (
                              <Tag color="error">
                                {t("超出留用量：{quantity} CT", {
                                  quantity: Math.abs(b.remaining).toFixed(2),
                                })}
                              </Tag>
                            ) : b.remaining > 0 ? (
                              <Tag color="orange">
                                {t("尚未分配：{quantity} CT", { quantity: b.remaining.toFixed(2) })}
                              </Tag>
                            ) : (
                              <Tag color="success">{t("本笔用量已核平")}</Tag>
                            ))}
                        </div>
                      );
                    }}
                  </Form.Item>
                </div>
              </Card>
            ))}
            <Button
              className="lf-add-lot"
              type="dashed"
              block
              icon={<PlusOutlined />}
              onClick={() => {
                add({ returned: "0", splits: [{}] });
                requestAnimationFrame(() => {
                  const rows = document.querySelectorAll(".lf-lot");
                  const last = rows[rows.length - 1];
                  last?.scrollIntoView({ block: "center" });
                  (last?.querySelector("input") as HTMLInputElement | null)?.focus({
                    preventScroll: true,
                  });
                });
              }}
            >
              {t("新增下一笔来石（独立收量／退量）")}
            </Button>
          </>
        )}
      </Form.List>
    </section>
  );
}
