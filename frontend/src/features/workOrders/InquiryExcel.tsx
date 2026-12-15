import { translateUiText } from "../../i18n/LocalizedText";
import { stoneCategoryLabel } from "./stoneCategories";
import StoneQuantity from "./StoneQuantity";
import ExcelTools from "./ExcelTools";
import ExcelDropzone from "./ExcelDropzone";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button } from "../../components/ActionButton";
import { useEffect, useRef, useState } from "react";
import { Alert, App, Card, Checkbox, Descriptions, Modal, Radio, Select, Space, Table } from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { DeleteOutlined, DownloadOutlined } from "@ant-design/icons";
import axios from "axios";
import { api, errorMessage } from "../../api/client";
import { label, newKey } from "./domain";
import type { Dict } from "./domain";
import { excelBatchProblem, excelRows } from "./excelImport";
import type { ExcelPreview } from "./excelImport";

interface Queued {
  id: string;
  filename: string;
  status: "queued" | "loading" | "ready" | "error";
  data?: ExcelPreview;
  error?: string;
}
const fieldNames: Record<string, string> = {
  title: "工單標題",
  source_reference: "柯打／生產單",
  document_date: "日期",
  customer: "客名",
  style: "款號",
  applicant_phone: "電話",
  comment: "申請備註",
  demand_room: "需求石房",
  query_rooms: "查詢石房",
};

export default function InquiryExcel({
  orderId,
  version,
  hasContent,
  knownHashes,
  onPendingChange,
  onProcessingChange,
  onApply,
}: {
  orderId?: string;
  version?: number;
  hasContent: boolean;
  knownHashes: string[];
  onPendingChange: (pending: boolean) => void;
  onProcessingChange?: (processing: boolean) => void;
  onApply: (
    previews: ExcelPreview[],
    mode: "append" | "replace",
    headerIndex: number | null,
  ) => string | void;
}) {
  const translateUi = useTranslation();

  const { message } = App.useApp();
  const [entries, setEntries] = useState<Queued[]>([]);
  const entriesRef = useRef<Queued[]>([]);
  const [error, setError] = useState("");
  const [review, setReview] = useState(false);
  const [individual, setIndividual] = useState<ExcelPreview>();
  const [downloading, setDownloading] = useState(false);
  const [templateError, setTemplateError] = useState("");
  const [mode, setMode] = useState<"append" | "replace">("append");
  const [withHeader, setWithHeader] = useState(!orderId && !hasContent);
  const [headerId, setHeaderId] = useState("");
  const [applied, setApplied] = useState<{ filename: string; count: number }[]>([]);
  const chain = useRef(Promise.resolve());
  const alive = useRef(true);
  const controllers = useRef(new Map<string, AbortController>());
  const errorRef = useRef<HTMLDivElement>(null);
  const ready = entries.filter((e) => e.status === "ready" && e.data);
  const busy = entries.some((e) => e.status === "queued" || e.status === "loading");
  const blocked = busy || entries.some((e) => e.status === "error");
  const total = ready.reduce((n, e) => n + e.data!.lines.length, 0);
  const chosen = ready.find((e) => e.id === headerId) || ready[0];
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controllers.current.forEach((c) => c.abort());
    };
  }, []);
  useEffect(() => {
    onPendingChange(entries.length > 0);
  }, [entries.length, onPendingChange]);
  useEffect(() => {
    onProcessingChange?.(busy);
  }, [busy, onProcessingChange]);
  useEffect(() => () => onProcessingChange?.(false), [onProcessingChange]);
  useEffect(() => {
    if (hasContent) setWithHeader(false);
  }, [hasContent]);
  function update(fn: (previous: Queued[]) => Queued[]) {
    if (!alive.current) return;
    const next = fn(entriesRef.current);
    entriesRef.current = next;
    setEntries(next);
  }
  async function downloadTemplate() {
    setDownloading(true);
    setTemplateError("");
    try {
      const response = await api.get<Blob>("/work-inquiries/excel/templates/UNIFIED.xlsx", {
        responseType: "blob",
      });
      if (
        ![
          "application/vnd.ms-excel",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ].some((type) => String(response.headers["content-type"]).includes(type)) ||
        response.data.size < 4
      )
        throw Error("下載未取得有效Excel範本，請管理員確認後端部署後重試。");
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = "石料需求 Excel 範本.xlsx";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      let detail = e instanceof Error ? e.message : errorMessage(e);
      if (axios.isAxiosError(e)) {
        detail = errorMessage(e);
        if (e.response?.data instanceof Blob) {
          try {
            detail = JSON.parse(await e.response.data.text()).error?.message || detail;
          } catch {
            /* Non-JSON proxy errors stay generic. */
          }
        }
        if (e.response?.status === 404)
          detail = "目前後端尚未提供範本下載服務，請管理員重啟更新後的後端，再重試下載。";
      }
      setTemplateError(detail);
    } finally {
      setDownloading(false);
    }
  }
  function remove(id: string) {
    controllers.current.get(id)?.abort();
    update((old) => old.filter((e) => e.id !== id));
    setError("");
  }
  function enqueue(file: File) {
    if (entriesRef.current.length >= 100) {
      setError("每批最多100份Excel，工單合計最多100條石料。");
      return;
    }
    const id = newKey();
    const bad = !/\.xlsx?$/i.test(file.name) || file.size > 5 * 1024 * 1024 || !file.size;
    update((old) => [
      ...old,
      {
        id,
        filename: file.name,
        status: bad ? "error" : "queued",
        ...(bad ? { error: "請上傳不超過5MB的原始採購表.xls或.xlsx" } : {}),
      },
    ]);
    if (bad) return;
    chain.current = chain.current
      .then(async () => {
        if (!alive.current || !entriesRef.current.some((e) => e.id === id)) return;
        const control = new AbortController();
        controllers.current.set(id, control);
        update((old) => old.map((e) => (e.id === id ? { ...e, status: "loading" } : e)));
        try {
          const response = await api.post<{ data: ExcelPreview }>(
            "/work-inquiries/excel/preview",
            file,
            {
              params: {
                filename: file.name,
                ...(orderId ? { order_id: orderId, expected_version: version } : {}),
              },
              headers: { "Content-Type": "application/octet-stream" },
              signal: control.signal,
            },
          );
          const data = response.data.data;
          const duplicate =
            knownHashes.includes(data.sha256) ||
            entriesRef.current.some(
              (e) => e.id !== id && e.status === "ready" && e.data?.sha256 === data.sha256,
            );
          const problem =
            data.storage !== "memory_only"
              ? "請更新後端並重新整理頁面，再使用不留存原檔的Excel上傳。"
              : data.issues.length
                ? translateUiText("{value0}項須修正：{value1}", {
                    value0: data.issues.length,
                    value1: data.issues.map((i) => `${i.cell} ${i.message}`).join("；"),
                  })
                : duplicate
                  ? "這份Excel已帶入或與待確認檔案重複，請移除重複檔案。"
                  : "";
          update((old) =>
            old.map((e) =>
              e.id === id ? { ...e, data, status: problem ? "error" : "ready", error: problem } : e,
            ),
          );
        } catch (e) {
          if (!control.signal.aborted)
            update((old) =>
              old.map((row) =>
                row.id === id ? { ...row, status: "error", error: errorMessage(e) } : row,
              ),
            );
        } finally {
          controllers.current.delete(id);
        }
      })
      .catch(() => setError("讀取中斷，請移除失敗檔案後重試。"));
  }
  function openReview() {
    const problem = excelBatchProblem(
      ready.map((e) => e.data!),
      knownHashes,
    );
    if (blocked || !ready.length || problem) {
      setError(problem || translateUiText("請等候全部讀取完成，並修正或移除失敗檔案。"));
      return;
    }
    setError("");
    setReview(true);
  }
  function apply() {
    if (blocked || !ready.length) return;
    const problem = onApply(
      ready.map((e) => e.data!),
      mode,
      withHeader ? ready.findIndex((e) => e.id === chosen?.id) : null,
    );
    if (problem) {
      setError(problem);
      setTimeout(() => errorRef.current?.focus(), 0);
      return;
    }
    setApplied((old) => [
      ...old,
      ...ready.map((e) => ({ filename: e.filename, count: e.data!.lines.length })),
    ]);
    update(() => []);
    setReview(false);
    setWithHeader(false);
    setHeaderId("");
    setError("");
    setMode("append");
    void message.success(translateUi("已帶入石料。請自行檢查工單內容，確認後再保存及正式提交。"));
  }
  const previewData = individual ? [individual] : ready.map((e) => e.data!);
  const tableRows: (Dict & { key: string; filename: string; excel_row: number })[] = previewData.flatMap(
    (p, fileIndex) =>
      excelRows(p).map((line, index) => ({
        ...line,
        key: `${fileIndex}-${index}`,
        filename: p.filename,
        excel_row: p.lines[index].excel_row,
      })),
  );
  return (
    <ExcelTools>
      <Card
        className="section-card inquiry-excel-templates"
        size="small"
        title={translateUi("下载Excel范本（选用）")}
      >
        <Space wrap aria-label={translateUi("下载Excel范本")}>
          <Button
            icon={<DownloadOutlined />}
            loading={downloading}
            onClick={() => void downloadTemplate()}
          >
            <LocalizedText text="下載石料需求 Excel 範本" />
          </Button>
        </Space>
        {templateError && (
          <Alert
            style={{ marginTop: 16 }}
            role="alert"
            type="error"
            showIcon
            message={translateValue(templateError, translateUi)}
          />
        )}
      </Card>
      <Card className="section-card inquiry-excel-upload" title={translateUi("上传Excel自动填写工单")}>
        <ExcelDropzone
          busy={busy}
          onFile={enqueue}
          hint="可上傳新版範本及四款舊採購表（.xls／.xlsx）。每份最多 5 MB，每張工單合計最多 100 條石料。"
        />
        {busy && (
          <div className="inquiry-excel-processing" role="status" aria-live="polite" aria-atomic="true">
            <strong>
              <LocalizedText text="正在处理：" />
              {entries.find((e) => e.status === "loading")?.filename ||
                entries.find((e) => e.status === "queued")?.filename}
            </strong>
            <span>
              {translateUi("已完成 {done}／{total} 份；处理期间下方表单暂停操作。", {
                done: entries.filter((e) => e.status === "ready" || e.status === "error").length,
                total: entries.length,
              })}
            </span>
          </div>
        )}
        <p className="muted">
          <LocalizedText
            text={
              "全部文件上传完成后，按「确认带入工单」。带入后请自行检查工单内容是否正确，再保存及正式提交。"
            }
          />
        </p>
        <p className="muted">
          <LocalizedText
            text={
              "新版範本每行分開填數量和單位。舊表未寫單位時，晶石按粒、其他三款按 CT 讀取，請在預覽核對。"
            }
          />
        </p>
        {error && !review && (
          <Alert
            className="section-card"
            role="alert"
            type="error"
            showIcon
            message={translateValue(error, translateUi)}
          />
        )}
        {!!entries.length && (
          <Table
            className="section-card inquiry-excel-queue"
            rowKey="id"
            pagination={false}
            dataSource={entries}
            scroll={{ x: 600 }}
            columns={[
              {
                title: translateUi("上传文件"),
                dataIndex: "filename",
                render: (name: string) => <strong className="inquiry-excel-filename">{name}</strong>,
              },
              {
                title: translateUi("状态"),
                width: 130,
                render: (_, e) => (
                  <Tag color={e.status === "ready" ? "green" : e.status === "error" ? "red" : "blue"}>
                    {
                      {
                        queued: "等候讀取",
                        loading: "讀取中",
                        ready: translateUiText("已讀取 {value0}條", {
                          value0: e.data?.lines.length || 0,
                        }),
                        error: "需要處理",
                      }[e.status]
                    }
                  </Tag>
                ),
              },
              {
                title: translateUi("检查／操作"),
                render: (_, e) => (
                  <>
                    <Space wrap>
                      {e.data && (
                        <Button
                          onClick={() => {
                            setIndividual(e.data);
                            setReview(false);
                          }}
                        >
                          <LocalizedText text={"预览"} />
                        </Button>
                      )}
                      <Button
                        danger
                        type="text"
                        icon={<DeleteOutlined />}
                        aria-label={translateUi("移除文件 {filename}", { filename: e.filename })}
                        onClick={() => remove(e.id)}
                      >
                        <LocalizedText text={"移除"} />
                      </Button>
                    </Space>
                    {e.error && (
                      <div role="alert" className="inquiry-excel-error">
                        {e.data?.issues.length ? (
                          <>
                            <p>
                              {translateUi("有 {count} 项需要修正", { count: e.data.issues.length })}
                            </p>
                            {e.data.issues.map((issue, i) => (
                              <p key={i}>
                                {issue.cell} {translateUi(issue.message)}
                              </p>
                            ))}
                          </>
                        ) : (
                          translateUi(e.error)
                        )}
                      </div>
                    )}
                    {!!e.data?.warnings.length && (
                      <p>{e.data.warnings.map((w) => translateUi(w)).join(" ")}</p>
                    )}
                  </>
                ),
              },
            ]}
          />
        )}
        <div className="inquiry-excel-confirm">
          <span role="status" aria-live="polite">
            {translateUi("待确认 {files} 份／{lines} 条石料", { files: ready.length, lines: total })}
            {busy ? translateUi(" · 正在读取，请稍候") : ""}
          </span>
          <Button type="primary" disabled={!ready.length || blocked} onClick={openReview}>
            <LocalizedText text={"确认带入工单"} />
          </Button>
        </div>
        {!!applied.length && (
          <div className="inquiry-excel-applied">
            <strong>
              <LocalizedText text={"已带入本次编辑："} />
            </strong>
            <ul>
              {applied.map((e, i) => (
                <li key={i}>
                  {e.filename} · {e.count}
                  <LocalizedText text={"条"} />
                </li>
              ))}
            </ul>
            <span>
              <LocalizedText text={"可以继续上传追加；Excel原档不保存，以最终工单内容为准。"} />
            </span>
          </div>
        )}
      </Card>
      <Modal
        open={review || !!individual}
        title={translateValue(individual ? "Excel文件預覽" : "確認Excel內容並帶入工單", translateUi)}
        width={1100}
        centered
        maskClosable={false}
        destroyOnHidden
        onCancel={() => {
          setReview(false);
          setIndividual(undefined);
          setError("");
        }}
        onOk={individual ? () => setIndividual(undefined) : apply}
        okText={translateValue(individual ? "關閉預覽" : "確認帶入", translateUi)}
        cancelText={translateUi("返回上传区")}
        afterOpenChange={(opened) => {
          if (opened && error) errorRef.current?.focus();
        }}
        okButtonProps={{ disabled: review && (blocked || !ready.length) }}
      >
        <Alert
          className="section-card"
          type="info"
          showIcon
          message={translateUi("请核对以下资料；带入后仍需自行检查工单，保存及正式提交才会生效。")}
        />
        {error && (
          <div tabIndex={-1} ref={errorRef}>
            <Alert
              className="section-card"
              role="alert"
              type="error"
              showIcon
              message={translateValue(error, translateUi)}
            />
          </div>
        )}
        {!!individual?.issues.length && (
          <Alert
            className="section-card"
            type="error"
            showIcon
            role="alert"
            message={translateUi("请修改Excel后重新上传")}
            description={
              <ul>
                {individual.issues.map((i, n) => (
                  <li key={n}>
                    {i.cell}：{translateUi(i.message)}
                  </li>
                ))}
              </ul>
            }
          />
        )}
        {review && (
          <Space direction="vertical" className="section-card" style={{ width: "100%" }}>
            <Radio.Group
              aria-label={translateUi("Excel带入方式")}
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              options={[
                { value: "append", label: translateUi(hasContent ? "追加到現有石料" : "帶入石料明細") },
                { value: "replace", label: translateUi("取代现有石料明细") },
              ]}
            />
            {mode === "replace" && hasContent && (
              <Alert
                type="warning"
                showIcon
                message={translateUi("将取代画面上的全部石料，包含尚未保存的修改；原工单须保存才生效。")}
              />
            )}
            <Checkbox checked={withHeader} onChange={(e) => setWithHeader(e.target.checked)}>
              <LocalizedText text={"同时带入所选档案的非空白表头资料"} />
            </Checkbox>
            {withHeader && (
              <Select
                aria-label={translateUi("工单表头来源")}
                value={chosen?.id}
                style={{ width: "100%", maxWidth: 600 }}
                onChange={setHeaderId}
                options={ready.map((e, i) => ({ value: e.id, label: `${i + 1}. ${e.filename}` }))}
              />
            )}
            {ready.length > 1 && (
              <Alert
                type="warning"
                showIcon
                message={translateUi(
                  "多份Excel只选一份作工单表头；各份客名、柯打、款号、查询石房及申请备注会逐项保留。",
                )}
              />
            )}
          </Space>
        )}
        {(individual || chosen?.data) && (
          <Descriptions
            className="section-card"
            size="small"
            column={{ xs: 1, md: 3 }}
            items={Object.entries((individual || chosen!.data!).header)
              .filter(([, v]) => v !== "" && v !== undefined)
              .map(([key, value]) => ({
                key,
                label: translateUi(fieldNames[key] || key),
                children: Array.isArray(value)
                  ? value.map(label).join("、")
                  : key === "demand_room"
                    ? label(value)
                    : String(value),
              }))}
          />
        )}
        <Table
          size="small"
          rowKey="key"
          dataSource={tableRows}
          pagination={{ pageSize: 10 }}
          scroll={{ x: 1500 }}
          columns={[
            { title: translateUi("来源／Excel行"), render: (_, r) => `${r.filename} · ${r.excel_row}` },
            {
              title: translateUi("石类／大类"),
              render: (_, r) =>
                `${r.stone_type}／${stoneCategoryLabel(String(r.diamond_origin || r.category), translateUi)}`,
            },
            {
              title: translateUi("形状／尺码／级别"),
              render: (_, r) => [r.shape, r.size, r.grade].filter(Boolean).join("／") || "—",
            },
            {
              title: translateUi("数量／单位"),
              render: (_, r) => <StoneQuantity value={r.quantity} unit={r.unit} />,
            },
            {
              title: translateUi("客名／柯打／款号"),
              render: (_, r) =>
                [r.customer, r.order_reference, r.style].filter(Boolean).join("／") || "—",
            },
            {
              title: translateUi("开单期／交货期"),
              render: (_, r) => [r.order_date, r.due_date].filter(Boolean).join("／") || "—",
            },
            {
              title: translateUi("品质／备注"),
              render: (_, r) =>
                [r.description, r.specification, r.request_note].filter(Boolean).join("；"),
            },
            {
              title: translateUi("确认石房"),
              render: (_, r) =>
                Array.isArray(r.query_rooms)
                  ? r.query_rooms.map(label).join("、")
                  : translateUi("沿用工單選擇"),
            },
          ]}
        />
      </Modal>
    </ExcelTools>
  );
}
