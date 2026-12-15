import { notificationCopy } from "./notificationCopy";
import { translateUiText } from "../i18n/LocalizedText";
import { formatDateTime } from "../utils/dateFormat";
import { translateValue } from "../i18n/LocalizedText";
import { useTranslation } from "../i18n/LocalizedText";
import { LocalizedText } from "../i18n/LocalizedText";
import { Button, actionConfirmation } from "./ActionButton";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, App, Badge, Drawer, Empty, List, Space } from "antd";
import { BellOutlined, DeleteOutlined } from "@ant-design/icons";
import { useLocation, useNavigate } from "react-router-dom";
import { api, errorMessage } from "../api/client";
import { confirmLeaveUnsaved } from "../hooks/useUnsavedChanges";

interface Notice {
  id: number;
  title: string;
  message: string;
  read: boolean;
  created_at: string;
  url: string;
}
interface Notices {
  items: Notice[];
  total: number;
  unread: number;
  page: number;
  per_page: number;
}

export function NotificationBell() {
  const translateUi = useTranslation();

  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Notices>({ items: [], total: 0, unread: 0, page: 1, per_page: 20 });
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const { modal, message } = App.useApp();
  const requestSequence = useRef(0);
  const location = useLocation();
  const load = useCallback(
    async (requestedPage = page) => {
      const sequence = ++requestSequence.current;
      try {
        const response = await api.get<{ data: Notices }>("/notifications", {
          params: { page: requestedPage },
        });
        if (sequence === requestSequence.current) {
          setData(response.data.data);
          setError("");
        }
      } catch (e) {
        if (sequence === requestSequence.current) setError(errorMessage(e));
      }
    },
    [page],
  );
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 15000);
    const refresh = () => void load();
    window.addEventListener("focus", refresh);
    window.addEventListener("notifications-updated", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("notifications-updated", refresh);
    };
  }, [load]);
  async function readAll() {
    setBusy(true);
    try {
      await api.post("/notifications/read-all");
      setPage(1);
      await load(1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function clearAll() {
    setBusy(true);
    requestSequence.current++;
    try {
      await api.delete("/notifications");
      requestSequence.current++;
      setPage(1);
      setData((previous) => ({ ...previous, items: [], total: 0, unread: 0, page: 1 }));
      await load(1);
      void message.success(translateUi("通知已全部清除，待辦與工單保留。"));
    } catch (e) {
      setError(errorMessage(e));
      throw e;
    } finally {
      setBusy(false);
    }
  }
  async function visit(item: Notice) {
    if (item.url.split("?")[0] !== location.pathname && !(await confirmLeaveUnsaved(modal))) return;
    setBusy(true);
    try {
      await api.post(`/notifications/${item.id}/read`);
      setOpen(false);
      navigate(item.url);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Badge className="notification-badge" count={data.unread} overflowCount={99} offset={[-8, 8]}>
        <Button
          className="notification-trigger"
          type="text"
          icon={<BellOutlined />}
          aria-label={translateValue(
            translateUiText("系統通知，{value0}條未讀", { value0: data.unread }),
            translateUi,
          )}
          onClick={() => {
            setOpen(true);
            void load();
          }}
        />
      </Badge>
      <Drawer title={translateUi("系统通知")} open={open} onClose={() => setOpen(false)} width={440}>
        <Space wrap>
          <Button loading={busy} disabled={busy || data.unread === 0} onClick={() => void readAll()}>
            <LocalizedText text={"全部标记已读"} />
          </Button>
          <Button
            danger
            icon={<DeleteOutlined />}
            disabled={busy || data.total === 0}
            onClick={() =>
              modal.confirm(
                actionConfirmation({
                  centered: true,
                  title: translateUi("清除全部通知？"),
                  content: translateUi(
                    "将清除你目前全部已读及未读通知，清除后不能复原。只影响通知，不会删除或完成任何待办、工单，也不影响其他帐号。",
                  ),
                  okText: translateUi("确认清除"),
                  cancelText: translateUi("保留通知"),
                  okButtonProps: { danger: true },
                  onOk: clearAll,
                }),
              )
            }
          >
            <LocalizedText text={"清除全部通知"} />
          </Button>
        </Space>
        <p className="muted">
          <LocalizedText text="新增待辦和催辦通知會顯示在這裡，點擊即可處理。" />
        </p>
        {error && (
          <Alert
            type="error"
            showIcon
            message={translateValue(error, translateUi)}
            action={
              <Button onClick={() => void load()}>
                <LocalizedText text={"刷新"} />
              </Button>
            }
          />
        )}
        <List
          dataSource={data.items}
          locale={{ emptyText: <Empty description={translateUi("目前没有通知")} /> }}
          renderItem={(item) => {
            const { title, message: body } = notificationCopy(item, translateUi);
            return (
              <List.Item data-order-url={item.url}>
                <button
                  className={"notification-item" + (item.read ? "" : " is-unread")}
                  aria-label={`${translateUi(item.read ? "已讀" : "未讀")} · ${title} · ${body}`}
                  disabled={busy}
                  onClick={() => void visit(item)}
                >
                  <span className="notification-item-title">
                    {!item.read && <span className="notification-unread-dot" />}
                    {title}
                  </span>
                  <span className="notification-item-task">{body}</span>
                  <time className="muted">
                    {formatDateTime(
                      item.created_at +
                        (item.created_at.endsWith("Z") || item.created_at.includes("+") ? "" : "Z"),
                    )}
                  </time>
                </button>
              </List.Item>
            );
          }}
        />
        {(data.total > data.per_page || page > 1) && (
          <Space wrap>
            <Button disabled={busy || page <= 1} onClick={() => setPage((p) => p - 1)}>
              <LocalizedText text={"上一页"} />
            </Button>
            <span>
              <LocalizedText text={"第 "} />
              {page}
              <LocalizedText text={" 页 · 共 "} />
              {data.total}
              <LocalizedText text={" 条"} />
            </span>
            <Button
              disabled={busy || page * data.per_page >= data.total}
              onClick={() => setPage((p) => p + 1)}
            >
              <LocalizedText text={"下一页"} />
            </Button>
          </Space>
        )}
      </Drawer>
    </>
  );
}
