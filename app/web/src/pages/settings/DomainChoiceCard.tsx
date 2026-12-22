import { useQuery, useQueryClient } from "@tanstack/react-query";
import { del, get, patch } from "../../api";
import { useAuth } from "../../auth";
import { useToast } from "../../components/ui";
import { formatNumber, timeAgo } from "../../util";
import { useT } from "../../i18n";

interface Rejection {
  id: string;
  site: string;
  domain: string;
  created_at: number;
}

/** Domain choice for new addresses, the "no mail yet" delay, and the sites that rejected one of the domains. */
export function DomainChoiceCard() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const t = useT().addressPrefs.domains;
  const tc = useT().common;
  const rejections = useQuery({
    queryKey: ["site-rejections"],
    queryFn: () => get<{ rejections: Rejection[] }>("/v1/site-rejections").then((r) => r.rejections),
  });
  const save = (body: Record<string, unknown>) =>
    patch("/v1/auth/me/preferences", body).then(
      () => {
        qc.invalidateQueries({ queryKey: ["me"] });
        toast(tc.saved, "success");
      },
      (e: Error) => toast(e.message, "error"),
    );
  const forget = (id: string) =>
    del(`/v1/site-rejections/${id}`).then(
      () => qc.invalidateQueries({ queryKey: ["site-rejections"] }),
      (e: Error) => toast(e.message, "error"),
    );
  if (!user) return null;
  return (
    <div className="card mt-4 max-w-xl space-y-3 p-5 text-sm">
      <h2 className="font-semibold">{t.title}</h2>
      <div>
        <label htmlFor="pref-domain-choice" className="label">
          {t.whenNone}
        </label>
        <select
          id="pref-domain-choice"
          className="input"
          value={user.domain_choice}
          onChange={(e) => save({ domain_choice: e.target.value })}
        >
          <option value="first">{t.first}</option>
          <option value="random">{t.random}</option>
          <option value="rotate">{t.rotate}</option>
        </select>
        <p className="mt-1 text-xs text-zinc-500">{t.skipped}</p>
      </div>
      <div>
        <label htmlFor="pref-no-mail" className="label">
          {t.noMail}
        </label>
        <input
          id="pref-no-mail"
          type="number"
          min={0}
          max={1440}
          className="input w-32"
          defaultValue={user.no_mail_warn_minutes}
          onBlur={(e) => Number(e.target.value) !== user.no_mail_warn_minutes && save({ no_mail_warn_minutes: Number(e.target.value) })}
        />
      </div>
      <div>
        <h3 className="font-medium">{t.rejectedTitle}</h3>
        {!rejections.data?.length ? (
          <p className="text-zinc-500">{t.noneReported}</p>
        ) : (
          <ul className="mt-1 divide-y divide-zinc-200 dark:divide-zinc-800">
            {rejections.data.map((r) => (
              <li key={r.id} className="flex items-center gap-2 py-1">
                <span className="flex-1">
                  <strong>{r.site}</strong> {t.rejected} <code className="font-mono">@{r.domain}</code>{" "}
                  <span className="text-zinc-500">{timeAgo(r.created_at)}</span>
                </span>
                <button className="btn-secondary px-2 py-0.5 text-xs" onClick={() => forget(r.id)}>
                  {t.forget}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Admin: which sites reject which domains, all users together. */
export function SiteRejectionsCard() {
  const q = useQuery({
    queryKey: ["admin-site-rejections"],
    queryFn: () =>
      get<{ rejections: Array<{ site: string; domain: string; reports: number; last_at: number }> }>("/v1/admin/site-rejections").then(
        (r) => r.rejections,
      ),
  });
  const t = useT().addressPrefs.domains;
  return (
    <div className="card mt-6 p-5 text-sm" data-testid="site-rejections">
      <h2 className="font-semibold">{t.adminTitle}</h2>
      <p className="text-zinc-500">{t.adminHelp}</p>
      {!q.data?.length ? (
        <p className="mt-2 text-zinc-500">{t.noReport}</p>
      ) : (
        <table className="mt-2 w-full text-left rtable">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="py-1">{t.site}</th>
              <th>{t.domain}</th>
              <th>{t.reports}</th>
              <th>{t.last}</th>
            </tr>
          </thead>
          <tbody>
            {q.data.map((r) => (
              <tr key={`${r.site}|${r.domain}`} className="border-t border-zinc-200 dark:border-zinc-800">
                <td data-label={t.site} className="py-1">
                  {r.site}
                </td>
                <td data-label={t.domain} className="font-mono">
                  @{r.domain}
                </td>
                <td data-label={t.reports}>{formatNumber(r.reports)}</td>
                <td data-label={t.last} className="text-zinc-500">
                  {timeAgo(r.last_at)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
