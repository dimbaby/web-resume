import type { ResumeLanguage } from "./types";

export const RESUME_LANGUAGE_OPTIONS: Array<{
  value: ResumeLanguage;
  label: string;
  shortLabel: string;
}> = [
  { value: "zh", label: "中文简历", shortLabel: "中文" },
  { value: "en", label: "English resume", shortLabel: "English" },
];

export function resumeLanguageLabel(
  language: ResumeLanguage,
  short = false,
) {
  const option = RESUME_LANGUAGE_OPTIONS.find((value) => value.value === language);
  return short ? option?.shortLabel ?? "中文" : option?.label ?? "中文简历";
}
