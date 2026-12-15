import { useEffect, useRef } from "react";
import { useBlocker } from "react-router-dom";
import { App } from "antd";
import { translateUiText } from "../i18n/LocalizedText";

function discardCopy() {
  return {
    title: translateUiText("離開並放棄未儲存的變更？"),
    content: translateUiText("已輸入但未儲存的資料將不會保留。"),
    okText: translateUiText("放棄變更"),
    cancelText: translateUiText("繼續編輯"),
  };
}

const dirtyForms = new Map<symbol, () => void>();
type ConfirmationModal = Pick<ReturnType<typeof App.useApp>["modal"], "confirm">;
export async function confirmLeaveUnsaved(modal: ConfirmationModal): Promise<boolean> {
  if (dirtyForms.size === 0) return true;
  return confirmDiscardChanges(modal, () => {
    for (const allow of dirtyForms.values()) allow();
  });
}

export function confirmDiscardChanges(
  modal: ConfirmationModal,
  onDiscard: () => void = () => {},
): Promise<boolean> {
  return new Promise<boolean>((resolve) =>
    modal.confirm({
      centered: true,
      ...discardCopy(),
      onOk: () => {
        onDiscard();
        resolve(true);
      },
      onCancel: () => resolve(false),
      afterClose: () => resolve(false),
    }),
  );
}

/** Protect browser Back/Forward, links, programmatic routes, reload and close. */
export function useUnsavedChanges(dirty: boolean) {
  const bypass = useRef(false);
  const owner = useRef(Symbol("dirty form"));
  const { modal } = App.useApp();
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !bypass.current && currentLocation.pathname !== nextLocation.pathname,
  );
  const allowNavigation = () => {
    bypass.current = true;
    dirtyForms.delete(owner.current);
  };
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    const dialog = modal.confirm({
      centered: true,
      ...discardCopy(),
      onOk: () => blocker.proceed(),
      onCancel: () => blocker.reset(),
    });
    return () => dialog.destroy();
  }, [blocker, modal]);
  useEffect(() => {
    bypass.current = false;
    if (!dirty) return;
    dirtyForms.set(owner.current, allowNavigation);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      dirtyForms.delete(owner.current);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [dirty]);
  return allowNavigation;
}
