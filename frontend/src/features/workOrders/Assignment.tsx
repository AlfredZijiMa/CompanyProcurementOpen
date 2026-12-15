import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button } from "../../components/ActionButton";
import { useEffect, useState } from "react";
import { Alert, Card, Form, Input, Select } from "antd";
import { api, errorMessage } from "../../api/client";
import { get, label, newKey } from "./domain";
import type { Binding, Dict, Order } from "./domain";
export default function Assignment({ order, reload }: { order: Order; reload: () => Promise<void> }) {
  const translateUi = useTranslation();

  const [config, setConfig] = useState<{
    bindings: Binding[];
    users: {
      id: number;
      display_name: string;
      username: string;
    }[];
  }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void get<{
      bindings: Binding[];
      users: {
        id: number;
        display_name: string;
        username: string;
      }[];
    }>("/work-configuration")
      .then(setConfig)
      .catch((e) => setError(errorMessage(e)));
  }, []);
  const assign = async (data: Dict) => {
    setBusy(true);
    try {
      await api.post(
        `/work-orders/${order.id}/assign`,
        { ...data, expected_version: order.version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setError("");
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const users =
    config?.users.map((u) => ({ value: u.id, label: `${u.display_name}（${u.username}）` })) || [];
  return (
    <Card title={translateUi("管理员：案件指派／未完成任务重派")} className="section-card v1-no-print">
      <p>
        <LocalizedText
          text={"只会指派后续责任，不会代按批准，也不会覆写已批准的历史。人员须先有有效个人角色绑定。"}
        />
      </p>
      {error && <Alert type="error" message={translateValue(error, translateUi)} />}
      <Form layout="vertical" name="v1-assign-buyer" onFinish={(v) => void assign(v as Dict)}>
        <Form.Item name="line_id" label={translateUi("待指派需求明细")} rules={[{ required: true }]}>
          <Select options={order.lines.map((l) => ({ value: l.id, label: l.description }))} />
        </Form.Item>
        <Form.Item name="buyer_id" label={translateUi("买手本人")} rules={[{ required: true }]}>
          <Select
            options={users.filter((u) =>
              config?.bindings.some(
                (b) => b.active && b.user_id === u.value && b.role.startsWith("BUYER_"),
              ),
            )}
          />
        </Form.Item>
        <Form.Item name="remarks" label={translateUi("指派原因")} rules={[{ required: true }]}>
          <Input.TextArea />
        </Form.Item>
        <Button htmlType="submit" loading={busy}>
          <LocalizedText text={"记录买手指派"} />
        </Button>
      </Form>
      <Form
        layout="vertical"
        name="v1-assign-role"
        onFinish={(v) => void assign(v as Dict)}
        className="section-card"
      >
        <Form.Item name="role" label={translateUi("未完成任务角色")} rules={[{ required: true }]}>
          <Select
            options={[
              ...new Set(
                config?.bindings
                  .filter((b) => b.active && !b.role.startsWith("BUYER_"))
                  .map((b) => b.role),
              ),
            ].map((v) => ({ value: v, label: label(v) }))}
          />
        </Form.Item>
        <Form.Item name="user_id" label={translateUi("新的本人帐号")} rules={[{ required: true }]}>
          <Select options={users} />
        </Form.Item>
        <Form.Item name="room" label={translateUi("石房角色的对应石房")}>
          <Select
            allowClear
            options={["LF", "GEM_FACTORY", "PY", "HK"].map((v) => ({ value: v, label: label(v) }))}
          />
        </Form.Item>
        <Form.Item name="remarks" label={translateUi("重派原因")} rules={[{ required: true }]}>
          <Input.TextArea />
        </Form.Item>
        <Button htmlType="submit" loading={busy}>
          <LocalizedText text={"记录后续任务重派"} />
        </Button>
      </Form>
    </Card>
  );
}
