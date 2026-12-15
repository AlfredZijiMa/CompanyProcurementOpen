import { translateUiText } from "../../i18n/LocalizedText";
import { useEffect, useRef, useState } from "react";
import { Alert, App, Modal, Space, Table } from "antd";
import { DownloadOutlined } from "@ant-design/icons";
import { Button } from "../../components/ActionButton";
import { api, errorMessage } from "../../api/client";
import { useTranslation } from "../../i18n/LocalizedText";
import type { Dict } from "./domain";
import ExcelTools from "./ExcelTools";
import ExcelDropzone from "./ExcelDropzone";
import { mergeQuotationImports } from "./quotationImport";
interface Preview {
  values: Dict;
  preview: { sheet: string; row: number | string; values: string }[];
  notice: string;
}
interface Entry {
  id: number;
  name: string;
  status: "queued" | "loading" | "ready" | "error" | "applied";
  data?: Preview;
  error?: string;
}
export default function StageExcel({
  orderId,
  version,
  context,
  values,
  onApply,
  disabled = false,
  onProcessingChange,
  onPendingChange,
}: {
  orderId: string;
  version: number;
  context: Dict;
  values: () => Dict;
  onApply: (values: Dict) => void | Promise<void>;
  disabled?: boolean;
  onProcessingChange?: (value: boolean) => void;
  onPendingChange?: (value: boolean) => void;
}) {
  const t = useTranslation();
  const { message } = App.useApp();
  const [entries, setEntries] = useState<Entry[]>([]);
  const entriesRef = useRef<Entry[]>([]);
  const chain = useRef(Promise.resolve());
  const generation = useRef(0);
  const counter = useRef(0);
  const [applying, setApplying] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState<number[]>([]);
  const scopeKey = JSON.stringify([
    orderId,
    version,
    context.stage,
    context.packet_id,
    context.line_id,
    context.case_id,
    context.room,
  ]);
  const busy = applying || entries.some((e) => e.status === "queued" || e.status === "loading");
  const pending = entries.some((e) => e.status !== "applied");
  const batch = context.stage === "quote-list";
  const combined = context.stage === "pricing-bundle";
  const { claim_token: claimToken, ...scope } = context;
  const params = { ...scope, expected_version: version };
  const headers = claimToken ? { "X-Inquiry-Claim": String(claimToken) } : {};
  const update = (fn: (old: Entry[]) => Entry[]) => {
    entriesRef.current = fn(entriesRef.current);
    setEntries(entriesRef.current);
  };
  useEffect(() => {
    generation.current++;
    update(() => []);
    setReview([]);
    setError("");
    return () => {
      generation.current++;
    };
  }, [scopeKey]);
  useEffect(() => {
    onProcessingChange?.(busy);
    return () => onProcessingChange?.(false);
  }, [busy, onProcessingChange]);
  useEffect(() => {
    onPendingChange?.(pending);
    return () => onPendingChange?.(false);
  }, [pending, onPendingChange]);
  async function download() {
    setDownloading(true);
    setError("");
    try {
      const response = await api.post<Blob>(
        `/work-inquiries/${orderId}/stage-excel/download`,
        { values: values() },
        { params, headers, responseType: "blob" },
      );
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `FACET-${context.stage}-${orderId.slice(0, 8)}.xlsx`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      const data = (e as { response?: { data?: unknown } }).response?.data;
      if (data instanceof Blob) {
        try {
          setError(JSON.parse(await data.text()).error?.message || t("下载失败"));
        } catch {
          setError(t("下载失败"));
        }
      } else setError(errorMessage(e));
    } finally {
      setDownloading(false);
    }
  }
  function enqueue(file: File) {
    if (entriesRef.current.filter((e) => e.status !== "applied").length >= 100) {
      setError(t("每批最多100份Excel"));
      return;
    }
    const id = ++counter.current,
      epoch = generation.current;
    update((old) => [...old, { id, name: file.name, status: "queued" }]);
    onPendingChange?.(true);
    onProcessingChange?.(true);
    chain.current = chain.current.then(async () => {
      if (epoch !== generation.current) return;
      update((old) => old.map((e) => (e.id === id ? { ...e, status: "loading" } : e)));
      try {
        if (!/\.xlsx$/i.test(file.name) || !file.size || file.size > 5 * 1024 * 1024)
          throw Error(t("请使用本步骤下载的 .xlsx，文件不可超过5MB。"));
        const response = await api.post<{ data: Preview }>(
          `/work-inquiries/${orderId}/stage-excel/preview`,
          file,
          { params, headers: { ...headers, "Content-Type": "application/octet-stream" } },
        );
        if (epoch === generation.current)
          update((old) =>
            old.map((e) => (e.id === id ? { ...e, status: "ready", data: response.data.data } : e)),
          );
      } catch (e) {
        if (epoch === generation.current)
          update((old) =>
            old.map((row) =>
              row.id === id
                ? {
                    ...row,
                    status: "error",
                    error: e instanceof Error && !("isAxiosError" in e) ? e.message : errorMessage(e),
                  }
                : row,
            ),
          );
      }
    });
  }
  async function apply() {
    if (busy || disabled) return;
    const selected = entriesRef.current.filter(
      (e) => review.includes(e.id) && e.status === "ready" && e.data,
    );
    if (!selected.length) return;
    let next = selected[0].data!.values;
    if (batch) {
      const existing = (values().quotes || []) as Dict[];
      next = {
        quotes: selected.reduce(
          (rows, e) => mergeQuotationImports(rows, (e.data!.values.quotes || []) as Dict[]),
          existing,
        ),
      };
      if ((next.quotes as Dict[]).length > 100) {
        setError(t("报价列表最多100行"));
        return;
      }
    }
    setApplying(true);
    setError("");
    try {
      await onApply(next);
      update((old) =>
        old.map((e) => (selected.some((s) => s.id === e.id) ? { ...e, status: "applied" } : e)),
      );
      setReview([]);
      void message.success(
        t(
          combined
            ? "销售价及供应商报价已保存，请继续比价及选商。"
            : "已带入表单，尚未保存；请核对后保存或确认。",
        ),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setApplying(false);
    }
  }
  const selected = entries.filter((e) => review.includes(e.id) && e.status === "ready");
  return (
    <ExcelTools
      title={combined ? translateUiText("使用 Excel 一并确认销售价及供应商报价（选用）") : undefined}
    >
      <Button
        icon={<DownloadOutlined />}
        loading={downloading}
        disabled={disabled || busy}
        onClick={() => void download()}
      >
        {t("下载本步骤 Excel")}
      </Button>
      <p className="muted">
        {t(
          combined
            ? "在同一张订购表填写卖价、左侧销售确认资料及右侧供应商报价；两部分必填，核对后一起保存并进入第3步。"
            : batch
              ? "使用原订购表右侧黄色供应商报价格；需求及已确认价格为灰色只读。每格一家，多家报价可填写后续订购表。"
              : "可直接使用下方表单；也可下载目前内容，填写后带回本步骤。签回及确认仍在系统完成。",
        )}
      </p>
      <ExcelDropzone
        compact
        accept=".xlsx"
        multiple={batch}
        busy={busy}
        disabled={disabled || downloading}
        onFile={enqueue}
        buttonText="上传填写结果"
        hint="请使用本步骤下载的 .xlsx，文件不可超过5MB。"
      />
      {busy && (
        <div className="inquiry-excel-processing" role="status" aria-live="polite">
          <strong>
            {t("正在处理：")}
            {entries.find((e) => e.status === "loading")?.name}
          </strong>
          <span>{t("文件已收到，请稍候；读取完成后即可预览并确认带入。")}</span>
        </div>
      )}
      {batch && (
        <p className="muted">
          {t(
            "可分次上传并逐份核对带入；同一报价更新，新供应商追加。未填来源不带入，删除报价请在下方列表操作后保存。",
          )}
        </p>
      )}
      {error && <Alert type="error" showIcon role="alert" message={t(error)} />}
      {!!entries.length && (
        <Table
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={entries}
          scroll={{ x: 500 }}
          columns={[
            { title: t("上传文件"), dataIndex: "name" },
            {
              title: t("状态"),
              render: (_, e) => (
                <>
                  {t(
                    {
                      queued: "等待读取",
                      loading: "正在读取",
                      ready: "待核对",
                      error: "读取失败",
                      applied: "已带入",
                    }[e.status],
                  )}
                  {e.error && <Alert type="error" message={t(e.error)} />}
                </>
              ),
            },
            {
              title: t("操作"),
              render: (_, e) => (
                <Space>
                  {e.status === "ready" && (
                    <Button disabled={busy || disabled} onClick={() => setReview([e.id])}>
                      {t("核对并带入")}
                    </Button>
                  )}
                  <Button
                    disabled={busy || disabled}
                    onClick={() => {
                      update((old) => old.filter((row) => row.id !== e.id));
                      setReview([]);
                    }}
                  >
                    {t("移除")}
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      )}
      {batch && entries.some((e) => e.status === "ready") && (
        <Button
          disabled={busy || disabled || entries.some((e) => e.status === "error")}
          onClick={() => setReview(entries.filter((e) => e.status === "ready").map((e) => e.id))}
        >
          {t("核对已上传结果并带入")}
        </Button>
      )}
      <Modal
        title={t("核对 Excel 带入内容")}
        open={selected.length > 0}
        width={850}
        onCancel={() => {
          if (!applying) setReview([]);
        }}
        onOk={() => void apply()}
        okText={t(combined ? "确认保存前两步并进入选商" : "带入本步骤表单")}
        okButtonProps={{ disabled: busy || disabled, loading: applying }}
        cancelButtonProps={{ disabled: applying }}
        closable={!applying}
        maskClosable={!applying}
        cancelText={t("取消")}
      >
        <Alert
          type="info"
          showIcon
          message={t(
            combined
              ? "请核对销售价及全部供应商报价。确认后一起保存前两步并进入选商；将取代本项未保存的页面编辑，仍可返回修改。"
              : batch
                ? "可分次上传并逐份核对带入；同一报价更新，新供应商追加。未填来源不带入，删除报价请在下方列表操作后保存。"
                : "本步骤表单目前未保存的输入会被取代。带入后请核对，再使用原有保存草稿或确认按钮；不会自动签认。",
          )}
        />
        <Table
          size="small"
          pagination={{ pageSize: 8 }}
          scroll={{ x: 650 }}
          rowKey="key"
          dataSource={selected.flatMap((e) =>
            e.data!.preview.map((row, i) => ({ ...row, key: `${e.id}-${i}`, filename: e.name })),
          )}
          columns={[
            { title: t("上传文件"), dataIndex: "filename" },
            { title: t("工作表"), dataIndex: "sheet" },
            { title: t("行"), dataIndex: "row" },
            { title: t("填写内容"), dataIndex: "values" },
          ]}
        />
      </Modal>
    </ExcelTools>
  );
}
