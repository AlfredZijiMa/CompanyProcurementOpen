import { DetailsCollapse } from "../../components/DetailsDisclosure";
import { useEffect, useState } from "react";
import { Alert, App, Card, Empty, Input, Space, Table, Tag } from "antd";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../../api/client";
import { Button } from "../../components/ActionButton";
import { useTranslation } from "../../i18n/LocalizedText";
import { newKey } from "./domain";
import Status from "./Status";
import StoneSummaryText from "./StoneSummaryText";

type Order = {
  id: string;
  number: string;
  po: string;
  title: string;
  status: string;
  version: number;
  categories: string[];
  lines: Record<string, unknown>[];
};
type Association = {
  id: string;
  status: string;
  action_order_id: string;
  action_version: number;
  can_accept: boolean;
  can_cancel: boolean;
  members: Order[];
  quantities?: Record<string, string>;
  data: { revision: number; history: { action: string; name: string; at: string }[] };
};
export default function PoAssociations() {
  const t = useTranslation(),
    { modal, message } = App.useApp();
  const [items, setItems] = useState<Order[]>([]),
    [records, setRecords] = useState<Association[]>([]),
    [legacy, setLegacy] = useState<{ id: string; order_id: string; number: string; status: string }[]>(
      [],
    ),
    [selected, setSelected] = useState<string[]>([]),
    [search, setSearch] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function load() {
    setBusy(true);
    setError("");
    try {
      const r = await api.get("/po-associations");
      setItems(r.data.data.items);
      setRecords(r.data.data.records);
      setLegacy(r.data.data.legacy || []);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function send(
    orderId: string,
    version: number,
    action: string,
    values: Record<string, unknown>,
  ) {
    setBusy(true);
    setError("");
    try {
      await api.post(
        `/work-inquiries/${orderId}/association-${action}`,
        { ...values, expected_version: version },
        { headers: { "Idempotency-Key": newKey() } },
      );
      setSelected([]);
      await load();
      void message.success(t("操作已保存"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const chosen = items.filter((o) => selected.includes(o.id));
  const sameCategory = chosen.every(
    (o) => JSON.stringify(o.categories) === JSON.stringify(chosen[0]?.categories),
  );
  const labels: Record<string, string> = {
    CONSENT: t("等待负责人确认"),
    LINKED: t("已关联"),
    REJECTED: t("已拒绝"),
    CANCELLED: t("已取消"),
  };
  const columns = [
    { title: "PO", dataIndex: "po" },
    {
      title: t("工单编号"),
      render: (_: unknown, o: Order) => (
        <Link state={{ workOrderFrom: "/po-associations" }} to={`/work-orders/${o.id}`}>
          {o.number}
        </Link>
      ),
    },
    { title: t("工单标题"), dataIndex: "title" },
    { title: t("工单状态"), render: (_: unknown, o: Order) => <Status value={o.status} /> },
  ];
  return (
    <>
      <Space style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
        <h1>{t("多PO关联")}</h1>
        <Button onClick={() => void load()} loading={busy}>
          {t("刷新")}
        </Button>
      </Space>
      <Alert
        showIcon
        type="info"
        style={{ marginBottom: 24 }}
        message={t(
          "仅关联已办结工单，用于汇总和统一查阅。不会生成发票或结算，不改变原工单金额、办结状态及正常流程。",
        )}
        description={t("选择二至十张相同石料大类的工单；其他发起人需在本页确认关联。")}
      />
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
      <Card title={t("选择关联工单")} style={{ marginBottom: 24 }}>
        <Input.Search
          allowClear
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("搜索工单或PO")}
          style={{ maxWidth: 360, marginBottom: 16 }}
        />
        <Table
          rowKey="id"
          loading={busy}
          dataSource={items.filter((o) =>
            `${o.number} ${o.po} ${o.title}`.toLowerCase().includes(search.toLowerCase()),
          )}
          columns={columns}
          scroll={{ x: 700 }}
          pagination={{ pageSize: 10 }}
          rowSelection={{
            selectedRowKeys: selected,
            onChange: (keys) => setSelected(keys.map(String)),
            getCheckboxProps: () => ({ disabled: busy }),
          }}
        />
        <Space wrap>
          <span>
            {t("已选")} {selected.length}
          </span>
          <Button
            type="primary"
            disabled={busy || chosen.length < 2 || chosen.length > 10 || !sameCategory}
            onClick={() =>
              modal.confirm({
                title: t("确认建立PO关联？"),
                content: t("只建立查阅关联，原工单资料保持不变。"),
                okText: t("确认"),
                cancelText: t("取消"),
                onOk: () =>
                  send(chosen[0].id, chosen[0].version, "create", {
                    order_ids: chosen.map((o) => o.id),
                  }),
              })
            }
          >
            {t("建立关联")}
          </Button>
          {!sameCategory && <span className="pool-archive-reason">{t("请选择相同石料大类的工单")}</span>}
        </Space>
      </Card>
      <Card title={t("关联记录")}>
        {!records.length ? (
          <Empty />
        ) : (
          <DetailsCollapse
            items={records.map((r) => ({
              key: r.id,
              label: (
                <Space wrap>
                  <Tag
                    color={
                      r.status === "LINKED" ? "green" : r.status === "CONSENT" ? "orange" : "default"
                    }
                  >
                    {labels[r.status]}
                  </Tag>
                  <span>{r.members.map((o) => o.po || o.number).join(" · ")}</span>
                </Space>
              ),
              children: (
                <>
                  <Table
                    rowKey="id"
                    pagination={false}
                    dataSource={r.members}
                    columns={columns}
                    scroll={{ x: 700 }}
                  />
                  <Space wrap style={{ marginTop: 16 }}>
                    <strong>{t("数量汇总（按单位）")}</strong>
                    {Object.entries(r.quantities || {}).map(([unit, value]) => (
                      <Tag key={unit}>
                        {value} {unit}
                      </Tag>
                    ))}
                  </Space>
                  {r.members.map((o) => (
                    <div key={o.id} style={{ marginTop: 16 }}>
                      <strong>
                        {o.po} · {o.title}
                      </strong>
                      {o.lines.map((line, index) => (
                        <div key={index} style={{ marginTop: 6 }}>
                          <StoneSummaryText stone={line} />
                        </div>
                      ))}
                    </div>
                  ))}
                  <Space wrap style={{ marginTop: 16 }}>
                    {(["accept", "reject", "cancel"] as const)
                      .filter((a) => (a === "cancel" ? r.can_cancel : r.can_accept))
                      .map((a) => (
                        <Button
                          key={a}
                          disabled={busy}
                          onClick={() =>
                            modal.confirm({
                              title: t(
                                a === "accept" ? "确认关联" : a === "reject" ? "拒绝关联" : "取消关联",
                              ),
                              content: t("只改变关联记录，不改变原工单。"),
                              okText: t("确认"),
                              cancelText: t("取消"),
                              onOk: () =>
                                send(r.action_order_id, r.action_version, a, {
                                  record_id: r.id,
                                  revision: r.data.revision,
                                }),
                            })
                          }
                        >
                          {t(a === "accept" ? "确认关联" : a === "reject" ? "拒绝关联" : "取消关联")}
                        </Button>
                      ))}
                  </Space>
                  {r.data.history.map((h, i) => (
                    <p key={i} className="muted">
                      {h.name} ·{" "}
                      {t(
                        (
                          {
                            create: "建立关联",
                            accept: "确认关联",
                            reject: "拒绝关联",
                            cancel: "取消关联",
                          } as Record<string, string>
                        )[h.action] || h.action,
                      )}{" "}
                      · {new Date(h.at).toLocaleString()}
                    </p>
                  ))}
                </>
              ),
            }))}
          />
        )}
      </Card>
      {!!legacy.length && (
        <Card title={t("历史合并记录（只读）")} style={{ marginTop: 24 }}>
          {legacy.map((r) => (
            <p key={r.id}>
              <a
                href={`/api/v1/work-inquiries/${r.order_id}/combined-summary.html?record_id=${r.id}`}
                target="_blank"
                rel="noreferrer"
              >
                {r.number}
              </a>{" "}
              · {r.status}
            </p>
          ))}
        </Card>
      )}
    </>
  );
}
