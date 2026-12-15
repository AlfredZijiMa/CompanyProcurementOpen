import { DetailsCollapse } from "../../components/DetailsDisclosure";
import { translateUiText } from "../../i18n/LocalizedText";
import Input from "../../components/DateInput";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button, actionConfirmation } from "../../components/ActionButton";
import { useCallback, useEffect, useState } from "react";
import { Alert, App, Card, Form, InputNumber, Select, Space, Spin, Table } from "antd";
import { PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../../api/client";
import { PageHeader } from "../../components/PageHeader";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { useMetadata } from "./WorkMetadata";
import { get, label, localDateTime } from "./domain";
import type { Dict, Binding, WorkFile } from "./domain";
interface Configuration {
  policy: Dict;
  versions: Dict[];
  bindings: Binding[];
  users: {
    id: number;
    username: string;
    display_name: string;
    is_active: boolean;
  }[];
}
export default function WorkConfiguration() {
  const translateUi = useTranslation();

  const { meta } = useMetadata();
  const [config, setConfig] = useState<Configuration>();
  const [form] = Form.useForm();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty);
  const { message } = App.useApp();
  const load = useCallback(async () => {
    try {
      const d = await get<Configuration>("/work-configuration");
      setConfig(d);
      form.setFieldsValue({
        policy: d.policy,
        bindings: d.bindings
          .filter((b) => b.active)
          .map((b) => ({ ...b, expires_at: b.expires_at ? localDateTime(b.expires_at) : "" })),
        effective_from: new Date().toLocaleDateString("sv-SE"),
      });
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [form]);
  useEffect(() => {
    void load();
  }, [load]);
  const save = async (v: Dict) => {
    setBusy(true);
    setError("");
    try {
      const bindings = ((v.bindings || []) as Binding[]).map((b) => ({
        ...b,
        room: b.room || "",
        expires_at: b.expires_at ? new Date(b.expires_at).toISOString() : null,
      }));
      await api.post("/work-configuration", {
        ...v,
        policy: { ...(v.policy as Dict), max_file_mb: config?.policy.max_file_mb },
        bindings,
        expected_version: Math.max(0, ...(config?.versions || []).map((p) => Number(p.version))),
      });
      setDirty(false);
      await load();
      void message.success(translateUi("配置版本已保存；既有工單不會追溯改價或換批准人。"));
    } catch (e) {
      setError(errorMessage(e));
      document.getElementById("v1-config-error")?.focus();
    } finally {
      setBusy(false);
    }
  };
  if (!config || !meta)
    return error ? <Alert type="error" message={translateValue(error, translateUi)} /> : <Spin />;
  const people = config.users
    .filter((u) => u.is_active)
    .map((u) => ({ value: u.id, label: `${u.display_name}（${u.username}）` }));
  return (
    <>
      <PageHeader
        title={translateUi("流程责任与派单")}
        subtitle={translateUiText(
          "依最新流程圖綁定具名責任、石房及新工單規則；ADMIN只配置與重派，不取得業務代簽權。",
        )}
      />
      <Alert
        className="section-card"
        type="info"
        showIcon
        message={translateUi("权限分为四层")}
        description={translateUi(
          "平台身份决定能否管理系统；个人流程责任决定可承担哪类工作；新工单按派单规则建立案件授权快照；实际按钮仍由工单目前节点及资料完整性限制。变更本页只影响新工单，既有工单须在案件内受控重派。",
        )}
      />
      <div id="v1-config-error" tabIndex={-1} role={error ? "alert" : undefined}>
        {error && <Alert type="error" message={translateValue(error, translateUi)} />}
      </div>
      <Card>
        <Form
          form={form}
          name="v1-config"
          layout="vertical"
          onValuesChange={() => setDirty(true)}
          onFinish={(v) => void save(v as Dict)}
        >
          <div className="v1-form-grid">
            <Form.Item
              name="effective_from"
              label={translateUi("新规则生效日")}
              rules={[{ required: true }]}
            >
              <Input type="date" />
            </Form.Item>
            <Form.Item
              name={["policy", "coefficient"]}
              label={translateUi("厂价除数（初始0.85）")}
              rules={[{ required: true }]}
            >
              <InputNumber stringMode min="0.0001" max="1" precision={4} />
            </Form.Item>
            <Form.Item name={["policy", "currency_precision"]} label={translateUi("厂价小数位数")}>
              <InputNumber min={0} max={4} precision={0} />
            </Form.Item>
            <Form.Item name={["policy", "reminder_days"]} label={translateUi("待办提醒门槛（天）")}>
              <InputNumber min={1} max={365} precision={0} />
            </Form.Item>
          </div>
          <h2>
            <LocalizedText text={"各币种价格小数位"} />
          </h2>
          <div className="v1-form-grid">
            {["HKD", "CNY", "USD", "EUR", "GBP", "JPY"].map((c) => (
              <Form.Item
                key={c}
                name={["policy", "currency_precisions", c]}
                label={translateValue(translateUiText("{value0} 小數位", { value0: c }), translateUi)}
              >
                <InputNumber min={0} max={4} precision={0} />
              </Form.Item>
            ))}
          </div>
          <h2>
            <LocalizedText text={"新工单帐期范围"} />
          </h2>
          <p>
            <LocalizedText
              text={"只能在正式v1.0范围内收窄；既有工单保留原版次。每张发票仍需选择实际天数。"}
            />
          </p>
          <div className="v1-form-grid">
            {[
              ["DIAMOND", "鑽石（180）"],
              ["GEMSTONE", "寶石／半寶石（90～120）"],
              ["CRYSTAL_MAINLAND", "大陸晶石（30～60）"],
            ].map(([key, title]) => (
              <div key={key}>
                <Form.Item
                  name={["policy", "term_ranges", key, 0]}
                  label={translateValue(
                    translateUiText("{value0} 最少天數", { value0: title }),
                    translateUi,
                  )}
                  rules={[{ required: true }]}
                >
                  <InputNumber min={1} max={3660} precision={0} />
                </Form.Item>
                <Form.Item
                  name={["policy", "term_ranges", key, 1]}
                  label={translateValue(
                    translateUiText("{value0} 最多天數", { value0: title }),
                    translateUi,
                  )}
                  rules={[{ required: true }]}
                >
                  <InputNumber min={1} max={3660} precision={0} />
                </Form.Item>
              </div>
            ))}
          </div>
          <h2>
            <LocalizedText text={"具名派单及批准人"} />
          </h2>
          <div className="v1-form-grid">
            {[
              ["BUYER_CRYSTAL", "晶石／橄欖石／海藍寶：采购乙"],
              ["BUYER_DIAMOND", "鑽石：采购丙"],
              ["BUYER_GEMS", "寶石／半寶石／珍珠：采购甲"],
            ].map(([key, title]) => (
              <Form.Item
                key={key}
                name={["policy", "buyer_routes", key]}
                label={translateValue(title, translateUi)}
              >
                <Select allowClear showSearch optionFilterProp="label" options={people} />
              </Form.Item>
            ))}
            {[
              ["boss_id", "老闆預審本人"],
              ["final_id", "審批主管審批本人"],
              ["hk_closer_id", "香港最終確認本人"],
            ].map(([key, title]) => (
              <Form.Item key={key} name={["policy", key]} label={translateValue(title, translateUi)}>
                <Select allowClear showSearch optionFilterProp="label" options={people} />
              </Form.Item>
            ))}
          </div>
          <h2>
            <LocalizedText text={"个人角色、石房与代理期限"} />
          </h2>
          <p>
            <LocalizedText
              text={"人员兼任请分别绑定；买手不能借此代其他石房签回。未指定本人时保持待审。"}
            />
          </p>
          <Form.List name="bindings">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f) => (
                  <Card
                    key={f.key}
                    size="small"
                    className="section-card"
                    extra={
                      <Button intent="delete" onClick={() => remove(f.name)}>
                        <LocalizedText text={"撤销此绑定（保存后生效）"} />
                      </Button>
                    }
                  >
                    <div className="v1-form-grid">
                      <Form.Item
                        name={[f.name, "user_id"]}
                        label={translateUi("个人帐号")}
                        rules={[{ required: true }]}
                      >
                        <Select showSearch optionFilterProp="label" options={people} />
                      </Form.Item>
                      <Form.Item
                        name={[f.name, "role"]}
                        label={translateUi("正式业务角色")}
                        rules={[{ required: true }]}
                      >
                        <Select options={meta.roles.map((v) => ({ value: v, label: label(v) }))} />
                      </Form.Item>
                      <Form.Item name={[f.name, "room"]} label={translateUi("石房（非石房角色留空）")}>
                        <Select
                          allowClear
                          options={meta.rooms.map((v) => ({ value: v, label: label(v) }))}
                        />
                      </Form.Item>
                      <Form.Item
                        name={[f.name, "expires_at"]}
                        label={translateUi("代理期限（长期职责留空）")}
                      >
                        <Input type="datetime-local" />
                      </Form.Item>
                    </div>
                  </Card>
                ))}
                <Button onClick={() => add({ room: "" })} icon={<PlusOutlined />}>
                  <LocalizedText text={"新增个人绑定"} />
                </Button>
              </>
            )}
          </Form.List>
          <DetailsCollapse
            className="section-card"
            items={[
              {
                key: "matrix",
                label: translateUi("各石种的必要签回矩阵"),
                children: (
                  <div className="v1-form-grid">
                    {meta.categories.map((c) => (
                      <Form.Item
                        key={c}
                        name={["policy", "signature_sites", c]}
                        label={label(c)}
                        rules={[{ required: true }]}
                      >
                        <Select
                          mode="multiple"
                          options={meta.rooms.map((v) => ({ value: v, label: label(v) }))}
                        />
                      </Form.Item>
                    ))}
                  </div>
                ),
              },
            ]}
          />
          <Button type="primary" htmlType="submit" loading={busy}>
            <LocalizedText text={"保存新配置版本及个人授权"} />
          </Button>
        </Form>
      </Card>
    </>
  );
}
export function WorkFileReview() {
  const translateUi = useTranslation();

  const [items, setItems] = useState<WorkFile[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string>();
  const { modal } = App.useApp();
  const load = useCallback(async () => {
    try {
      setItems(
        (
          await get<{
            items: WorkFile[];
          }>("/work-file-review")
        ).items,
      );
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const review = (file: WorkFile, status: string) => {
    let note = "";
    modal.confirm(
      actionConfirmation({
        title:
          status === "READY"
            ? translateUiText("確認已完成受控文件檢查？")
            : translateUiText("拒絕此文件？"),
        content: (
          <>
            <p>
              <LocalizedText
                text={"请在受控检查环境确认文件；系统没有假称已执行防毒扫描。放行后才能用于确认。"}
              />
            </p>
            <Input.TextArea
              aria-label={translateUi("检查依据")}
              placeholder={translateUi("检查方式、结果及原因（必填）")}
              onChange={(e) => {
                note = e.target.value;
              }}
            />
          </>
        ),
        okText: translateUi("记录本人检查结果"),
        cancelText: translateUi("返回"),
        onOk: async () => {
          if (!note.trim()) throw Error("請填寫檢查依據");
          setBusy(file.id);
          try {
            await api.post(`/work-files/${file.id}/review`, { status, remarks: note });
            await load();
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(undefined);
          }
        },
      }),
    );
  };
  return (
    <>
      <PageHeader
        title={translateUi("受控附件隔离检查")}
        subtitle={translateUiText("原件不可覆寫；放行／拒絕均記錄本人及理由。")}
        actions={
          <Button onClick={() => void load()} icon={<ReloadOutlined />}>
            <LocalizedText text={"刷新"} />
          </Button>
        }
      />
      {error && <Alert type="error" message={translateValue(error, translateUi)} />}
      <Card>
        <Table
          rowKey="id"
          dataSource={items}
          scroll={{ x: 650 }}
          columns={[
            { title: translateUi("文件"), dataIndex: "original_name" },
            { title: translateUi("用途"), dataIndex: "purpose", render: label },
            {
              title: translateUi("所属工单"),
              render: (_, r) => (
                <Link to={`/work-orders/${r.order_id}`}>
                  <LocalizedText text={"查看工单"} />
                </Link>
              ),
            },
            {
              title: translateUi("检查"),
              render: (_, r) => (
                <Space wrap>
                  <a href={`/api/v1/work-files/${r.id}/download`}>
                    <LocalizedText text={"下载检查"} />
                  </a>
                  <Button loading={busy === r.id} onClick={() => review(r, "READY")}>
                    <LocalizedText text={"受控检查后放行"} />
                  </Button>
                  <Button danger onClick={() => review(r, "REJECTED")}>
                    <LocalizedText text={"拒绝"} />
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>
    </>
  );
}
