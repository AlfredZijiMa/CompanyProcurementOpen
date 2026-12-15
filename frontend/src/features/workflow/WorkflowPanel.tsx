import { DetailsCollapse } from "../../components/DetailsDisclosure";
import OperationDateInput from "../../components/OperationDateInput";
import { translateUiText } from "../../i18n/LocalizedText";
import { stoneUnitOptions } from "../workOrders/quantity";
import { formatStoneQuantity } from "../workOrders/quantity";
import { formatDate, formatDateTime } from "../../utils/dateFormat";
import Input from "../../components/DateInput";
import { stoneQuantityPrecision } from "../workOrders/quantity";
import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button, actionConfirmation } from "../../components/ActionButton";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  App,
  Card,
  Col,
  Descriptions,
  Empty,
  Form,
  Grid,
  InputNumber,
  Row,
  Select,
  Space,
  Steps,
  Table,
  Tabs,
  Timeline,
  Upload,
} from "antd";
import { LocalizedTag as Tag } from "../../i18n/LocalizedText";
import { CheckCircleOutlined, FileTextOutlined, UploadOutlined } from "@ant-design/icons";
import { useSearchParams } from "react-router-dom";
import { workflowApi } from "../../api/resources";
import { errorMessage } from "../../api/client";
import { useLoad } from "../../hooks/useLoad";
import { useAuth } from "../auth/AuthProvider";
import { categories } from "../../constants/domain";
import { purposes, stages, actionLabels } from "./domain";
import { blockedStages, stageContext, workflowPath } from "./workOrders";
import type { WorkflowItem, WorkflowSnapshot } from "./types";
import type { Category, Supplier } from "../../types";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges";
import { confirmationValue } from "../../components/confirmationValue";
import { Phase1Records } from "./Phase1Records";

type Option = { value: string | number; label: string };
type Field = {
  name: string;
  label: string;
  kind?: "number" | "date" | "textarea" | "select";
  options?: Option[];
  optional?: boolean;
  help?: string;
  min?: number;
  max?: number;
};
type Action = { key: string; label: string; permission: string; fields: Field[] };
const yesNo: Option[] = [
  { value: "yes", label: "是" },
  { value: "no", label: "否" },
];
const today = () => new Date().toLocaleDateString("sv-SE");
const note: Field = { name: "remarks", label: "確認說明／簽署人及參考資料", kind: "textarea" };

function actions(item: WorkflowItem, snapshot: WorkflowSnapshot, suppliers: Supplier[]): Action[] {
  const document = (name: string, purpose: string, label?: string): Field => ({
    name,
    label: label || purposes[purpose],
    kind: "select",
    options: snapshot.attachments
      .filter((a) => a.purpose === purpose)
      .map((a) => ({ value: a.id, label: a.original_name })),
    help: translateUiText("先在「支持文件」上傳對應種類，再回到此處選取。"),
  });
  const quotes: Option[] = item.quotations.map((q) => ({
    value: q.id,
    label: `${q.supplier} · ${q.currency} ${q.unit_price}／${item.unit}`,
  }));
  if (snapshot.workflow_mode === "PHASE1") {
    const batches = (item.arrivals || []).map((b) => ({
      value: b.id,
      label: translateUiText("批次 #{value0} · {value1} · {value2} {value3}", {
        value0: b.id,
        value1: formatDate(b.arrival_date),
        value2: formatStoneQuantity(b.quantity),
        value3: item.unit,
      }),
    }));
    const batch: Field = {
      name: "batch_id",
      label: translateUiText("到貨批次"),
      kind: "select",
      options: batches,
    };
    const unselectedBatch: Field = {
      ...batch,
      options: batches.filter((b) => !item.arrivals?.find((a) => a.id === b.value)?.selections.length),
    };
    const returnableBatch: Field = {
      ...batch,
      options: batches.filter((b) => {
        const a = item.arrivals?.find((a) => a.id === b.value);
        return (
          a &&
          a.selections.length &&
          a.returns.reduce((n, r) => n + Number(r.quantity), 0) <
            Number(a.quantity) - Number(a.selections[0].quantity_used)
        );
      }),
    };
    const invoices: Field = {
      name: "invoice_id",
      label: translateUiText("發票"),
      kind: "select",
      options: (item.invoices || [])
        .filter((i) => !i.review.verified_at)
        .map((i) => ({
          value: i.id,
          label: `${i.number} · ${formatStoneQuantity(i.review.quantity)} ${item.unit} · ${i.currency} ${i.amount}`,
        })),
    };
    if (item.flow.stage === "FINAL_DOCUMENT")
      return [
        {
          key: "submit_final",
          label: translateUiText("提交文件 B 終審"),
          permission: "procurement.write",
          fields: [document("evidence_attachment_id", "FINAL_ORDER", "文件 B：正式訂購單"), note],
        },
      ];
    if (["ARRIVAL", "RECEIVING"].includes(item.flow.stage)) {
      const received = (item.arrivals || []).reduce((n, b) => n + Number(b.quantity), 0);
      const result: Action[] =
        received < Number(item.quantity)
          ? [
              {
                key: "arrival",
                label: translateUiText("新增到貨批次"),
                permission: "inventory.write",
                fields: [
                  { name: "arrival_date", label: translateUiText("到廠日期"), kind: "date" },
                  {
                    name: "quantity",
                    label: translateUiText("本批到貨量（{value0}）", { value0: item.unit }),
                    kind: "number",
                    min: 0.0001,
                    max: Number(item.quantity) - received,
                    help: translateUiText("已到 {value0}，待到 {value1}；每批獨立保存。", {
                      value0: received,
                      value1: Number(item.quantity) - received,
                    }),
                  },
                  {
                    name: "delivery_mode",
                    label: translateUiText("送廠方式"),
                    kind: "select",
                    options: [
                      { value: "CUSTOMS", label: translateUiText("報關上廠") },
                      ...(item.category === "GEMSTONE"
                        ? [{ value: "DIRECT", label: translateUiText("供應商直接送廠") }]
                        : []),
                      ...(item.category === "CRYSTAL"
                        ? [{ value: "LOCAL", label: translateUiText("本地送廠") }]
                        : []),
                    ],
                  },
                  {
                    name: "identification",
                    label:
                      item.category === "DIAMOND"
                        ? translateUiText("D 號碼")
                        : item.category === "GEMSTONE"
                          ? translateUiText("G 號碼")
                          : translateUiText("識別號碼（待確認）"),
                    optional: !["DIAMOND", "GEMSTONE"].includes(item.category),
                  },
                  { name: "transport_reference", label: translateUiText("運送／報關參考") },
                  document("evidence_attachment_id", "TRANSPORT"),
                  { ...note, optional: true },
                ],
              },
            ]
          : [];
      if (batches.length)
        result.push(
          {
            key: "selection",
            label: translateUiText("記錄批次選石"),
            permission: "inventory.write",
            fields: [
              unselectedBatch,
              { name: "quantity_used", label: translateUiText("本批選用量"), kind: "number" },
              document("evidence_attachment_id", "SUPPORT", "品質檢查證據"),
              note,
            ],
          },
          {
            key: "return",
            label: translateUiText("記錄批次退貨"),
            permission: "inventory.write",
            fields: [
              returnableBatch,
              { name: "quantity", label: translateUiText("本次退貨量"), kind: "number", min: 0.0001 },
              { name: "return_date", label: translateUiText("退貨日期"), kind: "date" },
              document("evidence_attachment_id", "RETURN"),
              note,
            ],
          },
          {
            key: "adjust_usage",
            label: translateUiText("授權留用差異調整"),
            permission: "usage.adjust",
            fields: [
              {
                name: "quantity_delta",
                label: translateUiText("調整量（可為負數）"),
                kind: "number",
                min: -999999999,
                help: translateUiText("以獨立事件保留原因與證據；正式損耗規則待確認。"),
              },
              document("evidence_attachment_id", "SUPPORT"),
              note,
            ],
          },
          {
            key: "settle_usage",
            label: translateUiText("確認留用量並等待發票"),
            permission: "inventory.write",
            fields: [
              {
                name: "supplier_notification",
                label: translateUiText("外部通知方式／時間及供應商確認記錄"),
                kind: "textarea",
                help: translateUiText("候選留用量 {value0} {value1}。所有批次需到齊、選石及退貨完成。", {
                  value0: item.candidate_usage,
                  value1: item.unit,
                }),
              },
              { ...note, optional: true },
            ],
          },
        );
      return result;
    }
    if (item.flow.stage === "INVOICE")
      return [
        {
          key: "invoice_upload",
          label: translateUiText("登錄收到的發票"),
          permission: "invoices.upload",
          fields: [
            { name: "number", label: translateUiText("發票號碼") },
            { name: "invoice_date", label: translateUiText("發票日期"), kind: "date" },
            {
              name: "quantity",
              label: translateUiText("本張發票数量"),
              kind: "number",
              min: 0.0001,
              help: translateUiText("已核對留用量 {value0} {value1}", {
                value0: formatStoneQuantity(item.settlement?.quantity),
                value1: item.unit,
              }),
            },
            {
              name: "amount",
              label: translateUiText("金額（{value0}）", { value0: item.purchase?.currency }),
              kind: "number",
            },
            document("invoice_attachment_id", "INVOICE"),
            { ...note, optional: true },
          ],
        },
        {
          key: "invoice_file",
          label: translateUiText("補充發票附件"),
          permission: "invoices.upload",
          fields: [invoices, document("invoice_attachment_id", "INVOICE"), { ...note, optional: true }],
        },
        {
          key: "invoice_verify",
          label: translateUiText("工廠核對此張發票"),
          permission: "invoices.verify",
          fields: [invoices, note],
        },
        {
          key: "finish_invoices",
          label: translateUiText("完成工廠核對，交香港確認"),
          permission: "invoices.verify",
          fields: [note],
        },
      ];
    if (item.flow.stage === "HK_REVIEW")
      return [
        {
          key: "hk_confirm",
          label: translateUiText("確認現場核對並關單"),
          permission: "hk.confirm",
          fields: [
            {
              name: "result",
              label: translateUiText("線下核對結果"),
              kind: "select",
              options: [{ value: "CONFIRMED", label: translateUiText("已到廠核對，資料一致") }],
              help: translateUiText("只關閉採購流程；文件線下交財務。"),
            },
            note,
          ],
        },
      ];
  }
  switch (item.flow.stage) {
    case "INVENTORY":
      return [
        {
          key: "inventory",
          label: translateUiText("記錄庫存確認"),
          permission: "inventory.check",
          fields: [
            {
              name: "location_id",
              label: translateUiText("庫存位置"),
              kind: "select",
              options: snapshot.locations.map((l) => ({ value: l.id, label: l.name })),
            },
            {
              name: "stock_exists",
              label: translateUiText("有符合生產要求的庫存石"),
              kind: "select",
              options: yesNo,
            },
            {
              name: "alternative_usable",
              label: translateUiText("有相近尺碼／級別可改存貨"),
              kind: "select",
              options: yesNo,
            },
            {
              ...note,
              optional: true,
              help: translateUiText(
                "以目前登入帳戶及時間記錄確認人員；提交後保留原始結果，更正方式待確認。",
              ),
            },
          ],
        },
        {
          key: "route",
          label: translateUiText("完成查庫並分流"),
          permission: "inventory.write",
          fields: [
            {
              name: "route",
              label: translateUiText("處理路徑"),
              kind: "select",
              options: [
                {
                  value: "STOCK",
                  label:
                    snapshot.workflow_mode === "PHASE1"
                      ? translateUiText("有適用庫存：待出倉確認")
                      : translateUiText("有適用庫存：轉入生產"),
                },
                { value: "EXTERNAL", label: translateUiText("無適用庫存：外部申購") },
                ...(item.category === "CRYSTAL"
                  ? [{ value: "FACTORY_CART", label: translateUiText("晶石：下單寶石廠找料車") }]
                  : []),
              ],
              help: translateUiText("必須先完成四地確認；有適用庫存時使用庫存。"),
            },
            ...(item.category === "CRYSTAL"
              ? [
                  {
                    name: "factory_check",
                    label: translateUiText("寶石廠有料／料車查找結果"),
                    kind: "textarea" as const,
                    help: translateUiText("外部申購須記錄無料或找不到合適料車的結果。"),
                    optional: true,
                  },
                ]
              : []),
            note,
            ...(item.category === "CRYSTAL" && snapshot.workflow_mode === "PHASE1"
              ? [
                  {
                    name: "factory_available",
                    label: translateUiText("寶石廠有可供內部找料的原料？"),
                    kind: "select" as const,
                    options: yesNo,
                    optional: true,
                    help: translateUiText("無庫存時必填：有料走內部找料，無料走外購。"),
                  },
                ]
              : []),
            ...(item.category === "CRYSTAL"
              ? [
                  {
                    name: "factory_reference",
                    label: translateUiText("寶石廠找料車訂單參考號碼"),
                    optional: true,
                    help: translateUiText("下單找料車時必填。"),
                  },
                ]
              : []),
          ],
        },
      ];
    case "SIGNOFF":
      return [
        {
          key: "signoff",
          label: translateUiText("簽署石房訂購單"),
          permission: "inventory.check",
          fields: [
            {
              name: "location_id",
              label: translateUiText("簽署石房"),
              kind: "select",
              options: snapshot.locations
                .filter((l) => item.required_signature_sites.includes(l.code))
                .map((l) => ({ value: l.id, label: l.name })),
              help:
                snapshot.workflow_mode === "PHASE1"
                  ? translateUiText("按本工單凍結的簽名矩陣完成待簽石房。")
                  : item.category === "CRYSTAL"
                    ? translateUiText("須寶石廠、嵐楓、璞雲三方簽署。")
                    : translateUiText("須嵐楓及璞雲兩方簽署。"),
            },
            document("evidence_attachment_id", "SIGNATURE"),
            note,
          ],
        },
      ];
    case "HANDOFF":
      return [
        {
          key: "receive",
          label: translateUiText("採購接收訂購單"),
          permission: "procurement.write",
          fields: [note],
        },
      ];
    case "INTERNAL_REVIEW":
      return [
        {
          key: "factory_cart",
          label: translateUiText("確認寶石廠料車結果"),
          permission: "inventory.check",
          fields: [
            {
              name: "outcome",
              label: translateUiText("尋料結果"),
              kind: "select",
              options: [
                { value: "FULFILLED", label: translateUiText("完整料車到廠：交石房選石") },
                { value: "UNAVAILABLE", label: translateUiText("無合適料車：轉外購簽署") },
              ],
            },
            {
              name: "factory_reference",
              label: translateUiText("寶石廠訂單參考號碼"),
              optional: !!item.factory_cart,
            },
            {
              name: "quantity",
              label: translateUiText("料車到廠數量（{value0}）", { value0: item.unit }),
              kind: "number",
              optional: true,
              help: translateUiText("完整到廠須符合全部需求數量；無合適料車時可留空。"),
            },
            document("evidence_attachment_id", "SUPPORT", "料車交付／尋料結果文件"),
            note,
          ],
        },
      ];
    case "FACTORY_SELECTION":
      return [
        {
          key: "factory_selection",
          label:
            snapshot.workflow_mode === "PHASE1"
              ? translateUiText("記錄料車品質選石")
              : translateUiText("確認料車選石與生產交付"),
          permission: "inventory.write",
          fields: [
            {
              name: "quantity_used",
              label: translateUiText("實際使用數量（{value0}）", { value0: item.unit }),
              kind: "number",
              max: Number(item.factory_cart?.fulfilled_quantity),
              help:
                snapshot.workflow_mode === "PHASE1"
                  ? translateUiText("先保留品質及使用量，內部完成／結算方式待工廠確認。")
                  : translateUiText(
                      "石房按品質選石；全部使用可完成交付，有餘石則等待內部退石及結算規則確認。",
                    ),
            },
            document("evidence_attachment_id", "SUPPORT", "料車選石／生產交付文件"),
            note,
          ],
        },
      ];
    case "QUOTATION":
      return [
        {
          key: "quote",
          label: translateUiText("新增微信報價"),
          permission: "procurement.write",
          fields: [
            {
              name: "supplier_id",
              label: translateUiText("供應商"),
              kind: "select",
              options: suppliers.map((s) => ({ value: s.id, label: s.name })),
              help:
                snapshot.workflow_mode === "PHASE1"
                  ? translateUiText("每次錄入是獨立報價；同一供應商的歷史報價保留。")
                  : translateUiText("同一供應商再次填寫會修正報價；舊值與證據保存在操作歷程。"),
            },
            { name: "quotation_date", label: translateUiText("詢價日期"), kind: "date" },
            {
              name: "channel",
              label: translateUiText("詢價方式"),
              kind: "select",
              options: [
                { value: "WECHAT_CALL", label: translateUiText("微信電話") },
                { value: "WECHAT_MESSAGE", label: translateUiText("微信信息") },
              ],
            },
            {
              name: "currency",
              label: translateUiText("比較幣別"),
              kind: "select",
              options: ["HKD", "CNY", "USD"].map((v) => ({ value: v, label: v })),
              help: translateUiText("同一項石料的比較報價須使用相同幣別。"),
            },
            {
              name: "unit_price",
              label: translateUiText("買價／{value0}", { value0: item.unit }),
              kind: "number",
            },
            document("evidence_attachment_id", "WECHAT"),
            note,
          ],
        },
        {
          key: "submit",
          label: translateUiText("送老闆預審"),
          permission: "procurement.write",
          fields: [
            {
              name: "quotation_id",
              label: translateUiText("選擇供應商報價"),
              kind: "select",
              options: quotes,
              help: translateUiText("可保存多家報價；最低家數待工廠確認，請記錄選商理由。"),
            },
            {
              name: "selling_price",
              label: translateUiText("銷售賣價／{value0}", { value0: item.unit }),
              kind: "number",
            },
            {
              name: "selling_currency",
              label: translateUiText("賣價幣別"),
              kind: "select",
              options: ["HKD", "CNY", "USD"].map((value) => ({ value, label: value })),
              help: translateUiText("可與買價幣別不同；系統不作匯率換算或毛利計算。"),
            },
            { name: "sales_contact", label: translateUiText("提供賣價的銷售同事") },
            {
              name: "comparison",
              label: translateUiText("比價結果、選商理由／補正說明"),
              kind: "textarea",
            },
            document("approval_attachment_id", "APPROVAL"),
          ],
        },
        {
          key: "sales",
          label: translateUiText("提供銷售賣價"),
          permission: "sales.write",
          fields: [
            {
              name: "selling_price",
              label: translateUiText("銷售賣價／{value0}", { value0: item.unit }),
              kind: "number",
            },
            {
              name: "selling_currency",
              label: translateUiText("賣價幣別"),
              kind: "select",
              options: ["HKD", "CNY", "USD"].map((value) => ({ value, label: value })),
            },
            {
              ...note,
              help: translateUiText("以目前登入帳戶記錄提供賣價的銷售同事；賣價及說明會保留操作歷程。"),
            },
          ],
        },
      ];
    case "BOSS_APPROVAL":
    case "HK_APPROVAL":
      return [
        {
          key: "approve",
          label:
            item.flow.stage === "BOSS_APPROVAL"
              ? translateUiText("登錄老闆預審")
              : translateUiText("登錄香港最終審批"),
          permission: item.flow.stage === "BOSS_APPROVAL" ? "approvals.boss" : "approvals.hk",
          fields: [
            {
              name: "decision",
              label: translateUiText("審批決定"),
              kind: "select",
              options: [
                { value: "APPROVED", label: translateUiText("通過") },
                { value: "RETURNED", label: translateUiText("不通過／退回（阻擋，流程暫停）") },
              ],
            },
            // The final approval requires the returned signed order. A returned decision uses pre-approval evidence.
            {
              name: "evidence_attachment_id",
              label: translateUiText("審批證據／簽署訂購單"),
              kind: "select",
              options: snapshot.attachments
                .filter((a) =>
                  ["APPROVAL", ...(item.flow.stage === "HK_APPROVAL" ? ["FINAL_ORDER"] : [])].includes(
                    a.purpose,
                  ),
                )
                .map((a) => ({ value: a.id, label: `${purposes[a.purpose]} · ${a.original_name}` })),
              help:
                item.flow.stage === "HK_APPROVAL"
                  ? translateUiText(
                      "通過須選「最終簽署訂購單」，記錄審批主管簽署及收回資料；退回選預審資料。",
                    )
                  : translateUiText("保留老闆預審的支持資料；登入人員是登錄人。"),
            },
            note,
          ],
        },
      ];
    case "PURCHASE":
      return [
        {
          key: "purchase",
          label: translateUiText("建立正式採購單"),
          permission: "procurement.write",
          fields: [
            {
              name: "procurement_origin",
              label: translateUiText("採購來源地"),
              kind: "select",
              options: [
                { value: "MAINLAND", label: translateUiText("大陸") },
                { value: "HK", label: translateUiText("香港") },
                { value: "OVERSEAS", label: translateUiText("其他海外") },
                { value: "UNSPECIFIED", label: translateUiText("未確認") },
              ],
              help: translateUiText("大陸晶石顯示 SOP 的 30–60 天作業參考。"),
            },
            {
              ...note,
              optional: true,
              help: translateUiText("依最終審批的供應商、幣別、數量及買價建立採購單。"),
            },
          ],
        },
      ];
    case "ARRIVAL":
      return [
        {
          key: "arrival",
          label: translateUiText("確認到廠"),
          permission: "inventory.write",
          fields: [
            { name: "arrival_date", label: translateUiText("到廠日期"), kind: "date" },
            {
              name: "quantity",
              label: translateUiText("核對到廠數量"),
              kind: "number",
              min: 0.0001,
              help: translateUiText("訂購 {value0} {value1}；此版本支援一次完整到廠。", {
                value0: formatStoneQuantity(item.quantity),
                value1: item.unit,
              }),
            },
            {
              name: "delivery_mode",
              label: translateUiText("運送形式"),
              kind: "select",
              options: [
                { value: "CUSTOMS", label: translateUiText("報關上廠") },
                ...(item.category === "GEMSTONE"
                  ? [{ value: "DIRECT", label: translateUiText("供應商直接送廠（仍須 G 號碼）") }]
                  : []),
                ...(item.category === "CRYSTAL"
                  ? [{ value: "LOCAL", label: translateUiText("大陸本地送廠") }]
                  : []),
              ],
            },
            {
              name: "identification",
              label:
                item.category === "GEMSTONE"
                  ? translateUiText("G 號碼")
                  : item.category === "DIAMOND"
                    ? translateUiText("D 號碼")
                    : translateUiText("識別號碼（正式規則待確認）"),
              optional: !["GEMSTONE", "DIAMOND"].includes(item.category),
            },
            { name: "transport_reference", label: translateUiText("運送／報關文件參考號碼") },
            { ...note, optional: true },
          ],
        },
      ];
    case "SELECTION":
      return [
        {
          key: "selection",
          label: translateUiText("完成選石並記錄退石"),
          permission: "inventory.write",
          fields: [
            {
              name: "quantity_used",
              label: translateUiText("實際使用數量（{value0}）", { value0: item.unit }),
              kind: "number",
              max: Number(item.arrival?.quantity),
              help: translateUiText(
                "未用量自動計算；有未用石時須填退石日期及記錄。選石通常約 30–60 天。",
              ),
            },
            { name: "return_date", label: translateUiText("退石日期"), kind: "date", optional: true },
            { name: "return_reference", label: translateUiText("退石運送／交接記錄"), optional: true },
            {
              name: "supplier_notification",
              label: translateUiText("通知供應商按用量開票的記錄"),
              kind: "textarea",
            },
            { ...note, optional: true },
          ],
        },
      ];
    case "INVOICE":
      return [
        {
          key: "invoice",
          label: translateUiText("核對並登錄發票"),
          permission: "finance.write",
          fields: [
            { name: "number", label: translateUiText("供應商發票號碼") },
            { name: "invoice_date", label: translateUiText("發票日期"), kind: "date" },
            {
              name: "amount",
              label: translateUiText("發票金額（{value0}）", { value0: item.purchase?.currency }),
              kind: "number",
              help: translateUiText("系統核對實際用量 × 已審批買價，金額四捨五入至兩位小數。"),
            },
            {
              name: "supplier_return_confirmation",
              label: translateUiText("供應商收到退石的確認記錄"),
              optional: item.returns.length === 0,
            },
            document("invoice_attachment_id", "INVOICE"),
          ],
        },
      ];
    case "ARCHIVE":
      return [
        {
          key: "prepare_archive",
          label: translateUiText("香港整理並交接資料"),
          permission: "documents.prepare",
          fields: [
            document("warehouse_receipt_attachment_id", "WAREHOUSE"),
            document("final_order_attachment_id", "FINAL_ORDER"),
            { name: "hk_prepared_by", label: translateUiText("香港上廠整理資料人員") },
            { ...note, optional: true },
          ],
        },
        ...(item.finance_package
          ? [
              {
                key: "archive",
                label: translateUiText("確認財務歸檔"),
                permission: "finance.write",
                fields: [
                  { name: "finance_reference", label: translateUiText("辦公大樓財務歸檔參考號碼") },
                  { ...note, optional: true },
                ],
              },
            ]
          : []),
      ];
    default:
      return [];
  }
}

function ActionForm({
  action,
  item,
  requestId,
  requestVersion,
  onSaved,
  onDirty,
}: {
  action: Action;
  item: WorkflowItem;
  requestId: string;
  requestVersion: number;
  onSaved: (data: WorkflowSnapshot) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const translateUi = useTranslation();

  const [form] = Form.useForm();
  const selectedBatch = Form.useWatch("batch_id", form);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState<{ name: string; label: string }[]>([]);
  const summary = useRef<HTMLDivElement>(null);
  const { message, modal } = App.useApp();
  const locationOptions = action.fields.find((field) => field.name === "location_id")?.options;
  const assignedLocation = locationOptions?.length === 1 ? locationOptions[0].value : undefined;
  useEffect(() => {
    if (assignedLocation !== undefined) form.setFieldValue("location_id", assignedLocation);
  }, [assignedLocation, form]);
  useEffect(() => {
    if (error || invalid.length) summary.current?.focus();
  }, [error, invalid]);
  async function submit(values: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setInvalid([]);
    try {
      const confirmed = await new Promise<boolean>((resolve) =>
        modal.confirm(
          actionConfirmation({
            title: translateUiText("確認：{value0}", { value0: action.label }),
            okText: translateUi("确认提交"),
            cancelText: translateUi("返回编辑"),
            width: 640,
            content: (
              <>
                <p>
                  {item.description} · {stages[item.flow.stage]}
                  <LocalizedText text={"。确认后将记录操作人员、时间并可能推进流程。"} />
                </p>
                <Descriptions
                  column={1}
                  items={action.fields.map((field) => ({
                    key: field.name,
                    label: field.label,
                    children: confirmationValue(values[field.name], field.options),
                  }))}
                />
              </>
            ),
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
          }),
        ),
      );
      if (!confirmed) return;
      const input =
        action.key === "inventory"
          ? {
              ...values,
              stock_exists: values.stock_exists === "yes",
              alternative_usable: values.alternative_usable === "yes",
            }
          : {
              ...values,
              ...(values.factory_available
                ? { factory_available: values.factory_available === "yes" }
                : {}),
            };
      const data = await workflowApi.action(requestId, item.item_id, {
        ...input,
        action: action.key,
        version: item.flow.version,
        request_version: requestVersion,
      });
      onDirty(false);
      onSaved(data);
      form.resetFields();
      void message.success({
        key: "workflow-save",
        content: translateUiText("{value0}：記錄已保存", { value0: action.label }),
      });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Form
      name={`workflow-${item.item_id}-${action.key}`}
      form={form}
      layout="vertical"
      disabled={busy}
      onValuesChange={(changed) => {
        onDirty(true);
        if (action.key === "inventory" && "location_id" in changed) {
          const check = item.checks.find((row) => row.location_id === changed.location_id);
          form.setFieldsValue({
            stock_exists: check?.stock_exists ? "yes" : "no",
            alternative_usable: check?.alternative_usable ? "yes" : "no",
            remarks: check?.remarks || "",
          });
        }
        if (action.key === "quote" && "supplier_id" in changed) {
          const quote = item.quotations.find((row) => row.supplier_id === changed.supplier_id);
          form.setFieldsValue({
            unit_price: quote?.unit_price,
            quotation_date: quote?.quotation_date || today(),
            currency: quote?.currency || item.quotations[0]?.currency || "HKD",
            channel: quote?.notes.startsWith("WECHAT_CALL:") ? "WECHAT_CALL" : "WECHAT_MESSAGE",
            evidence_attachment_id: quote?.evidence_attachment_id,
            remarks: quote?.notes.replace(/^WECHAT_(CALL|MESSAGE):\s*/, "") || "",
          });
        }
      }}
      onFinish={submit}
      scrollToFirstError
      onFinishFailed={({ errorFields }) =>
        setInvalid(
          errorFields.map((f) => ({
            name: String(f.name[0]),
            label:
              action.fields.find((field) => field.name === f.name[0])?.label ||
              translateUiText("必填欄位"),
          })),
        )
      }
      initialValues={{
        location_id:
          action.fields.find((f) => f.name === "location_id")?.options?.length === 1
            ? action.fields.find((f) => f.name === "location_id")?.options?.[0].value
            : undefined,
        quotation_date: today(),
        arrival_date: today(),
        return_date: today(),
        invoice_date: today(),
        currency: item.quotations[0]?.currency || "HKD",
        selling_currency: item.flow.selling_currency,
        channel: "WECHAT_MESSAGE",
        stock_exists: "no",
        alternative_usable: "no",
        decision: "APPROVED",
        delivery_mode: "CUSTOMS",
        procurement_origin: "UNSPECIFIED",
        quantity:
          action.key === "arrival" && action.label === "新增到貨批次" ? undefined : item.quantity,
        selling_price: item.flow.selling_price,
        sales_contact: item.flow.sales_contact,
      }}
    >
      {(error || invalid.length > 0) && (
        <div ref={summary} tabIndex={-1} className="form-error-summary" role="alert">
          <strong>{error || translateUiText("請完成以下欄位後再提交")}</strong>
          {invalid.map((f) => (
            <div key={f.name}>
              <Button type="link" onClick={() => form.scrollToField(f.name, { focus: true })}>
                {f.label}
              </Button>
            </div>
          ))}
          {error && (
            <p>
              <LocalizedText text={"请检查填写资料及支持文件；若资料已更新，点击「刷新」。"} />
            </p>
          )}
        </div>
      )}
      <Row gutter={[20, 0]}>
        {action.fields.map((field) => (
          <Col key={field.name} xs={24} md={field.kind === "textarea" ? 24 : 12}>
            <Form.Item
              name={field.name}
              label={translateValue(field.label, translateUi)}
              extra={field.help}
              rules={[
                {
                  required: !field.optional,
                  message: translateUiText("請填寫{value0}", { value0: field.label }),
                },
              ]}
            >
              {/^(unit|.*_unit)$/.test(field.name) ? (
                <Select options={stoneUnitOptions} />
              ) : field.kind === "select" ? (
                <Select
                  options={field.options}
                  disabled={field.name === "location_id" && field.options?.length === 1}
                  showSearch
                  optionFilterProp="label"
                  placeholder={translateUi("请选择")}
                />
              ) : field.kind === "number" ? (
                <InputNumber
                  min={field.min ?? 0}
                  max={field.max ?? 9999999999}
                  precision={field.name.includes("quantity") ? stoneQuantityPrecision(item.unit) : 4}
                  stringMode
                  style={{ width: "100%" }}
                />
              ) : field.name === "arrival_date" || field.name === "return_date" ? (
                <OperationDateInput
                  references={
                    field.name === "return_date"
                      ? [
                          {
                            label: "到廠日期",
                            date:
                              item.arrivals?.find((b) => b.id === selectedBatch)?.arrival_date ||
                              item.arrival?.arrival_date,
                          },
                        ]
                      : []
                  }
                />
              ) : field.kind === "date" ? (
                <OperationDateInput
                  references={
                    field.name === "invoice_date"
                      ? [{ label: "到廠日期", date: item.arrival?.arrival_date }]
                      : []
                  }
                />
              ) : field.kind === "textarea" ? (
                <Input.TextArea rows={3} maxLength={3000} />
              ) : (
                <Input maxLength={field.name === "number" ? 100 : 200} />
              )}
            </Form.Item>
          </Col>
        ))}
      </Row>
      <Button type="primary" htmlType="submit" loading={busy}>
        {action.label}
      </Button>
    </Form>
  );
}

function ItemRecords({ item }: { item: WorkflowItem }) {
  const translateUi = useTranslation();

  const download = (id: number) => (
    <a href={`/api/v1/attachments/${id}/download`}>
      <LocalizedText text={"下载证据"} />
    </a>
  );
  return (
    <Space direction="vertical" size="large" style={{ width: "100%" }}>
      <Table
        size="small"
        rowKey="id"
        title={() => (
          <h3>
            <LocalizedText text={"石房订购单签署"} />
          </h3>
        )}
        dataSource={item.signatures}
        pagination={false}
        scroll={{ x: 480 }}
        columns={[
          { title: translateUi("石房"), dataIndex: "site" },
          { title: translateUi("签署人员"), dataIndex: "signer" },
          { title: translateUi("时间"), dataIndex: "signed_at", render: (v) => formatDateTime(v) },
          { title: translateUi("签署文件"), dataIndex: "evidence_attachment_id", render: download },
        ]}
      />
      {item.factory_cart && (
        <Alert
          type="info"
          message={translateValue(
            translateUiText("寶石廠訂單 {value0} · {value1}", {
              value0: item.factory_cart.reference,
              value1:
                {
                  REQUESTED: "尋料中",
                  FULFILLED: "已到廠，待石房選石",
                  SELECTED: "選石完成，已交付生產",
                  SETTLEMENT_PENDING: "有餘石，待內部結算確認",
                  UNAVAILABLE: "無料車，轉外購",
                }[item.factory_cart.status] || item.factory_cart.status,
            }),
            translateUi,
          )}
          description={translateValue(
            item.factory_cart.quantity_used != null
              ? translateUiText("實際用量 {value0} {value1} · {value2}", {
                  value0: item.factory_cart.quantity_used,
                  value1: item.unit,
                  value2: item.factory_cart.selection_remarks || "",
                })
              : undefined,
            translateUi,
          )}
        />
      )}
      {item.finance_package && (
        <Alert
          type="success"
          message={translateValue(
            translateUiText("香港資料已準備：{value0} · {value1}", {
              value0: item.finance_package.hk_prepared_by,
              value1: formatDateTime(item.finance_package.prepared_at),
            }),
            translateUi,
          )}
        />
      )}
      <Alert
        type="info"
        message={translateValue(
          translateUiText("選石參考：30–60 天{value0}", {
            value0: item.timing_guidance.supplier_days
              ? `；供應商作業參考：${item.timing_guidance.supplier_days.join("–")} 天`
              : "",
          }),
          translateUi,
        )}
        description={translateValue(item.timing_guidance.basis, translateUi)}
      />
      <Table
        size="small"
        rowKey="id"
        title={() => (
          <h3>
            <LocalizedText text={"四地库存确认"} />
          </h3>
        )}
        dataSource={item.checks}
        pagination={false}
        scroll={{ x: 560 }}
        columns={[
          { title: translateUi("位置"), dataIndex: "location" },
          { title: translateUi("确认人员"), dataIndex: "checker" },
          {
            title: translateUi("适用库存"),
            dataIndex: "stock_exists",
            render: (v) => (v ? "有" : "無"),
          },
          {
            title: translateUi("可改存货"),
            dataIndex: "alternative_usable",
            render: (v) => (v ? "有" : "無"),
          },
          { title: translateUi("说明"), dataIndex: "remarks" },
          { title: translateUi("确认时间"), dataIndex: "checked_at", render: (v) => formatDateTime(v) },
        ]}
      />
      <Table
        size="small"
        rowKey="id"
        title={() => (
          <h3>
            <LocalizedText text={"供应商报价比较"} />
          </h3>
        )}
        dataSource={item.quotations}
        pagination={false}
        scroll={{ x: 640 }}
        columns={[
          {
            title: translateUi("供应商"),
            dataIndex: "supplier",
            render: (name, q) => (
              <Space wrap>
                {name}
                {item.flow.quotation_id === q.id && (
                  <Tag color="green">
                    <LocalizedText text={"已选用"} />
                  </Tag>
                )}
              </Space>
            ),
          },
          {
            title: translateUiText("買價／{value0}", { value0: item.unit }),
            dataIndex: "unit_price",
            sorter: (a, b) => Number(a.unit_price) - Number(b.unit_price),
            render: (v, q) => `${q.currency} ${v}`,
          },
          { title: translateUi("日期"), dataIndex: "quotation_date", render: formatDate },
          {
            title: translateUi("询价记录"),
            dataIndex: "notes",
            render: (v) =>
              String(v).replace("WECHAT_CALL", "微信電話").replace("WECHAT_MESSAGE", "微信信息"),
          },
          { title: translateUi("支持文件"), dataIndex: "evidence_attachment_id", render: download },
        ]}
      />
      {item.flow.selling_price && (
        <Descriptions
          size="small"
          items={[
            {
              key: "selling",
              label: translateUi("销售卖价"),
              children: `${item.flow.selling_currency || "幣別未提供"} ${item.flow.selling_price}／${item.unit}`,
            },
            { key: "sales", label: translateUi("销售同事"), children: item.flow.sales_contact },
          ]}
        />
      )}
      {item.approvals.length > 0 && (
        <Timeline
          items={item.approvals.map((a) => ({
            color: a.status === "APPROVED" ? "green" : "orange",
            children: (
              <>
                <strong>
                  {stages[a.stage]} ·{" "}
                  {a.status === "APPROVED" ? translateUiText("通過") : translateUiText("不通過／退回")}
                </strong>
                <p>
                  {a.approver} · {formatDate(a.approved_at).slice(0, 10)} ·{" "}
                  {a.document_version
                    ? translateUiText("文件版本 {value0}", { value0: a.document_version })
                    : translateUiText("歷史記錄：未保存文件版本")}{" "}
                  · {a.comment} · {download(a.evidence_attachment_id)}
                </p>
              </>
            ),
          }))}
        />
      )}
      {(item.purchase || item.arrival || item.invoice) && (
        <Descriptions
          bordered
          column={{ xs: 1, md: 2 }}
          items={[
            { key: "po", label: translateUi("采购单"), children: item.purchase?.number || "—" },
            {
              key: "route",
              label: translateUi("处理路径"),
              children:
                item.flow.route === "STOCK"
                  ? "庫存轉入生產"
                  : item.flow.route === "FACTORY_CART"
                    ? "寶石廠料車"
                    : "外部採購",
            },
            {
              key: "arrival",
              label: translateUi("到厂日期／数量"),
              children: item.arrival
                ? `${formatDate(item.arrival.arrival_date)} · ${formatStoneQuantity(item.arrival.quantity)} ${item.unit}`
                : "—",
            },
            {
              key: "id",
              label: translateUi("到厂识别"),
              children: item.identifications.map((i) => i.value).join("、") || "—",
            },
            {
              key: "transport",
              label: translateUi("运送／报关"),
              children: item.arrival
                ? `${item.arrival.delivery_mode === "DIRECT" ? "直接送廠" : item.arrival.delivery_mode === "LOCAL" ? "大陸本地送廠" : "報關上廠"} · ${item.arrival.transport_reference}`
                : "—",
            },
            {
              key: "used",
              label: translateUi("实际用量"),
              children: item.selections.map((s) => `${s.quantity_used} ${item.unit}`).join("、") || "—",
            },
            {
              key: "return",
              label: translateUi("退石记录"),
              children:
                item.returns
                  .map(
                    (r) =>
                      `${formatStoneQuantity(r.quantity)} ${item.unit} · ${formatDate(r.return_date)} · ${r.remarks}`,
                  )
                  .join("；") || "—",
            },
            {
              key: "invoice",
              label: translateUi("发票"),
              children: item.invoice
                ? `${item.invoice.number} · ${item.invoice.currency} ${item.invoice.amount} · ${item.invoice.archive_status === "ARCHIVED" ? "已歸檔" : "待歸檔"}`
                : "—",
            },
          ]}
        />
      )}
    </Space>
  );
}

export default function WorkflowPanel({
  requestId,
  suppliers,
  onChanged,
}: {
  requestId: string;
  suppliers: Supplier[];
  onChanged?: () => void;
}) {
  const translateUi = useTranslation();

  const loader = useCallback(() => workflowApi.get(requestId), [requestId]);
  const loaded = useLoad(loader);
  const [saved, setSaved] = useState<WorkflowSnapshot>();
  const [params, setParams] = useSearchParams();
  const itemId = Number(params.get("item"));
  const [purpose, setPurpose] = useState("WECHAT");
  const [uploading, setUploading] = useState(false);
  const { can, user } = useAuth();
  const { message, modal } = App.useApp();
  const [deleting, setDeleting] = useState<number>();
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState("action");
  const [actionTab, setActionTab] = useState<string>();
  const screens = Grid.useBreakpoint();
  useUnsavedChanges(dirty);
  async function discard() {
    if (!dirty) return true;
    const confirmed = await new Promise<boolean>((resolve) =>
      modal.confirm(
        actionConfirmation({
          title: translateUi("放弃未储存的作业资料？"),
          okText: translateUi("放弃变更"),
          cancelText: translateUi("继续编辑"),
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        }),
      ),
    );
    if (confirmed) setDirty(false);
    return confirmed;
  }
  const data = saved || loaded.data;
  useEffect(() => {
    if (data) onChanged?.();
  }, [data, onChanged]);
  if (loaded.error)
    return (
      <Alert
        type="error"
        message={translateValue(loaded.error, translateUi)}
        action={
          <Button onClick={() => void loaded.reload()}>
            <LocalizedText text={"重试"} />
          </Button>
        }
      />
    );
  if (!data) return <Card loading />;
  const item = data.items.find((i) => i.item_id === itemId) || data.items[0];
  if (!item) return <Empty description={translateUi("此申请没有石料需求")} />;
  const context = stageContext(item.flow.stage);
  const path = workflowPath(item.flow.route, item.flow.stage, data.workflow_mode !== "PHASE1");
  const completedCount = data.items.filter((value) => value.flow.stage === "COMPLETED").length;
  const blockedCount = data.items.filter((value) => blockedStages.has(value.flow.stage)).length;
  const available = actions(item, data, suppliers)
    .filter(
      (a) =>
        !["CANCELLED", "CLOSED"].includes(data.request_status) &&
        can(a.permission) &&
        (a.key !== "approve" ||
          can(item.flow.stage === "BOSS_APPROVAL" ? "approvals.boss" : "approvals.hk")) &&
        (a.key !== "factory_cart" || can("inventory.write") || can("inventory.site.GEM_FACTORY")),
    )
    .map((action) => ({
      ...action,
      fields: action.fields.map((field) =>
        field.name === "location_id"
          ? {
              ...field,
              options: data.locations
                .filter(
                  (location) =>
                    (can("inventory.write") || can(`inventory.site.${location.code}`)) &&
                    (action.key !== "inventory" ||
                      ((!item.required_inventory_sites ||
                        item.required_inventory_sites.includes(location.code)) &&
                        !item.checks.some((check) => check.location_id === location.id))) &&
                    (action.key !== "signoff" ||
                      (item.required_signature_sites.includes(location.code) &&
                        !item.signatures.some((s) => s.site === location.code))),
                )
                .map((location) => ({ value: location.id, label: location.name })),
            }
          : field,
      ),
    }))
    .filter(
      (action) =>
        !action.fields.some(
          (f) => ["location_id", "batch_id", "invoice_id"].includes(f.name) && f.options?.length === 0,
        ),
    );
  async function upload(file: File) {
    setUploading(true);
    try {
      await workflowApi.upload(requestId, file, purpose);
      setSaved(await workflowApi.get(requestId));
      void message.success({
        key: "workflow-save",
        content: translateUiText("{value0}已上傳", { value0: purposes[purpose] }),
      });
    } catch (e) {
      void message.error(errorMessage(e));
    } finally {
      setUploading(false);
    }
    return false;
  }
  async function removeFile(attachmentId: number, filename: string) {
    if (deleting) return;
    const confirmed = await new Promise<boolean>((resolve) =>
      modal.confirm(
        actionConfirmation({
          title: translateUi("确定删除此支持文件？"),
          content: translateUiText(
            "{value0}。移除後不可下載或選用；已用於流程及歷史的證據不允許刪除。儲存檔案及稽核記錄會保留供管理員復原。",
            { value0: filename },
          ),
          okText: translateUi("确认删除"),
          okButtonProps: { danger: true },
          cancelText: translateUi("取消"),
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        }),
      ),
    );
    if (!confirmed || !data) return;
    setDeleting(attachmentId);
    try {
      setSaved(await workflowApi.removeAttachment(requestId, attachmentId, data.request_version));
      void message.success(translateUiText("支持文件已移除；稽核及復原檔案已保留"));
    } catch (error) {
      void message.error(errorMessage(error));
    } finally {
      setDeleting(undefined);
    }
  }
  return (
    <div className="workflow-area">
      {data.request_status === "CANCELLED" && (
        <Alert
          type="warning"
          showIcon
          message={translateUi("此采购申请已取消")}
          description={translateUi("原申请、支持文件及操作历程已保留；不再允许新增作业或更改文件。")}
        />
      )}
      <Card className="workflow-summary" id="work-order-tasks">
        <div className="table-toolbar">
          <div>
            <span className="section-kicker">
              <LocalizedText text={"工单任务 · "} />
              {completedCount}／{data.items.length}
              <LocalizedText text={" 项完成"} />
              {blockedCount ? translateUiText(" · {value0} 項暫停", { value0: blockedCount }) : ""}
            </span>
            <h2>
              {context.blocked
                ? translateUiText("需跟進：")
                : item.flow.stage === "COMPLETED"
                  ? translateUiText("任務結果：")
                  : translateUiText("目前任務：")}
              {context.label}
            </h2>
          </div>
          <Button
            loading={loaded.loading}
            onClick={async () => {
              if (await discard()) {
                setSaved(undefined);
                void loaded.reload();
              }
            }}
          >
            <LocalizedText text={"刷新"} />
          </Button>
        </div>
        <Form layout="vertical">
          <Form.Item label={translateUi("选择石料需求")}>
            <Select
              value={item.item_id}
              onChange={async (value) => {
                if (await discard()) {
                  setParams(
                    (previous) => {
                      const next = new URLSearchParams(previous);
                      next.set("item", String(value));
                      return next;
                    },
                    { replace: true },
                  );
                  setActionTab(undefined);
                }
              }}
              options={data.items.map((i) => ({
                value: i.item_id,
                label: `${i.description} · ${categories[i.category as Category]} · ${stages[i.flow.stage]}`,
              }))}
            />
          </Form.Item>
        </Form>
        <div className="task-context">
          <div>
            <span className="metric-label">
              <LocalizedText text={"处理角色"} />
            </span>
            <strong>
              {["CANCELLED", "CLOSED"].includes(data.request_status)
                ? translateUiText("唯讀查閱")
                : context.actor}
            </strong>
          </div>
          <div>
            <span className="metric-label">
              <LocalizedText text={"下一步"} />
            </span>
            <p>
              {["CANCELLED", "CLOSED"].includes(data.request_status)
                ? translateUiText("此工單已結束，原始資料與證據保留供查閱。")
                : context.next}
            </p>
          </div>
          <div>
            <span className="metric-label">
              <LocalizedText text={"本项需求"} />
            </span>
            <strong>
              {formatStoneQuantity(item.quantity)} {item.unit}
            </strong>
            <Tag color={context.color}>{context.label}</Tag>
          </div>
        </div>
        <div className="workflow-path">
          {screens.md ? (
            <Steps
              size="small"
              current={path.current}
              status={context.blocked ? "error" : item.flow.stage === "COMPLETED" ? "finish" : "process"}
              responsive={false}
              items={path.labels.map((title) => ({ title }))}
            />
          ) : (
            <DetailsCollapse
              ghost
              items={[
                {
                  key: "path",
                  label: translateUi("查看本项供料路径"),
                  children: (
                    <Steps
                      direction="vertical"
                      size="small"
                      current={path.current}
                      status={
                        context.blocked
                          ? "error"
                          : item.flow.stage === "COMPLETED"
                            ? "finish"
                            : "process"
                      }
                      items={path.labels.map((title) => ({ title }))}
                    />
                  ),
                },
              ]}
            />
          )}
        </div>
      </Card>
      {context.blocked && (
        <Alert
          className="section-card"
          type="warning"
          showIcon
          message={translateValue(context.label, translateUi)}
          description={translateValue(context.next, translateUi)}
        />
      )}
      <Card className="section-card">
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            {
              key: "action",
              label: translateUi("目前作业"),
              children:
                item.flow.stage === "COMPLETED" ? (
                  <div className="completed-state">
                    <CheckCircleOutlined aria-hidden />
                    <h3>
                      <LocalizedText text={"此项石料流程已完成"} />
                    </h3>
                    <p>
                      {item.flow.route === "STOCK"
                        ? translateUiText("庫存供料任務已完成，可查閱配石相關記錄。")
                        : item.flow.route === "FACTORY_CART"
                          ? translateUiText("內部供料任務已完成，可查閱交收相關記錄。")
                          : data.workflow_mode === "PHASE1"
                            ? translateUiText(
                                "此項石料的香港現場確認已留痕；整張工單須待所有石料任務完成後關單。財務文件在線下交接。",
                              )
                            : translateUiText("此項使用歷史歸檔流程，可查閱原始記錄。")}
                    </p>
                  </div>
                ) : available.length ? (
                  <Tabs
                    destroyOnHidden
                    key={`${item.item_id}-${item.flow.stage}`}
                    activeKey={available.some((a) => a.key === actionTab) ? actionTab : available[0].key}
                    onChange={async (key) => {
                      if (await discard()) setActionTab(key);
                    }}
                    items={available.map((a) => ({
                      key: a.key,
                      label: a.label,
                      children: (
                        <ActionForm
                          key={`${item.item_id}-${a.key}-${item.flow.stage}`}
                          action={a}
                          item={item}
                          requestId={requestId}
                          requestVersion={data.request_version}
                          onSaved={setSaved}
                          onDirty={setDirty}
                        />
                      ),
                    }))}
                  />
                ) : (
                  <Alert
                    type="info"
                    showIcon
                    message={translateValue(
                      item.flow.stage === "APPROVAL_BLOCKED"
                        ? "修訂重送功能尚未提供"
                        : "等待具相應權限的人員完成此步驟",
                      translateUi,
                    )}
                    description={translateUi("可在「明细与比较」查看现有记录。")}
                  />
                ),
            },
            {
              key: "records",
              label: translateUi("明细与比较"),
              children: (
                <Space direction="vertical" size="large" style={{ width: "100%" }}>
                  {data.workflow_mode === "PHASE1" && <Phase1Records item={item} />}
                  <ItemRecords
                    item={data.workflow_mode === "PHASE1" ? { ...item, invoice: null } : item}
                  />
                </Space>
              ),
            },
            {
              key: "files",
              label: translateUiText("支持文件（{value0}）", { value0: data.attachments.length }),
              children: (
                <>
                  {can("attachments.write") && (
                    <Space wrap className="attachment-upload">
                      <Select
                        aria-label={translateUi("上传文件种类")}
                        value={purpose}
                        onChange={setPurpose}
                        options={Object.entries(purposes).map(([value, label]) => ({ value, label }))}
                        style={{ minWidth: 240 }}
                      />
                      <Upload
                        accept=".pdf,.png,.jpg,.jpeg,.txt"
                        showUploadList={false}
                        beforeUpload={upload}
                        disabled={uploading || ["CANCELLED", "CLOSED"].includes(data.request_status)}
                      >
                        <Button icon={<UploadOutlined />} loading={uploading}>
                          <LocalizedText text={"上传支持文件"} />
                        </Button>
                      </Upload>
                      <span className="muted">
                        <LocalizedText text={"PDF、图片或文字，最大 8 MB"} />
                      </span>
                    </Space>
                  )}
                  <Table
                    rowKey="id"
                    dataSource={data.attachments}
                    pagination={{ pageSize: 10 }}
                    scroll={{ x: 640 }}
                    columns={[
                      {
                        title: translateUi("文件"),
                        dataIndex: "original_name",
                        render: (name, a) => (
                          <a href={`/api/v1/attachments/${a.id}/download`}>
                            <FileTextOutlined aria-hidden /> {name}
                          </a>
                        ),
                      },
                      { title: translateUi("种类"), dataIndex: "purpose", render: (v) => purposes[v] },
                      {
                        title: translateUi("日期"),
                        dataIndex: "created_at",
                        render: (v) => formatDate(v).slice(0, 10),
                      },
                      {
                        title: translateUi("操作"),
                        key: "actions",
                        render: (_, attachment) =>
                          attachment.in_use ? (
                            <span>
                              <LocalizedText text={"已使用，保留证据"} />
                            </span>
                          ) : ["CLOSED", "CANCELLED"].includes(data.request_status) ? (
                            <span>
                              <LocalizedText text={"已结案，文件锁定"} />
                            </span>
                          ) : can("attachments.write") &&
                            (attachment.uploaded_by_id === user?.id || user?.roles.includes("ADMIN")) ? (
                            <Button
                              danger
                              loading={deleting === attachment.id}
                              disabled={Boolean(deleting)}
                              onClick={() => void removeFile(attachment.id, attachment.original_name)}
                            >
                              <LocalizedText text={"删除支持文件"} />
                            </Button>
                          ) : (
                            <span>
                              <LocalizedText text={"仅上传者／管理员可移除"} />
                            </span>
                          ),
                      },
                    ]}
                  />
                </>
              ),
            },
            {
              key: "history",
              label: translateUi("操作历程"),
              children: data.history.length ? (
                <Timeline
                  items={data.history
                    .slice()
                    .reverse()
                    .map((h) => ({
                      children: (
                        <>
                          <strong>
                            {(
                              {
                                INVENTORY: "庫存確認",
                                ROUTE: "路徑分流",
                                QUOTE: "記錄／修正報價",
                                SUBMIT: "提交預審",
                                APPROVE: "登錄審批",
                                PURCHASE: "建立採購單",
                                ARRIVAL: "到廠確認",
                                SELECTION: "選石與退石",
                                INVOICE: "登錄發票",
                                ARCHIVE: "財務歸檔",
                                UPLOAD: "上傳文件",
                                PRODUCTION_ORDER: "連結生產單",
                                EDIT_REQUEST: "更正申請／生產單",
                                DELETE_ATTACHMENT: "移除支持文件",
                                CANCEL_REQUEST: "取消申請",
                              } as Record<string, string>
                            )[h.action] ||
                              actionLabels[h.action] ||
                              translateUiText("流程更新")}
                          </strong>
                          <p className="muted">
                            {h.actor} · {formatDateTime(h.timestamp)}
                            {h.new_value.item_id
                              ? translateUiText(" · 石料項目 {value0}", {
                                  value0: String(h.new_value.item_id),
                                })
                              : ""}
                          </p>
                          <p>
                            {String(
                              h.new_value.change_reason ||
                                h.new_value.remarks ||
                                h.new_value.comparison ||
                                h.new_value.supplier_notification ||
                                h.new_value.finance_reference ||
                                h.new_value.filename ||
                                "",
                            )}
                          </p>
                          {h.action === "EDIT_REQUEST" && (
                            <p>
                              <LocalizedText text={"生产单更正："} />
                              {h.previous_value?.production_order_reference ||
                                translateUiText("待補錄")}{" "}
                              → {String(h.new_value.production_order_reference || "待補錄")}
                            </p>
                          )}
                          {h.previous_value?.quotation && (
                            <p>
                              <LocalizedText text={"修正前买价："} />
                              {h.previous_value.quotation.currency}{" "}
                              {h.previous_value.quotation.unit_price} ·{" "}
                              {h.previous_value.quotation.notes} ·{" "}
                              <a
                                href={`/api/v1/attachments/${h.previous_value.quotation.evidence_attachment_id}/download`}
                              >
                                <LocalizedText text={"原报价证据"} />
                              </a>
                            </p>
                          )}
                        </>
                      ),
                    }))}
                />
              ) : (
                <Empty description={translateUi("完成作业后，确认人员与时间会保存在这里。")} />
              ),
            },
          ]}
        />
      </Card>
      <DetailsCollapse
        className="section-card"
        items={[
          {
            key: "rules",
            label: translateUi("现行流程限制与历史说明"),
            children: (
              <>
                <p className="muted">
                  <LocalizedText
                    text={
                      "正式需求以 2026-10-14 PRD v1.0 为准。以下是既有系统保存的说明，涉及「待确认」的内容不代表正式 PRD 仍未定案。"
                    }
                  />
                </p>
                <ul className="rule-list">
                  {data.open_rules.map((rule) => (
                    <li key={rule}>{rule}</li>
                  ))}
                </ul>
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
