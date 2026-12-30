import type { Parcel } from "../types";
import { Badge, CopyButton } from "./ui";
import { useT } from "../i18n";

/** Carrier, number and link to the carrier's site; also shown above the mail that mentions the parcel. */
export function ParcelLine({ p }: { p: Parcel }) {
  const t = useT().parcels;
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm">
      <strong>{t.carriers[p.carrier] ?? p.carrier}</strong>
      <code className="font-mono break-all">{p.number}</code>
      <CopyButton text={p.number} className="btn-ghost px-2 text-xs" />
      {p.url && (
        <a className="btn-secondary px-2 text-xs" href={p.url} target="_blank" rel="noopener noreferrer">
          {t.track}
        </a>
      )}
      {p.delivered_at && <Badge value="verified">{t.delivered}</Badge>}
    </span>
  );
}
