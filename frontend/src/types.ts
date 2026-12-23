export type RichTextSpan = {
  text: string;
  bold?: boolean;
  italic?: boolean;
};

export type TextStyle = {
  bold: boolean;
  italic: boolean;
};

export type ResumeBullet = {
  id: string;
  content: RichTextSpan[];
};

export type ResumeItem = {
  id: string;
  title: RichTextSpan[];
  subtitle: RichTextSpan[];
  title_style: TextStyle;
  subtitle_style: TextStyle;
  date: string;
  bullets: ResumeBullet[];
};

export type SectionKind =
  | "education"
  | "project"
  | "experience"
  | "skills"
  | "awards"
  | "campus"
  | "custom"
  | "unresolved";

export type ResumeSection = {
  id: string;
  kind: SectionKind;
  title: string;
  items: ResumeItem[];
};

export type ResumeProfile = {
  name: string;
  email: string;
  phone: string;
  photo_url: string;
};

export type TemplateStyle = "reference" | "ats" | "modern" | "compact" | "elegant";
export type BulletStyle = "triangle" | "dot" | "dash" | "square" | "none";
export type DensityPreset = "standard" | "compact" | "dense" | "custom";
export type ResumeLanguage = "zh" | "en";

export type ResumeDensity = {
  preset: DensityPreset;
  page_margin_vertical_mm: number;
  page_margin_horizontal_mm: number;
  font_size_pt: number;
  item_title_font_size_pt: number;
  line_height: number;
  paragraph_spacing_percent: number;
  name_contact_gap_mm: number;
};

export type ResumeAppearance = {
  template: TemplateStyle;
  bullet_style: BulletStyle;
  density: ResumeDensity;
};

export type ResumeDocument = {
  id: string;
  revision: number;
  title: string;
  language: ResumeLanguage;
  profile: ResumeProfile;
  appearance: ResumeAppearance;
  sections: ResumeSection[];
  warnings: string[];
  source: { filename: string; format: "md" | "docx" | "manual" | "json"; captured?: boolean };
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
};

export type ResumeSummary = {
  id: string;
  revision: number;
  title: string;
  language: ResumeLanguage;
  source_filename: string;
  section_count: number;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
};

export type LibraryEntry = {
  id: string;
  language: ResumeLanguage;
  section_kind: SectionKind;
  section_title: string;
  item: ResumeItem;
  source_resume_id: string;
  source_resume_title: string;
  source_filename: string;
  created_at: string;
  updated_at: string;
};

export type Material = Pick<LibraryEntry, "language" | "section_kind" | "section_title" | "item">;
export type StoredMaterial = LibraryEntry & { revision: number; deleted_at: string | null };
export type ExchangeFormat = "md" | "json";
