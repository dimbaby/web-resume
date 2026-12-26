import { useEffect, useRef, type RefObject } from "react";

// 浏览器后退与 Esc 共用最上层弹窗的关闭策略（包括未保存确认和提交中的拦截）。
const dialogs = new Map<HTMLElement, () => void>();

export function currentDialogClose() {
  return [...dialogs.values()].at(-1);
}

export function usePreventUnload(pending: boolean) {
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);
}

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "a[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export function useDialogFocus<T extends HTMLElement>(
  onClose: () => void,
): RefObject<T | null> {
  const dialogRef = useRef<T>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current as T;
    if (!dialog) return;
    dialogs.set(dialog, () => close.current());
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const focusables = () =>
      Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => !element.closest("[hidden], [inert]") && element.tabIndex !== -1,
      );
    const initial =
      dialog.querySelector<HTMLElement>("[data-dialog-initial-focus]") ??
      focusables()[0] ??
      dialog;
    initial.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        if (event.target instanceof HTMLInputElement &&
            event.target.hasAttribute("data-clear-on-escape") && event.target.value) return;
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== "Tab") return;
      const elements = focusables();
      if (elements.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (document.activeElement === dialog) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    dialog.addEventListener("keydown", onKeyDown);
    return () => {
      dialogs.delete(dialog);
      dialog.removeEventListener("keydown", onKeyDown);
      previousFocus?.focus({ preventScroll: true });
    };
  }, []);

  return dialogRef;
}
