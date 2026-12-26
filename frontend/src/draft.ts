import type { ResumeDocument } from "./types";

// 与后端的 Web Resume 1.0 交换格式一致，不需要在线服务即可导出。
// 仅包含可移植内容；不要写入本机照片地址、原件路径、记录 ID 或修订号。
export function draftPacket(doc: ResumeDocument) {
  const { name, email, phone } = doc.profile;
  return {
    schema_version: "1.0",
    type: "resume",
    title: doc.title,
    language: doc.language,
    profile: { name, email, phone },
    appearance: doc.appearance,
    sections: doc.sections.map(({ kind, title, items }) => ({
      kind, title,
      items: items.map(({ title, subtitle, date, title_style, subtitle_style, bullets }) => ({
        title, subtitle, date, title_style, subtitle_style,
        bullets: bullets.map(({ content }) => ({ content })),
      })),
    })),
  };
}

export function downloadDraft(doc: ResumeDocument) {
  const file = new Blob([JSON.stringify(draftPacket(doc), null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = (doc.title.trim() || "简历") + " - 本地草稿.json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
