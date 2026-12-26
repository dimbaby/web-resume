import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { emptyItem } from "../components/SectionEditor";
import type { StoredMaterial } from "../types";
import { MaterialsPanel } from "./MaterialsPanel";

vi.mock("../api", () => ({ api: { materials: vi.fn() } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function sample(): StoredMaterial {
  return {
    id: "1", revision: 1, deleted_at: null, section_kind: "experience", section_title: "经历",
    language: "zh", source_resume_id: "", source_resume_title: "", source_filename: "",
    created_at: "", updated_at: "", item: { ...emptyItem(), title: [{ text: "运营实习" }],
      bullets: Array.from({ length: 7 }, (_, i) => ({ id: String(i), content: [{ text: "要点 " + i }] })),
    },
  };
}

describe("素材库刷新", () => {
  it("retains expanded items while refreshing and after a retry", async () => {
    const entry = sample();
    let finish!: (rows: StoredMaterial[]) => void;
    vi.mocked(api.materials).mockResolvedValueOnce([entry])
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockRejectedValueOnce(new Error("暂不可用")).mockResolvedValue([{ ...entry, revision: 3 }]);
    render(<MaterialsPanel onCreate={vi.fn()} message="" />);
    fireEvent.click(await screen.findByText("运营实习"));
    fireEvent.click(screen.getByText("展开剩余 2 条要点"));
    const last = screen.getByText("要点 6");
    fireEvent.focus(window);
    expect(last).toBeVisible();
    await act(async () => finish([{ ...entry, revision: 2, source_filename: "新文件.md" }]));
    expect(screen.getByText("新文件.md")).toBeVisible();
    expect(last).toBeVisible();
    fireEvent.focus(window);
    expect(await screen.findByRole("alert")).toHaveTextContent("暂不可用");
    expect(last).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "重试" })); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(last).toBeVisible();
  });

  it("does not expose active entries as trash if the trash request fails", async () => {
    vi.mocked(api.materials).mockResolvedValueOnce([sample()]).mockRejectedValueOnce(new Error("请重试"));
    render(<MaterialsPanel onCreate={vi.fn()} message="" />);
    await screen.findByText("运营实习");
    fireEvent.click(screen.getByRole("button", { name: "素材回收站" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("请重试");
    expect(screen.queryByText("运营实习")).toBeNull();
    expect(screen.queryByText("暂无已移出的素材")).toBeNull();
  });
});
