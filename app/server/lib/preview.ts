/** Start of a mail's text on one line, without its URLs (tracking links would fill the whole preview). */
export function textPreview(text: string | null | undefined, max: number): string {
  return (text ?? "")
    .slice(0, 20_000)
    .replace(/https?:\/\/[^\s<>"'\])]+/gi, "")
    .replace(/\(\s*\)|\[\s*\]|<\s*>/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
