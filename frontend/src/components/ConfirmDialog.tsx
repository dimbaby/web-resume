import { useEffect } from "react";
import { useDialogFocus } from "./useDialogFocus";

type Props = {
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
  pending?: string;
  onCancel: () => void;
  onConfirm: () => void;
};

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  destructive = true,
  pending,
  onCancel,
  onConfirm,
}: Props) {
  const cancel = () => { if (!pending) onCancel(); };
  const dialogRef = useDialogFocus<HTMLElement>(cancel);
  useEffect(() => {
    if (pending) dialogRef.current?.focus({ preventScroll: true });
  }, [pending, dialogRef]);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={cancel}>
      <section
        ref={dialogRef}
        className="modal-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-message"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="confirm-dialog-title">{title}</h2>
        <p id="confirm-dialog-message" role={pending ? "status" : undefined}>{pending || message}</p>
        <div className="modal-actions">
          <button
            type="button"
            className="secondary-button"
            data-dialog-initial-focus
            disabled={!!pending}
            onClick={cancel}
          >
            取消
          </button>
          <button type="button" disabled={!!pending} className={destructive ? "danger-button" : "primary-button"} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
