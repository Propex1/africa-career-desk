import { jobDescriptionQuality } from "./job-description-quality.ts";
import type { Draft } from "./research-review.ts";

// Older preview packets can contain only a summary. Never fill gaps from the title.
export function draftContentCheck(draft: Draft) {
  const board = (draft as Draft & {board?: Record<string,unknown>}).board;
  const bullets = (values: unknown): string[] =>
    Array.isArray(values) ? values.filter((s): s is string => typeof s === "string" && !!s.trim()) : [];
  const content = {
    summary: draft.summary,
    aboutRole: typeof board?.aboutRole === "string" ? board.aboutRole : undefined,
    responsibilities: bullets(board?.responsibilities),
    requirements: bullets(board?.requirements),
  };
  const {errors,warnings} = jobDescriptionQuality(content);
  return {content, errors, warnings, clear: !errors.length && !warnings.length};
}
