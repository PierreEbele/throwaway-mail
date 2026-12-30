import { useQuery } from "@tanstack/react-query";
import { get } from "../api";
import type { PaperlessContent, PaperlessSettings } from "../types";
import { useT } from "../i18n";

export function usePaperlessSettings() {
  return useQuery({
    queryKey: ["paperless-settings"],
    queryFn: () => get<{ paperless: PaperlessSettings }>("/v1/paperless").then((r) => r.paperless),
  });
}

/** Tags of the server; null when the token may not list them (then given by id). */
export function usePaperlessTags(enabled: boolean) {
  return useQuery({
    queryKey: ["paperless-tags"],
    enabled,
    staleTime: 5 * 60_000,
    queryFn: () =>
      get<{ readable: boolean; tags: Array<{ id: number; name: string }> }>("/v1/paperless/tags").then((r) => (r.readable ? r.tags : null)),
  });
}

const parseIds = (v: string) => [
  ...new Set(
    v
      .split(/[^0-9]+/)
      .map(Number)
      .filter((n) => n > 0),
  ),
];

/** What is filed and with which tags: for an address, and for a rule. */
export function PaperlessFields({
  content,
  tags,
  onChange,
  enabled,
}: {
  content: PaperlessContent;
  tags: number[];
  onChange: (v: { content: PaperlessContent; tags: number[] }) => void;
  /** The user is connected: their tags can be listed. */
  enabled: boolean;
}) {
  const t = useT().paperless;
  const list = usePaperlessTags(enabled).data;
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm">
      <select
        aria-label={t.content}
        className="input w-auto"
        value={content}
        onChange={(e) => onChange({ tags, content: e.target.value as PaperlessContent })}
      >
        {(["attachments", "mail", "both"] as const).map((k) => (
          <option key={k} value={k}>
            {t.contents[k]}
          </option>
        ))}
      </select>
      {list ? (
        <details className="relative">
          <summary className="btn-secondary cursor-pointer">
            {tags.length ? tags.map((id) => list.find((x) => x.id === id)?.name ?? `#${id}`).join(", ") : t.noTags}
          </summary>
          <span className="card absolute z-20 mt-1 flex max-h-60 min-w-48 flex-col gap-1 overflow-y-auto p-3 shadow-lg" aria-label={t.tags}>
            {list.map((x) => (
              <label key={x.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={tags.includes(x.id)}
                  onChange={(e) => onChange({ content, tags: e.target.checked ? [...tags, x.id] : tags.filter((id) => id !== x.id) })}
                />
                {x.name}
              </label>
            ))}
          </span>
        </details>
      ) : (
        <input
          aria-label={t.tagIds}
          placeholder={t.tagIds}
          className="input w-48"
          defaultValue={tags.join(", ")}
          onBlur={(e) => onChange({ content, tags: parseIds(e.target.value) })}
        />
      )}
    </span>
  );
}
