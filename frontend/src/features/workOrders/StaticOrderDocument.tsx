import { translateUiText } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button } from "../../components/ActionButton";
import { useRef } from "react";
import { Alert, Space } from "antd";
import { DownloadOutlined, PrinterOutlined } from "@ant-design/icons";
import type { ReactNode } from "react";
import type { Order } from "./domain";
import { documentTitle } from "./documentNavigation";
import { useLanguage } from "../../i18n/LanguageProvider";
import { PageHeader } from "../../components/PageHeader";

/** Saved, authorized data only. Never mount task forms or mutation controls here. */
export default function StaticOrderDocument({ order, children }: { order: Order; children: ReactNode }) {
  const translateUi = useTranslation();
  const { language } = useLanguage();

  const paper = useRef<HTMLDivElement>(null);
  function download() {
    if (order.data.flow_kind === "STEP1_INQUIRY") {
      window.location.assign(`/api/v1/work-inquiries/${order.id}/archive.html`);
      return;
    }
    if (!paper.current) return;
    const clone = paper.current.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll('button,input,select,textarea,[role="button"]')
      .forEach((node) => node.remove());
    const css = Array.from(document.styleSheets)
      .flatMap((sheet) => {
        try {
          return Array.from(sheet.cssRules).map((rule) => rule.cssText);
        } catch {
          return [];
        }
      })
      .join("\n");
    const title = documentTitle(order.lines);
    const escape = (s: string) =>
      s.replace(
        /[&<>"']/g,
        (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
      );
    const html = `<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(translateUi(title))} · ${escape(order.number)}</title><style>${css.replace(/<\/style/gi, "<\\/style")}</style><body class="static-order-export document-layout"><main class="document-main"><p>${escape(translateUi("已保存工單 · 第 {version} 版；未保存輸入不包含於本表。", { version: order.version }))}</p>${clone.outerHTML}</main></body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = translateUiText("{value0}-完整申請表-v{value1}.html", {
      value0: order.number,
      value1: order.version,
    });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="static-order-document">
      <div className="v1-no-print">
        <PageHeader
          title={documentTitle(order.lines)}
          subtitle={translateUiText("{value0} · 已保存版本 {value1}", {
            value0: order.number,
            value1: order.version,
          })}
          actions={
            <Space wrap>
              <Button icon={<DownloadOutlined />} onClick={download}>
                <LocalizedText text={"汇出完整申请表"} />
              </Button>
              <Button type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>
                <LocalizedText text={"打印／另存PDF"} />
              </Button>
            </Space>
          }
        />
        <Alert
          className="section-card"
          type="info"
          showIcon
          message={translateUi("唯读展示：本页仅供查阅、打印及汇出，不会认领或提交工单。")}
          description={translateUi("显示已保存内容；若处理页有未保存变更，请保存后重新开启展示页。")}
        />
      </div>
      <div ref={paper} className="static-order-paper">
        {children}
      </div>
    </div>
  );
}
