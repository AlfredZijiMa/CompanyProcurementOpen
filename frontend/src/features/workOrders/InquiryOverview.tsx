import { translateUiText } from "../../i18n/LocalizedText";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button } from "../../components/ActionButton";
import { Alert, Card, Descriptions, Progress, Space, Steps, Table } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { FileTextOutlined, ReloadOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../../api/client";
import { useState } from "react";
import { PageHeader } from "../../components/PageHeader";
import type { InquiryOrder } from "./Inquiry";
import type { Metadata } from "./domain";
import { label } from "./domain";
import { canProcessInquiry, documentUrl, taskDocumentUrl } from "./documentNavigation";
import PurchasePaper from "./PurchasePaper";
import WorkPoolLink from "./WorkPoolLink";
import Status from "./Status";
import { internalStatusLabel } from "./InternalSourcing";
import { inquiryActive } from "./InquirySupply";

export default function InquiryOverview({
  order,
  meta,
  reload,
}: {
  order: InquiryOrder;
  meta: Metadata;
  reload: () => Promise<void>;
}) {
  const translateUi = useTranslation();

  const progress = order.inquiry.workflow_progress;
  const tasks = order.tasks.filter((t) => t.status === "OPEN");
  const editable =
    order.inquiry.is_owner && ["DRAFT", "WITHDRAWN", "REVISION_DRAFT"].includes(order.status);
  const cases = order.inquiry.internal?.cases || [];
  return (
    <div className="work-status-page">
      <PageHeader
        title={translateValue(order.title, translateUi)}
        subtitle={translateUiText("{value0} · 工單查閱 · 第 {value1} 版", {
          value0: order.number,
          value1: order.version,
        })}
        actions={
          <Space wrap>
            <WorkPoolLink back />
            <Button icon={<ReloadOutlined />} onClick={() => void reload()}>
              <LocalizedText text={"刷新"} />
            </Button>
            {(canProcessInquiry(order) || meta.is_admin) && (
              <Link className="ant-btn ant-btn-primary work-action-link" to={documentUrl(order.id)}>
                <FileTextOutlined />{" "}
                {meta.is_admin ? translateUiText("管理工單") : translateUiText("處理工單")}
              </Link>
            )}
          </Space>
        }
      />
      <Alert
        className="section-card"
        showIcon
        type="info"
        message={translateUi("查阅模式：以下为已保存的工单现状，不会开始处理或锁定工单。")}
        description={translateValue(
          canProcessInquiry(order)
            ? "需要填寫或提交時，請按「處理工單」，再確認開始本人作業。"
            : "目前不是你的處理節點，可查閱工單及已提交結果，不可修改。",
          translateUi,
        )}
      />
      <Card className="section-card" title={translateUi("工单流转状态")}>
        <Space wrap>
          <Status value={order.status} />
          <Tag>
            <LocalizedText text={"版次 "} />
            {order.version}
          </Tag>
          <span>{progress?.detail}</span>
        </Space>
        <Progress percent={progress?.percent || 0} />
        <Steps
          className="status-flow-steps"
          size="small"
          current={progress?.current || 0}
          items={(progress?.nodes || ["儲存工單", "正式提交", "石房查詢"]).map((title) => ({
            title: <LocalizedText text={title} />,
          }))}
        />
        <Descriptions
          className="section-card"
          size="small"
          column={{ xs: 1, sm: 2, lg: 4 }}
          items={[
            { key: "owner", label: translateUi("申请人"), children: order.inquiry.creator },
            { key: "room", label: translateUi("需求石房"), children: label(order.data.demand_room) },
            { key: "source", label: translateUi("柯打／生产单"), children: order.source_reference },
            {
              key: "count",
              label: translateUi("石料明细"),
              children: translateUiText("{value0} 項", { value0: order.lines.length }),
            },
          ]}
        />
        {editable && (
          <Space wrap>
            <Link className="work-action-link" to={documentUrl(order.id, { edit: "1" })}>
              <LocalizedText text={"编辑工单"} />
            </Link>
            <span className="muted">
              <LocalizedText text={"填写、保存及正式提交均在申请表内完成。"} />
            </span>
          </Space>
        )}
      </Card>
      {tasks.length ? (
        <Card className="section-card" title={translateUi("我的待办")}>
          <Table
            rowKey="id"
            dataSource={tasks}
            pagination={false}
            scroll={{ x: 600 }}
            columns={[
              { title: translateUi("本次作业"), dataIndex: "label" },
              { title: translateUi("石房"), dataIndex: "room", render: (r) => (r ? label(r) : "—") },
              {
                title: translateUi("处理"),
                render: (_, t) => (
                  <Link className="work-action-link" to={taskDocumentUrl(t)}>
                    <LocalizedText text={"处理工单 · "} />
                    {t.label}
                  </Link>
                ),
              },
            ]}
          />
        </Card>
      ) : (
        <p className="muted">
          {editable
            ? translateUiText("草稿尚未派發，請處理工單確認並提交。")
            : translateUiText("目前沒有指派給你的待辦；下方可查閱完整工單現狀。")}
        </p>
      )}
      <Card size="small" className="section-card" title={translateUi("处理进度")}>
        <div className="status-responsibility-list">
          {order.inquiry.progress.map((p) => (
            <div key={p.room}>
              <strong>{label(p.room)}</strong>
              <Tag color={p.status === "已回覆" ? "green" : "default"}>{p.status}</Tag>
              <span>
                {order.inquiry.claims?.[p.room]?.locked
                  ? translateUiText("處理人：{value0}", { value0: order.inquiry.claims[p.room].handler })
                  : p.status === translateUiText("已回覆")
                    ? translateUiText("已返回本輪結果")
                    : translateUiText("等待處理")}
              </span>
            </div>
          ))}
        </div>
        {!!cases.length && (
          <p className="muted">
            <LocalizedText text={"具名内调："} />
            {cases.map((c) => `${c.assignee} · ${internalStatusLabel(c)}`).join("；")}
          </p>
        )}
        {!!order.inquiry.external?.application && (
          <p>
            <LocalizedText text={"外购申请："} />
            <Tag>
              {(
                {
                  SIGNING: "等待石房簽回",
                  RETURNED: "已退回，請核對原因",
                  READY: "簽回齊備，待發起人提交",
                  SUBMITTED: "已提交，必要簽回已完成",
                } as Record<string, string>
              )[order.inquiry.external.application.status] || translateUiText("查看申請表")}
            </Tag>
          </p>
        )}
        {!!order.inquiry.quotation?.packets.length && (
          <p>
            <LocalizedText text={"询价回交："} />
            {order.inquiry.quotation.packets.filter((p) => p.status === "PRICED").length}／
            {order.inquiry.quotation.packets.length}
            <LocalizedText text={" 份已完成；详见下方申请表。"} />
          </p>
        )}
      </Card>
      <PurchasePaper order={order} />
      {meta.is_admin && (
        <Alert
          showIcon
          type="info"
          message={translateUi("管理员依原权限查阅及管理工单，不代行业务签认；管理操作请开启申请表。")}
        />
      )}
    </div>
  );
}
