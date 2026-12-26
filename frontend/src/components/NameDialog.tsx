import { useEffect, useState, type FormEvent } from "react";
import { useDialogFocus, usePreventUnload } from "./useDialogFocus";

type Props = {
  title: string;
  message: string;
  initialValue: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: (value: string) => Promise<void>;
  maxLength?: number;
};

export function NameDialog({
  title,
  message,
  initialValue,
  confirmLabel,
  onCancel,
  onConfirm,
  maxLength,
}: Props) {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const cancel = () => { if (!pending) onCancel(); };
  const dialogRef = useDialogFocus<HTMLFormElement>(cancel);
  usePreventUnload(pending || value !== initialValue);
  useEffect(() => {
    if (error) dialogRef.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [dialogRef, error]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const normalized = value.trim();
    if (!normalized) {
      setError("版本名称不能为空。");
      return;
    }
    if (maxLength && Array.from(normalized).length > maxLength) {
      setError("版本名称不能超过 " + maxLength + " 个字符。");
      return;
    }
    setError("");
    setPending(true);
    dialogRef.current?.focus({ preventScroll: true });
    try {
      await onConfirm(normalized);
    } catch (reason) {
      setError(reason instanceof TypeError ? "无法连接本地服务，请检查后重试。" :
        reason instanceof Error ? reason.message : "操作失败，请重试。");
      setPending(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={cancel}>
      <form
        ref={dialogRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-busy={pending}
        aria-labelledby="name-dialog-title"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <h2 id="name-dialog-title">{title}</h2>
        <p>{message}</p>
        <label>
          版本名称
          <input
            data-dialog-initial-focus
            name="resume-version-name"
            autoComplete="off"
            disabled={pending}
            aria-invalid={!!error}
            aria-describedby={error ? "name-dialog-error" : undefined}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError("");
            }}
          />
        </label>
        {error && (
          <span id="name-dialog-error" className="modal-field-error" role="alert">
            {error}
          </span>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary-button" disabled={pending} onClick={cancel}>
            取消
          </button>
          <button type="submit" className="primary-button" disabled={pending}>
            {pending ? "正在保存…" : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
