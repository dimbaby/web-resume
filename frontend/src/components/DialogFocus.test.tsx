import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "./ConfirmDialog";
import { NameDialog } from "./NameDialog";

afterEach(cleanup);

function ConfirmDialogHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        删除版本
      </button>
      {open && (
        <ConfirmDialog
          title="确认删除"
          message="删除后可从回收站恢复。"
          confirmLabel="删除"
          onCancel={() => setOpen(false)}
          onConfirm={vi.fn()}
        />
      )}
    </>
  );
}

describe("dialog keyboard and focus behavior", () => {
  it("moves focus into a confirmation dialog and restores it after Escape", () => {
    render(<ConfirmDialogHarness />);
    const trigger = screen.getByRole("button", { name: "删除版本" });

    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole("button", { name: "取消" })).toHaveFocus();

    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("focuses the version name field and keeps Tab inside the dialog", () => {
    render(
      <NameDialog
        title="复制简历"
        message="为岗位版本添加备注。"
        initialValue="算法岗位版"
        confirmLabel="复制"
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const input = screen.getByRole("textbox", { name: "版本名称" });
    const submit = screen.getByRole("button", { name: "复制" });
    expect(input).toHaveFocus();

    submit.focus();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Tab" });
    expect(input).toHaveFocus();

    input.focus();
    fireEvent.keyDown(screen.getByRole("dialog"), {
      key: "Tab",
      shiftKey: true,
    });
    expect(submit).toHaveFocus();
  });
});
