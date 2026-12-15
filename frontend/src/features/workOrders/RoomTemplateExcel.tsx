import { translateUiText } from "../../i18n/LocalizedText";
import StoneQuantity from "./StoneQuantity";
import ExcelTools from "./ExcelTools";
import { useEffect, useRef, useState } from "react";
import { Alert, App, Modal, Space, Table } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { DownloadOutlined } from "@ant-design/icons";
import ExcelDropzone from "./ExcelDropzone";
import { Button } from "../../components/ActionButton";
import { api, errorMessage } from "../../api/client";
import { useTranslation } from "../../i18n/LocalizedText";
import { label, type Dict } from "./domain";
import { mergeRoomValues } from "./inquiryReply";

interface TemplateFile {
  key: string;
  kind: string;
  filename: string;
  line_ids: string[];
  count: number;
}
interface Parsed {
  key: string;
  token: string;
  tokens?: string[];
  values: Dict;
  preview: { line_id: string; stone_type: string; result: string; offers: Dict[]; comment: string }[];
}
export default function RoomTemplateExcel({
  orderId,
  version,
  room,
  claimToken,
  caseId,
  values,
  onApply,
  onBlocked,
  onProcessingChange,
  disabled = false,
}: {
  orderId: string;
  version: number;
  room: string;
  claimToken?: string;
  caseId?: string;
  values: () => Dict;
  onApply: (values: Dict, proof?: string) => void;
  onBlocked: (blocked: boolean) => void;
  onProcessingChange?: (processing: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTranslation();
  const { message } = App.useApp();
  const [files, setFiles] = useState<TemplateFile[]>([]);
  const [parsed, setParsed] = useState<Record<string, Parsed>>({});
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<string[]>([]);
  const [accepted, setAccepted] = useState<Record<string, string[]>>({});
  const acceptedRef = useRef<Record<string, string[]>>({});
  const [pending, setPending] = useState(0);
  const [reading, setReading] = useState("");
  const uploading = pending > 0;
  useEffect(() => {
    onProcessingChange?.(uploading);
  }, [uploading, onProcessingChange]);
  useEffect(() => () => onProcessingChange?.(false), [onProcessingChange]);
  const received = useRef<Record<string, Parsed>>({});
  const queue = useRef(Promise.resolve());
  const generation = useRef(0);
  const liveVersion = useRef(version);
  liveVersion.current = version;
  const params = {
    stage: caseId ? "internal" : "room",
    room,
    ...(caseId ? { case_id: caseId } : {}),
    expected_version: version,
  };
  const headers = { "X-Inquiry-Claim": claimToken || "" };
  const endpoint = `/work-inquiries/${orderId}/stage-excel/`;
  useEffect(() => {
    generation.current++;
    received.current = {};
    setParsed({});
    setFiles([]);
    setActive(false);
    setPreview([]);
    setAccepted({});
    acceptedRef.current = {};
    setPending(0);
    setReading("");
    setBusy(false);
    onBlocked(false);
  }, [version, orderId, room, caseId]); // Saved drafts use the new order version.
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  async function report(e: unknown) {
    const data = (e as { response?: { data?: unknown } }).response?.data;
    if (data instanceof Blob) {
      try {
        setError(JSON.parse(await data.text()).error?.message || t("下载失败"));
      } catch {
        setError(t("下载失败"));
      }
    } else setError(e instanceof Error && !("isAxiosError" in e) ? e.message : errorMessage(e));
  }
  async function start() {
    setBusy(true);
    setError("");
    try {
      const response = await api.post<{ data: { files: TemplateFile[] } }>(
        endpoint + "room-manifest",
        {},
        { params, headers },
      );
      setFiles(response.data.data.files);
      setActive(true);
      onBlocked(true);
    } catch (e) {
      await report(e);
    } finally {
      setBusy(false);
    }
  }
  async function download(file: TemplateFile) {
    setBusy(true);
    setError("");
    try {
      const response = await api.post<Blob>(
        endpoint + "room-download",
        { values: values() },
        { params: { ...params, file_key: file.key }, headers, responseType: "blob" },
      );
      const url = URL.createObjectURL(response.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      await report(e);
    } finally {
      setBusy(false);
    }
  }
  function upload(file: File) {
    const current = generation.current;
    const uploadedVersion = version;
    setPending((n) => n + 1);
    setBusy(true);
    setError("");
    onBlocked(true);
    queue.current = queue.current.then(async () => {
      if (current !== generation.current) return;
      setReading(file.name);
      try {
        if (!/\.xlsx?$/i.test(file.name) || !file.size || file.size > 5 * 1024 * 1024)
          throw Error(t("请上传本石房下载的 Excel，每份不超过5MB。"));
        const response = await api.post<{ data: Parsed }>(endpoint + "room-preview", file, {
          params,
          headers: { ...headers, "Content-Type": "application/octet-stream" },
        });
        if (current !== generation.current || uploadedVersion !== liveVersion.current) return;
        const data = response.data.data;
        const previous = received.current[data.key];
        const merged = mergeRoomValues(previous?.values || {}, data.values);
        const tokens = [...new Set([...(previous?.tokens || []), data.token])];
        const combined = {
          ...data,
          values: merged,
          tokens,
          preview: data.preview.map((row) => ({
            ...row,
            ...(merged.results as Record<string, Dict>)[row.line_id],
          })),
        };
        received.current = { ...received.current, [data.key]: combined };
        setParsed(received.current);
      } catch (e) {
        if (current === generation.current) await report(e);
      } finally {
        if (current === generation.current) setPending((n) => Math.max(0, n - 1));
      }
    });
    const last = queue.current;
    void last.finally(() => {
      if (last === queue.current && current === generation.current) {
        setBusy(false);
        setReading("");
        onBlocked(
          !files.every((f) => acceptedRef.current[f.key]) || Object.keys(received.current).length > 0,
        );
      }
    });
    return false;
  }
  const complete =
    files.length > 0 && files.every((f) => accepted[f.key]) && Object.keys(parsed).length === 0;
  const receivedCount = files.filter((f) => parsed[f.key] || accepted[f.key]).length;
  async function apply() {
    if (!preview.length || busy) return;
    const current = generation.current;
    setBusy(true);
    setError("");
    try {
      let merged = values();
      const next = { ...acceptedRef.current };
      for (const key of preview) {
        const item = received.current[key];
        if (!item) continue;
        merged = mergeRoomValues(merged, item.values);
        next[key] = [...new Set([...(next[key] || []), ...(item.tokens || [item.token])])];
      }
      let proof: string | undefined;
      const remaining = { ...received.current };
      for (const key of preview) delete remaining[key];
      const allConfirmed = files.every((f) => next[f.key]) && Object.keys(remaining).length === 0;
      if (allConfirmed) {
        const response = await api.post<{ data: { proof: string } }>(
          endpoint + "room-complete",
          { tokens: files.flatMap((f) => next[f.key]) },
          { params, headers },
        );
        if (current !== generation.current) return;
        proof = response.data.data.proof;
      }
      onApply(merged, proof);
      acceptedRef.current = next;
      setAccepted(next);
      received.current = remaining;
      setParsed(remaining);
      onBlocked(!allConfirmed);
      setPreview([]);
      void message.success({
        key: "room-excel-import",
        content: t("已带入核查结果，可继续上传或修改；全部核对后再保存。"),
      });
    } catch (e) {
      await report(e);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  function reset() {
    generation.current++;
    received.current = {};
    acceptedRef.current = {};
    setAccepted({});
    setParsed({});
    setFiles([]);
    setActive(false);
    setPreview([]);
    onBlocked(false);
    setBusy(false);
    setError("");
  }
  async function remove(key: string) {
    const current = generation.current;
    const next = { ...received.current };
    delete next[key];
    const allConfirmed =
      files.every((file) => acceptedRef.current[file.key]) && Object.keys(next).length === 0;
    setBusy(true);
    setError("");
    try {
      if (allConfirmed) {
        const response = await api.post<{ data: { proof: string } }>(
          endpoint + "room-complete",
          { tokens: files.flatMap((f) => acceptedRef.current[f.key]) },
          { params, headers },
        );
        if (current !== generation.current) return;
        onApply(values(), response.data.data.proof);
      }
      received.current = next;
      setParsed(next);
      onBlocked(!allConfirmed);
    } catch (e) {
      await report(e);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  return (
    <ExcelTools
      title={translateUiText("原表 Excel 存货核查（选用）")}
      className="inquiry-excel-upload room-template-excel"
    >
      <p>
        {t(
          "可分次上传并逐份核对带入。同一库存／批号更新原资料，不同来源新增；收齐并核对全部文件后，可修改结果再保存、预览及提交。Excel 原档不会保存到服务器。",
        )}
      </p>
      {!active ? (
        <Button
          icon={<DownloadOutlined />}
          loading={busy}
          disabled={disabled}
          onClick={() => void start()}
        >
          {t("使用原表 Excel 核查")}
        </Button>
      ) : (
        <>
          <Alert
            type={complete ? "success" : "info"}
            showIcon
            message={
              complete
                ? t("已带入全部核查结果，尚未保存。")
                : t("已收齐 {done}／{total} 份核查文件", { done: receivedCount, total: files.length })
            }
          />
          <ExcelDropzone
            compact
            busy={uploading}
            disabled={disabled || busy}
            buttonText="上传填写结果"
            hint="可一次拖入多份本石房核查表 .xls／.xlsx，每份最多5MB。可分次上传，并逐份核对带入。"
            onFile={upload}
          />
          {uploading && (
            <div className="inquiry-excel-processing" role="status" aria-live="polite">
              <strong>
                {t("正在处理：")}
                {reading}
              </strong>
              <span>
                {t("还有 {count} 份文件正在读取或排队，下方表单暂停操作。", { count: pending })}
              </span>
            </div>
          )}
          <Table
            size="small"
            pagination={false}
            rowKey="key"
            dataSource={files}
            scroll={{ x: 550 }}
            columns={[
              {
                title: t("核查文件"),
                render: (_, f) => (
                  <>
                    <strong>
                      {label(f.kind)} · {f.count} {t("项石料")}
                    </strong>
                    <div className="muted">{f.filename}</div>
                  </>
                ),
              },
              {
                title: t("状态"),
                render: (_, f) => t(parsed[f.key] ? "待核对" : accepted[f.key] ? "已带入" : "待上传"),
              },
              {
                title: t("操作"),
                render: (_, f) => (
                  <Space>
                    <Button disabled={disabled || busy} onClick={() => void download(f)}>
                      {t("下载")}
                    </Button>
                    {parsed[f.key] && (
                      <Button disabled={disabled || busy} onClick={() => setPreview([f.key])}>
                        {t("核对并带入")}
                      </Button>
                    )}
                    {parsed[f.key] && (
                      <Button disabled={disabled || busy} onClick={() => void remove(f.key)}>
                        {t("移除")}
                      </Button>
                    )}
                  </Space>
                ),
              },
            ]}
          />
          <Space wrap>
            <Button
              disabled={disabled || busy || !Object.keys(parsed).length}
              onClick={() => setPreview(Object.keys(parsed))}
            >
              {t("核对已上传结果并带入")}
            </Button>
            <Button disabled={disabled || busy} onClick={reset}>
              {t("返回网页填写")}
            </Button>
          </Space>
        </>
      )}
      {error && <Alert role="alert" type="error" showIcon message={t(error)} />}
      <Modal
        title={t("核对 Excel 带入内容")}
        open={preview.length > 0}
        width={950}
        onCancel={() => setPreview([])}
        onOk={() => void apply()}
        confirmLoading={busy}
        okButtonProps={{ disabled: disabled || !preview.length }}
        okText={t("带入本步骤表单")}
        cancelText={t("取消")}
      >
        <Alert
          type="info"
          showIcon
          message={t(
            "同一库存／批号以本次资料更新，新来源新增；选择不具备会清除该项候选。其他石料不受影响，此操作不会保存或提交。",
          )}
        />
        <Table
          rowKey="line_id"
          pagination={false}
          dataSource={preview.flatMap((key) => parsed[key]?.preview || [])}
          columns={[
            { title: t("石料"), dataIndex: "stone_type" },
            {
              title: t("核查结果"),
              render: (_, r) => (
                <Tag color={r.result === "NONE" ? "red" : "green"}>
                  {t(r.result === "NONE" ? "不具备" : "具备")}
                </Tag>
              ),
            },
            {
              title: t("候选来源"),
              render: (_, r) => (
                <>
                  {r.offers.map((o, i) => (
                    <p key={i}>
                      {String(o.source_reference)} · {String(o.stone_type)} · {String(o.description)} ·{" "}
                      <StoneQuantity value={o.quantity} unit={o.unit} /> · {label(String(o.kind))}
                      {o.kind === "REWORK" && (
                        <>
                          <br />
                          {String(o.input_quantity)} {String(o.input_unit)} · {String(o.rework_plan)} ·{" "}
                          {String(o.target_specification)}
                        </>
                      )}
                    </p>
                  ))}
                  {r.comment}
                </>
              ),
            },
          ]}
        />
      </Modal>
    </ExcelTools>
  );
}
