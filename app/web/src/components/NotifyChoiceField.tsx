import { useQuery } from "@tanstack/react-query";
import { get } from "../api";
import type { NotifyChoice, NotifyTarget } from "../types";
import { useT } from "../i18n";

/** Default / muted / only some channels, for an address or a category. Saves through `onChange`. */
export function NotifyChoiceField({ value, onChange, name }: { value: NotifyChoice; onChange: (v: NotifyChoice) => void; name: string }) {
  const t = useT().channels;
  const channels = useQuery({
    queryKey: ["notify-targets"],
    queryFn: () => get<{ targets: NotifyTarget[] }>("/v1/notify-targets").then((r) => r.targets),
  });
  const list = channels.data ?? [];
  const picked = value.target_ids ?? [];
  if (channels.isSuccess && !list.length) return <p className="text-sm text-zinc-500">{t.notifyNoChannel}</p>;
  return (
    <div className="space-y-2 text-sm">
      {(["default", "mute", "only"] as const).map((mode) => (
        <label key={mode} className="flex items-start gap-2">
          <input
            type="radio"
            name={name}
            className="mt-0.5"
            checked={value.mode === mode}
            onChange={() => {
              if (mode === "only") {
                if (list[0]) onChange({ mode, target_ids: picked.length ? picked : [list[0].id] });
              } else onChange({ mode });
            }}
          />
          {mode === "default" ? t.notifyDefault : mode === "mute" ? t.notifyMute : t.notifyOnly}
        </label>
      ))}
      {value.mode === "only" && (
        <div className="ml-6 flex flex-wrap gap-x-4 gap-y-1">
          {list.map((c) => (
            <label key={c.id} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={picked.includes(c.id)}
                onChange={(e) => {
                  const next = e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id);
                  if (next.length) onChange({ mode: "only", target_ids: next });
                }}
              />
              {c.name} <span className="text-xs text-zinc-500">({t.kinds[c.kind] ?? c.kind})</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
