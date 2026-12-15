import { Children, forwardRef, isValidElement, type ReactNode } from "react";
import { Button as AntButton, type ButtonProps, type ModalFuncProps } from "antd";
import english from "../../../backend/app/locales/en.json";
import { localizeText, simplify, useTranslation } from "../i18n/LocalizedText";
import { readLanguage } from "../i18n/LanguageProvider";

const originalLabel = new Map(Object.entries(english).map(([zh, en]) => [en, zh]));

export type Intent = "submit" | "save" | "recall" | "delete";
// Emphasize confirmations and distinguish drafts from final submissions.
// Business effects take precedence over display labels. A physical goods return
// advances fulfilment; quotation-return hands completed work forward for review.
export function workflowIntent(action: string, decision?: unknown): Intent {
  if (decision === "RETURNED") return "recall";
  if (["discard-demand", "delete", "void"].includes(action)) return "delete";
  if (
    [
      "quotation-recall-return",
      "quotation-reopen",
      "approval-recall",
      "approval-revise",
      "external-recall",
      "revise-demand",
      "internal-return-check",
      "internal-recall-ship",
      "internal-cancel",
      "recall",
      "hk-invoice-return",
    ].includes(action)
  )
    return "recall";
  if (
    [
      "draft",
      "release",
      "claim",
      "quotation-start",
      "quotation-draft",
      "internal-check-start",
      "internal-receive-start",
      "approval-start",
    ].includes(action)
  )
    return "save";
  return "submit";
}
function labelText(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) =>
      typeof child === "string" || typeof child === "number"
        ? String(child)
        : isValidElement<{ children?: ReactNode; text?: string }>(child)
          ? (child.props.text ?? labelText(child.props.children))
          : "",
    )
    .join("");
}

// Use the action label, never explanatory content (which may mention other actions).
export function actionIntent(label: string): Intent | undefined {
  label = simplify(originalLabel.get(label) ?? label);
  if (/撤回|撤销|返回修改|退回|还原未保存|放弃.*(?:修改|变更|作业)|取消采购申请/.test(label))
    return "recall";
  if (/暂存|草稿|保存并释放/.test(label)) return "save";
  if (/^(?:确认|确定|统一)?(?:保存|储存)/.test(label.trim())) return "submit";
  if (/撤回|撤銷|撤销|返回修改|退回|還原未保存|放棄.*(?:修改|變更|作業)|取消採購申請/.test(label))
    return "recall";
  if (/刪除|删除|移除|清除/.test(label)) return "delete";
  if (/暫存|暂存|草稿|保存並釋放/.test(label)) return "save";
  if (/^(?:確認|確定|統一)?(?:保存|儲存|储存)/.test(label.trim())) return "submit";
  return undefined;
}

export function actionConfirmation(config: ModalFuncProps, effect?: Intent): ModalFuncProps {
  const intent =
    effect || actionIntent(labelText(config.okText)) || actionIntent(labelText(config.title));
  config = { ...config };
  for (const key of ["title", "content", "okText", "cancelText"] as const) {
    if (typeof config[key] === "string")
      config[key] = localizeText(config[key] as string, readLanguage());
  }
  if (!intent) return config;
  return {
    ...config,
    okButtonProps: {
      ...config.okButtonProps,
      danger: intent === "delete",
      className: [config.okButtonProps?.className, `action-button-${intent}`].filter(Boolean).join(" "),
    },
  };
}

export const Button = forwardRef<
  HTMLButtonElement | HTMLAnchorElement,
  ButtonProps & { intent?: Intent }
>(function ActionButton({ intent, children, className, danger, ...props }, ref) {
  const translate = useTranslation();
  const purpose = intent || actionIntent(labelText(children) || props["aria-label"] || "");
  return (
    <AntButton
      {...props}
      ref={ref}
      danger={purpose ? purpose === "delete" : danger}
      className={[className, purpose && `action-button-${purpose}`].filter(Boolean).join(" ")}
    >
      {Children.map(children, (child) => (typeof child === "string" ? translate(child) : child))}
    </AntButton>
  );
});
