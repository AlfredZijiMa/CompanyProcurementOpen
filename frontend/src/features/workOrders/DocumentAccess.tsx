import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { lazy, Suspense, useRef, useState } from "react";
import { Alert, Drawer, Space, Spin } from "antd";
import { FileTextOutlined, PrinterOutlined } from "@ant-design/icons";
import { printDocumentPreview } from "./printDocumentPreview";
import { Button } from "../../components/ActionButton";
import { documentUrl } from "./documentNavigation";
const DocumentPreview = lazy(() => import("./DocumentPreview"));

/** Reading never navigates away from or remounts the current editable form. */
export default function DocumentAccess({ id }: { id: string }) {
  const translateUi = useTranslation();

  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false),
    [printing, setPrinting] = useState(false),
    [printError, setPrintError] = useState(false);
  const preview = useRef<HTMLDivElement>(null);
  async function print() {
    const content = preview.current?.querySelector<HTMLElement>(".work-document-preview");
    if (!content || !ready || printing) return;
    setPrinting(true);
    setPrintError(false);
    try {
      await printDocumentPreview(content);
    } catch {
      setPrintError(true);
    } finally {
      setPrinting(false);
    }
  }
  const url = documentUrl(id);
  return (
    <>
      <Button
        icon={<FileTextOutlined />}
        onClick={() => {
          setReady(false);
          setPrintError(false);
          setOpen(true);
        }}
      >
        <LocalizedText text={"完整工单／打印"} />
      </Button>
      <Drawer
        className="work-document-drawer"
        title={translateUi("完整工单 · 已保存内容")}
        open={open}
        width="min(1100px, 100vw)"
        onClose={() => setOpen(false)}
        destroyOnHidden
        extra={
          <Space wrap>
            <Button href={url} target="_blank" rel="noopener noreferrer">
              <LocalizedText text={"另开页面／打印"} />
            </Button>
            <Button
              type="primary"
              icon={<PrinterOutlined />}
              disabled={!ready}
              loading={printing}
              onClick={() => void print()}
            >
              <LocalizedText text={"打印／另存PDF"} />
            </Button>
          </Space>
        }
      >
        <p className="muted">
          <LocalizedText text={"显示已保存内容；若处理页有未保存变更，请保存后重新开启展示页。"} />
        </p>
        {printError && (
          <Alert
            type="error"
            showIcon
            message={translateUi("打印暂时无法启动，请重试或另开页面打印。")}
          />
        )}
        <div ref={preview}>
          {open && (
            <Suspense fallback={<Spin />}>
              <DocumentPreview id={id} onReady={setReady} />
            </Suspense>
          )}
        </div>
      </Drawer>
    </>
  );
}
