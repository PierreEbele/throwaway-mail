import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { get, put } from "../../api";
import type { QuietHours } from "../../types";
import { ErrorText, Toggle, useToast } from "../../components/ui";
import { useT } from "../../i18n";

const zones = (): string[] => {
  try {
    return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("timeZone");
  } catch {
    return [Intl.DateTimeFormat().resolvedOptions().timeZone];
  }
};

/** No notification during a time range, except codes, leaks and system alerts. */
export function QuietHoursCard() {
  const t = useT().channels;
  const toast = useToast();
  const q = useQuery({
    queryKey: ["quiet-hours"],
    queryFn: () => get<{ quiet_hours: QuietHours }>("/v1/settings/notifications").then((r) => r.quiet_hours),
  });
  const [v, setV] = useState<QuietHours | null>(null);
  useEffect(() => {
    if (q.data && !v) setV(q.data.enabled ? q.data : { ...q.data, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || q.data.tz });
  }, [q.data, v]);
  const save = useMutation({
    mutationFn: (next: QuietHours) => put("/v1/settings/notifications", { quiet_hours: next }),
    onSuccess: () => toast(t.quietSaved, "success"),
  });
  if (!v) return null;
  const update = (patch: Partial<QuietHours>) => {
    const next = { ...v, ...patch };
    setV(next);
    save.mutate(next);
  };
  return (
    <div className="card mt-4 max-w-xl space-y-3 p-5 text-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold">{t.quietTitle}</h2>
          <p className="text-zinc-500">{t.quietHelp}</p>
        </div>
        <Toggle checked={v.enabled} onChange={(enabled) => update({ enabled })} label={t.quietEnable} />
      </div>
      {v.enabled && (
        <div className="flex flex-wrap items-end gap-3">
          <label>
            <span className="label">{t.from}</span>
            <input
              type="time"
              className="input w-auto"
              value={v.start}
              onChange={(e) => e.target.value && update({ start: e.target.value })}
            />
          </label>
          <label>
            <span className="label">{t.to}</span>
            <input type="time" className="input w-auto" value={v.end} onChange={(e) => e.target.value && update({ end: e.target.value })} />
          </label>
          <label className="w-full">
            <span className="label">{t.timezone}</span>
            <select className="input" value={v.tz} onChange={(e) => update({ tz: e.target.value })}>
              {zones().map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </label>
          <label className="flex w-full items-center gap-2">
            <input type="checkbox" checked={v.summary} onChange={(e) => update({ summary: e.target.checked })} />
            {t.quietSummary}
          </label>
        </div>
      )}
      <ErrorText error={save.error} />
    </div>
  );
}
