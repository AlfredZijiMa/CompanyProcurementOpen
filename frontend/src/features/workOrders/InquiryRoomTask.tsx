import { DetailsSummary } from "../../components/DetailsDisclosure";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatDateTime } from "../../utils/dateFormat";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { useRef as useSubmissionRef } from "react";
import { Button, actionConfirmation } from "../../components/ActionButton";
import { useEffect, useState } from "react";
import { Alert, App, Card, Space } from "antd";
import { LockOutlined, PlayCircleOutlined, ReloadOutlined } from "@ant-design/icons";
import { api, errorMessage } from "../../api/client";
import { label, newKey } from "./domain";
import type { InquiryOrder } from "./Inquiry";
import { InquiryRoomReply } from "./InquirySupply";
import { Link } from "react-router-dom";
import { processingUrl } from "./documentNavigation";

export interface RoomClaim {
  room: string;
  locked: boolean;
  is_mine: boolean;
  handler: string | null;
  expires_at: string | null;
  token: string | null;
  draft: Record<string, unknown>;
  draft_saved_at: string | null;
  can_admin_release: boolean;
  review_pending?: boolean;
  members: { id: number; name: string }[];
}
export const claimTime = (value: string | null) =>
  value
    ? formatDateTime(value.endsWith("Z") || /[+-]\d\d:\d\d$/.test(value) ? value : value + "Z") + " HKT"
    : "—";

export default function InquiryRoomTask({
  order,
  room,
  reload,
  supplement = false,
  onReplied,
  entryOnly = false,
  onReviewChange,
}: {
  order: InquiryOrder;
  room: string;
  reload: () => Promise<void>;
  supplement?: boolean;
  onReplied?: (room: string) => void;
  entryOnly?: boolean;
  onReviewChange?: (room: string, reviewing: boolean) => void;
}) {
  const translateUi = useTranslation();

  const claim = order.inquiry.claims?.[room];
  // Never silently replace an editing page's lease after transfer/reclaim.
  const [token, setToken] = useState<string | null>(claim?.is_mine ? claim.token : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [, tick] = useState(0);
  const { modal, message } = App.useApp();
  useEffect(() => {
    if (token === null && claim?.is_mine) setToken(claim.token);
  }, [claim?.is_mine, claim?.token, token]);
  useEffect(() => {
    const timer = setInterval(() => tick((v) => v + 1), 15000);
    return () => clearInterval(timer);
  }, []);
  const valid = !!(
    claim?.is_mine &&
    token &&
    token === claim.token &&
    claim.expires_at &&
    new Date(claim.expires_at).getTime() > Date.now()
  );
  const submitting = useSubmissionRef(false);
  async function start() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await api.post<{ data: InquiryOrder }>(
        `/work-inquiries/${order.id}/claim-start`,
        { expected_version: order.version, room },
        { headers: { "Idempotency-Key": newKey() } },
      );
      await reload();
      setToken(response.data.data.inquiry.claims?.[room]?.token || null);
      void message.success(translateUi("已開始處理，本石房任務鎖定24小時。"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  if (!claim)
    return (
      <Alert
        className="section-card"
        type="warning"
        showIcon
        message={translateUi("认领功能的后端更新尚未载入")}
        description={translateUi(
          "请重新启动已更新的后端并重新整理页面；此时不允许直接回复，以免绕过认领。",
        )}
      />
    );
  return (
    <>
      {valid && !entryOnly ? (
        <div className="work-claim-strip">
          <span>
            <LocalizedText text={"正在处理："} />
            {label(room)} · {claim.handler}
          </span>
          <details>
            <DetailsSummary>
              <LocalizedText text={"处理资格与重新整理"} />
            </DetailsSummary>
            <p>
              <LocalizedText text={"处理资格至 "} />
              {claimTime(claim.expires_at)}
              <LocalizedText text={"；其他同一石房人员只可查阅。"} />
            </p>
            <Button disabled={busy} onClick={() => void reload()}>
              <LocalizedText text={"刷新"} />
            </Button>
          </details>
        </div>
      ) : (
        <Card
          title={translateValue(
            translateUiText("{value0} · 石房任務處理", { value0: label(room) }),
            translateUi,
          )}
          className="section-card inquiry-claim-panel"
        >
          {error && (
            <Alert type="error" showIcon role="alert" message={translateValue(error, translateUi)} />
          )}
          <Alert
            showIcon
            icon={<LockOutlined />}
            type={valid ? "success" : claim?.locked ? "warning" : "info"}
            message={translateValue(
              valid
                ? "你正在處理本石房查詢"
                : claim?.locked
                  ? translateUiText("工單正在由 {value0} 處理", { value0: claim.handler })
                  : "本石房任務待認領",
              translateUi,
            )}
            description={translateValue(
              claim?.locked
                ? translateUiText("鎖定期限：{value0}。其他人員只可查閱，不可提交或改寫。", {
                    value0: claimTime(claim.expires_at),
                  })
                : "點擊「開始處理」即認領本石房任務，鎖定 24 小時並帶入草稿；之後可以填寫；可以保存草稿，再釋放或交給指定同一石房人員。其他石房不受影響。",
              translateUi,
            )}
          />
          {token && !valid && (
            <Alert
              className="section-card"
              type="warning"
              showIcon
              message={translateUi("此页处理资格已失效，原输入仅供查阅，不能继续保存或提交。")}
              description={translateUi(
                "先复制需要保留的未保存内容，再重新整理查看接手人；已保存草稿仍在系统内。",
              )}
            />
          )}
          <Space wrap className="inquiry-claim-actions">
            {!claim?.locked && (
              <Button
                type="primary"
                icon={<PlayCircleOutlined />}
                loading={busy}
                onClick={() => void start()}
              >
                <LocalizedText text={"开始处理"} />
              </Button>
            )}
            <Button icon={<ReloadOutlined />} disabled={busy} onClick={() => void reload()}>
              <LocalizedText text={"刷新"} />
            </Button>
            {entryOnly && (
              <Link className="work-action-link" to={processingUrl(order.id, { section: "room", room })}>
                {valid ? translateUiText("繼續處理本石房查詢") : translateUiText("查看本石房處理狀態")}
              </Link>
            )}
          </Space>
        </Card>
      )}
      {!entryOnly && token && claim && (
        <InquiryRoomReply
          key={token}
          order={order}
          room={room}
          reload={reload}
          supplement={supplement}
          claim={claim}
          claimToken={token}
          editable={valid}
          onReleased={() => setToken(null)}
          onReplied={onReplied}
          onReviewChange={onReviewChange}
        />
      )}
    </>
  );
}
