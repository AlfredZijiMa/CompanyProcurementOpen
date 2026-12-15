import { useState } from "react";
import { App, Card, Select, Space } from "antd";
import { Button } from "../../components/ActionButton";
import { useTranslation } from "../../i18n/LocalizedText";
import type { DiamondState } from "./DiamondCase";

export default function ReceiverAssignment({
  state,
  busy,
  save,
}: {
  state: DiamondState;
  busy: boolean;
  save: (id: number, room: string) => Promise<boolean>;
}) {
  const t = useTranslation();
  const { message } = App.useApp();
  const current = `${state.receipt_handler_id}:${state.receipt_room}`;
  const [editing, setEditing] = useState(false),
    [selected, setSelected] = useState(current);
  const receiver = state.receivers?.find((r) => `${r.id}:${r.room}` === current);
  const changed =
    selected !== current && !!state.receivers?.some((r) => `${r.id}:${r.room}` === selected);
  async function submit() {
    if (busy || !changed) return;
    const [id, room] = selected.split(":");
    if (await save(Number(id), room)) {
      setEditing(false);
      void message.success(t("收货人已更新，已保存的收退货资料保留。"));
    }
  }
  return (
    <Card title={t("实际收货人指派")}>
      <p>
        {t("发起人或当前收货人可在收退货完成前重新指派。修改只交接后续处理，历史签名及已保存资料保留。")}
      </p>
      {editing ? (
        <Space direction="vertical" style={{ width: "100%" }}>
          <label htmlFor="receipt-assignee">{t("由实际收货人登记并验收")}</label>
          <Select
            id="receipt-assignee"
            style={{ width: "100%" }}
            disabled={busy}
            value={selected}
            onChange={setSelected}
            options={state.receivers?.map((r) => ({
              value: `${r.id}:${r.room}`,
              label: `${r.name} · ${r.room}`,
            }))}
          />
          <Space>
            <Button
              htmlType="button"
              disabled={!changed || busy}
              loading={busy}
              onClick={() => void submit()}
            >
              {t("保存收货人指派")}
            </Button>
            <Button
              htmlType="button"
              disabled={busy}
              onClick={() => {
                setSelected(current);
                setEditing(false);
              }}
            >
              {t("取消")}
            </Button>
          </Space>
        </Space>
      ) : (
        <Space wrap>
          <span>{receiver ? `${receiver.name} · ${receiver.room}` : state.receipt_room}</span>
          <Button
            htmlType="button"
            disabled={busy}
            onClick={() => {
              setSelected(current);
              setEditing(true);
            }}
          >
            {t("修改")}
          </Button>
        </Space>
      )}
    </Card>
  );
}
