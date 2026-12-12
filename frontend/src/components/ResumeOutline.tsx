import { useEffect, useState } from "react";
import { Award, BriefcaseBusiness, FileText, FolderKanban, GraduationCap, ListChecks,
  Plus, School, UserRound, Wrench } from "lucide-react";
import type { ResumeSection } from "../types";
import { itemHeading } from "../utils";
import { SortableList } from "./SortableList";

const icons = {
  education: GraduationCap, project: FolderKanban, experience: BriefcaseBusiness,
  awards: Award, skills: Wrench, campus: School, custom: FileText, unresolved: ListChecks,
};

type Props = {
  sections: ResumeSection[];
  activeId: string | null;
  onSelect: (id: string | null) => void;
  onJump: (itemId: string) => void;
  activeItemId?: string;
  onReorder: (sections: ResumeSection[]) => void;
  onAdd: () => void;
};

export function ResumeOutline({ sections, activeId, onSelect, onJump, activeItemId, onReorder, onAdd }: Props) {
  const [horizontal, setHorizontal] = useState(false);
  useEffect(() => {
    if (!window.matchMedia) return;
    const query = window.matchMedia("(max-width: 1090px)");
    const update = () => setHorizontal(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return (
    <nav className="resume-outline" aria-label="简历大纲">
      <h2>简历大纲</h2>
      <button className="outline-profile" aria-current={activeId === null ? "true" : undefined}
        onClick={() => onSelect(null)}>
        <UserRound size={17} />基本信息
      </button>
      <SortableList
        items={sections}
        horizontal={horizontal}
        className="section-list-editor"
        onChange={onReorder}
        renderItem={(section, handle) => {
          const Icon = icons[section.kind] ?? FileText;
          return (
            <>
              <div className="outline-row">
                <button title={section.title || "未命名模块"}
                  aria-current={activeId === section.id ? "true" : undefined}
                  onClick={() => onSelect(section.id)}>
                  <Icon size={17} />
                  <span>{section.title || "未命名模块"}</span>
                </button>
                {handle}
              </div>
              {!horizontal && section.id === activeId && section.items.length > 1 && (
                <div className="outline-entries">
                  {section.items.map((item, index) => (
                    <button key={item.id} type="button"
                      title={[itemHeading(item), item.date].filter(Boolean).join(" · ")}
                      aria-label={`定位条目：${itemHeading(item)}`}
                      aria-current={activeItemId === item.id ? "location" : undefined}
                      onClick={() => onJump(item.id)}>
                      <small>{String(index + 1).padStart(2, "0")}</small>
                      <span>{itemHeading(item).split(/\s+[|｜·]\s+/)[0]}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          );
        }}
      />
      <button className="add-section-button" onClick={onAdd}>
        <Plus size={17} /> 添加模块
      </button>
    </nav>
  );
}
