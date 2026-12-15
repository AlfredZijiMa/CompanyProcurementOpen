import { DetailsCollapse } from "../../components/DetailsDisclosure";
import { stoneSummary } from "./stoneSummary";
import { useState } from "react";
import { Alert, Card, Form, Input, Select, Space, Descriptions } from "antd";
import { Button } from "../../components/ActionButton";
import { useTranslation } from "../../i18n/LocalizedText";
import type { Dict } from "./domain";
import type { InquiryOrder } from "./Inquiry";

export default function ExternalRevision({
  order,
  busy,
  send,
}: {
  order: InquiryOrder;
  busy: boolean;
  send: (action: string, data: Dict) => Promise<string>;
}) {
  const t = useTranslation(),
    state = order.inquiry.external,
    app = state?.application;
  const [editing, setEditing] = useState(false);
  if (!app || !state?.can_amend) return null;
  const items = app.data.items as Dict[];
  const draft = app.data.revision_draft as
    | {
        line_ids: string[];
        reason: string;
        items: { line_id: string; note: string; reference: string }[];
      }
    | undefined;
  const revising = app.status === "REVISING";
  const returned = [
    ...new Set(
      state.signatures
        .filter((s) => s.status === "RETURNED")
        .map((s) => String((s.data.item as Dict).id)),
    ),
  ];
  const validDraft = !!draft?.items.every((i) => i.note.trim());
  return (
    <Card className="section-card external-revision-branch" title={t("外購申請局部修訂")}>
      <Alert
        className="section-card"
        showIcon
        type="warning"
        message={t("額外處理分支：會影響採購前簽回進度")}
        description={
          <>
            <p>
              {t(
                "僅用於補充申購說明及核對參考。開始修訂會暫停本申請簽回；重新送簽後，所選石料的所有必要石房須重新確認，其他石料已確認結果及前段核查保留。簽回再次齊備後才能提交外購申請。",
              )}
            </p>
            <p style={{ marginBottom: 0 }}>
              {t(
                "原石種、規格、需求量及已確認供料不可在此修改，外購缺口由系統計算；如原需求或供料有誤，須回到來源節點重新核查。",
              )}
            </p>
          </>
        }
      />
      {state.signatures
        .filter((s) => s.status === "RETURNED")
        .map((s) => (
          <Alert
            key={s.id}
            className="section-card"
            type="warning"
            showIcon
            message={String((s.data.item as Dict).stone_type)}
            description={String(s.data.remarks || "")}
          />
        ))}
      {!revising ? (
        <Form
          key={app.id + order.version}
          layout="vertical"
          initialValues={{ line_ids: returned }}
          disabled={busy}
          onFinish={(v) =>
            void send("external-revision-begin", v).then((error) => {
              if (!error) setEditing(true);
            })
          }
        >
          <Form.Item name="line_ids" label={t("本次修訂石料")} rules={[{ required: true }]}>
            <Select
              mode="multiple"
              options={items.map((i) => ({
                value: String(i.id),
                label: stoneSummary({ ...i, quantity: i.gap }),
              }))}
            />
          </Form.Item>
          <Form.Item name="remarks" label={t("修訂原因")} rules={[{ required: true, whitespace: true }]}>
            <Input.TextArea maxLength={4000} />
          </Form.Item>
          <Button htmlType="submit" type="primary" loading={busy}>
            {t("開始局部修訂")}
          </Button>
        </Form>
      ) : (
        <>
          <p>
            {t("修訂原因")}：{draft?.reason}
          </p>
          <Alert
            type="warning"
            showIcon
            message={t(
              "修訂期間暫停簽回；重新送簽後，選定石料的所有必要石房均須重新確認。其他石料已確認結果保留。",
            )}
          />
          {editing || !validDraft ? (
            <Form
              key={String(order.version)}
              layout="vertical"
              initialValues={{ items: draft?.items }}
              disabled={busy}
              onFinish={(v) =>
                void send("external-revision-save", v).then((error) => {
                  if (!error) setEditing(false);
                })
              }
            >
              <Form.List name="items">
                {(fields) =>
                  fields.map((field) => {
                    const item = items.find((i) => i.id === draft?.items[field.name].line_id);
                    return (
                      <Card
                        className="section-card"
                        key={field.key}
                        size="small"
                        title={stoneSummary({ ...item, quantity: item?.gap })}
                      >
                        <p>{String(item?.description || "")}</p>
                        <Form.Item name={[field.name, "line_id"]} hidden>
                          <Input />
                        </Form.Item>
                        <Form.Item
                          name={[field.name, "note"]}
                          label={t("申購補充說明")}
                          rules={[{ required: true, whitespace: true }]}
                        >
                          <Input.TextArea maxLength={4000} rows={3} />
                        </Form.Item>
                        <Form.Item name={[field.name, "reference"]} label={t("核對參考")}>
                          <Input maxLength={200} />
                        </Form.Item>
                      </Card>
                    );
                  })
                }
              </Form.List>
              <Button type="primary" htmlType="submit" loading={busy}>
                {t("儲存並預覽修訂")}
              </Button>
            </Form>
          ) : (
            <>
              {draft?.items.map((value) => {
                const item = items.find((i) => i.id === value.line_id)!;
                return (
                  <Card
                    key={value.line_id}
                    className="section-card"
                    size="small"
                    title={stoneSummary({ ...item, quantity: item.gap })}
                  >
                    <Descriptions
                      column={1}
                      items={[
                        {
                          key: "old",
                          label: t("修改前"),
                          children: `${item.amendment_note || "—"} / ${item.amendment_reference || "—"}`,
                        },
                        {
                          key: "new",
                          label: t("修改後"),
                          children: (
                            <div style={{ whiteSpace: "pre-wrap" }}>
                              {value.note}
                              <br />
                              {value.reference || "—"}
                            </div>
                          ),
                        },
                      ]}
                    />
                  </Card>
                );
              })}
              <Space wrap>
                <Button onClick={() => setEditing(true)} disabled={busy}>
                  {t("繼續修改")}
                </Button>
                <Button
                  type="primary"
                  loading={busy}
                  onClick={() =>
                    void send("external-revision-resubmit", {}).then((error) => {
                      if (!error) setEditing(false);
                    })
                  }
                >
                  {t("確認修訂並重新送簽")}
                </Button>
              </Space>
            </>
          )}
          <p>
            <Button
              disabled={busy}
              onClick={() =>
                void send("external-revision-cancel", {}).then((error) => {
                  if (!error) setEditing(false);
                })
              }
            >
              {t("取消本次修訂，恢復原狀")}
            </Button>
          </p>
        </>
      )}
      <DetailsCollapse
        ghost
        items={[
          {
            key: "boundary",
            label: t("哪些修改不能在此處處理？"),
            children: (
              <p>
                {t(
                  "石種、規格、品質、單位、原需求數量，或庫存採用量、內調結果有誤，會影響上游確認。這些欄位不開放局部覆寫，請先核對受影響項目及來源節點。",
                )}
              </p>
            ),
          },
        ]}
      />
    </Card>
  );
}
