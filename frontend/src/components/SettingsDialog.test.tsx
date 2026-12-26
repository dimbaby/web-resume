import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api, type WorkspaceSettings } from "../api";
import { SettingsDialog } from "./SettingsDialog";

vi.mock("../api", () => ({ api: {
  settings: vi.fn(), updates: vi.fn(), automatic: vi.fn(), snapshot: vi.fn(), restoreSnapshot: vi.fn(),
} }));
const info: WorkspaceSettings = {
  version: "1.1.0", shared: true, standard: false, path: "/sample/本地 data", automatic: true,
  resumes: 2, materials: 10, history: [{
    name: "daily-2026-12-01.zip", kind: "daily", time: "2026-12-01T08:00:00Z", bytes: 4096,
  }],
};
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

function open(settings = info) {
  vi.mocked(api.settings).mockResolvedValue(settings);
  const props = { onRestored: vi.fn(), onClose: vi.fn() };
  render(<SettingsDialog {...props} />);
  return props;
}

it("checks only on demand and shows a matching installer without starting it", async () => {
  const events = open({ ...info, platform: "Windows-x64" });
  await screen.findByText(info.path);
  fireEvent.click(screen.getByText("关于与更新", { selector: "button" }));
  expect(api.updates).not.toHaveBeenCalled();
  vi.mocked(api.updates).mockResolvedValue({ latest: "1.3.0", newer: true, page: "/release", download: "/installer" });
  screen.getByText("检查更新").focus();
  fireEvent.click(screen.getByText("检查更新"));
  // Simulate browsers that blur the disabled button while a check is pending.
  screen.getByRole("dialog").focus();
  screen.getByRole("dialog").blur();
  expect(await screen.findByText("发现新版本 v1.3.0")).toBeInTheDocument();
  expect(screen.getByRole("dialog")).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(events.onClose).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("link", { name: "下载 Windows 安装包" })).toHaveAttribute("href", "/installer");
  vi.mocked(api.updates).mockRejectedValue(new Error("当前离线"));
  fireEvent.click(screen.getByText("检查更新"));
  expect(await screen.findByRole("alert")).toHaveTextContent("当前离线");
  expect(screen.queryByText("下载 Windows 安装包")).toBeNull();
});

it("keeps the ordinary browser away from desktop controls", async () => {
  open();
  expect(await screen.findByText(info.path)).toBeInTheDocument();
  expect(screen.queryByText("切换资料库…")).toBeNull();
  fireEvent.click(screen.getByText("命令行", { selector: "button" }));
  expect(screen.queryByText("安装命令行工具")).toBeNull();
});

it("uses named native actions only and hides migration to the current location", async () => {
  const postMessage = vi.fn().mockResolvedValue("已完成");
  vi.stubGlobal("webkit", { messageHandlers: { workspace: { postMessage } } });
  open({ ...info, standard: true });
  fireEvent.click(await screen.findByText("切换资料库…"));
  expect(postMessage).toHaveBeenCalledWith("switch");
  expect(await screen.findByText("已完成")).toBeInTheDocument();
  expect(screen.queryByText("迁移到应用数据目录")).toBeNull();
});

it("confirms a restore separately and supports Escape without restoring", async () => {
  const events = open();
  await screen.findByText(info.path);
  fireEvent.click(screen.getByText("备份与恢复", { selector: "button" }));
  fireEvent.click(screen.getByText("恢复"));
  expect(screen.getByRole("button", { name: "取消" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(events.onClose).not.toHaveBeenCalled();
  expect(api.restoreSnapshot).not.toHaveBeenCalled();
  vi.mocked(api.restoreSnapshot).mockResolvedValue({ safety_backup: "pre-restore.zip" });
  fireEvent.click(screen.getByText("恢复"));
  fireEvent.click(screen.getByText("备份并恢复"));
  await screen.findByText(/pre-restore.zip/);
  expect(api.restoreSnapshot).toHaveBeenCalledWith(info.history[0].name);
  expect(events.onRestored).toHaveBeenCalledTimes(1);
});

it("does not show an unconfirmed setting after a failed write", async () => {
  open();
  await screen.findByText(info.path);
  fireEvent.click(screen.getByText("备份与恢复", { selector: "button" }));
  vi.mocked(api.automatic).mockRejectedValueOnce(new Error("只读")).mockResolvedValue({ ...info, automatic: false });
  fireEvent.click(screen.getByRole("switch"));
  expect(await screen.findByRole("alert")).toHaveTextContent("只读");
  expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  fireEvent.click(screen.getByRole("switch"));
  await waitFor(() => expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false"));
});

it("does not invite a second restore if only the settings refresh failed", async () => {
  const events = open();
  await screen.findByText(info.path);
  vi.mocked(api.settings).mockRejectedValueOnce(new Error("读取失败"));
  vi.mocked(api.restoreSnapshot).mockResolvedValue({ safety_backup: "safety.zip" });
  fireEvent.click(screen.getByText("备份与恢复", { selector: "button" }));
  fireEvent.click(screen.getByText("恢复"));
  fireEvent.click(screen.getByText("备份并恢复"));
  expect(await screen.findByRole("status")).toHaveTextContent("无需重复恢复");
  expect(screen.getByRole("status")).toHaveTextContent("backups/safety.zip");
  expect(events.onRestored).toHaveBeenCalledOnce();
  expect(api.restoreSnapshot).toHaveBeenCalledOnce();
});
