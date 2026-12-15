import { useEffect, useRef, useState } from "react";
import { Spin, Upload } from "antd";
import { InboxOutlined, UploadOutlined } from "@ant-design/icons";
import { useTranslation } from "../../i18n/LocalizedText";

/** Shared interaction for demand imports and room stock-check uploads. */
export default function ExcelDropzone({
  busy = false,
  disabled = false,
  compact = false,
  buttonText = " 上传Excel文件",
  hint,
  onFile,
  accept = ".xls,.xlsx",
  multiple = true,
}: {
  busy?: boolean;
  disabled?: boolean;
  compact?: boolean;
  accept?: string;
  multiple?: boolean;
  buttonText?: string;
  hint: string;
  onFile: (file: File) => void;
}) {
  const t = useTranslation();
  const [active, setActive] = useState(false);
  const depth = useRef(0);
  const blocked = busy || disabled;
  function clear() {
    depth.current = 0;
    setActive(false);
  }
  useEffect(() => {
    if (blocked) clear();
  }, [blocked]);
  useEffect(() => {
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("dragend", clear);
      window.removeEventListener("drop", clear);
      window.removeEventListener("blur", clear);
    };
  }, []);
  return (
    <div
      className={`inquiry-excel-drag-target${compact ? " excel-dropzone-compact" : ""}${active && !blocked ? " inquiry-excel-drag-active" : ""}`}
      aria-busy={busy}
      onDragEnter={(e) => {
        if (!blocked && Array.from(e.dataTransfer.types).includes("Files")) {
          e.preventDefault();
          depth.current++;
          setActive(true);
        }
      }}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types).includes("Files")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = blocked ? "none" : "copy";
        }
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setActive(false);
      }}
      onDropCapture={clear}
    >
      <Upload.Dragger
        className={`inquiry-excel-dropzone${busy ? " inquiry-excel-dropzone-loading" : ""}`}
        disabled={blocked}
        multiple={multiple}
        accept={accept}
        showUploadList={false}
        beforeUpload={(file) => {
          onFile(file);
          return Upload.LIST_IGNORE;
        }}
      >
        <p className="ant-upload-drag-icon">
          {busy ? <Spin size="large" /> : <InboxOutlined aria-hidden="true" />}
        </p>
        <span className="inquiry-excel-upload-button">
          {busy ? (
            t("正在上传并读取Excel…")
          ) : (
            <>
              <UploadOutlined aria-hidden="true" />
              {t(active ? "松开即可上传Excel" : buttonText)}
            </>
          )}
        </span>
        <p className="ant-upload-text" aria-live="polite">
          {t(
            busy
              ? "文件已收到，请稍候；读取完成后即可预览并确认带入。"
              : active
                ? "已进入上传区域，松开鼠标即可开始读取文件。"
                : multiple
                  ? "或将多份Excel拖放到此区域"
                  : "或将Excel拖放到此区域",
          )}
        </p>
        <p className="ant-upload-hint">{t(hint)}</p>
      </Upload.Dragger>
    </div>
  );
}
