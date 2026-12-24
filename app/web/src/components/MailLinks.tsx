import { useMemo } from "react";
import { shortUrl, splitLinks } from "../mailText";
import { hostOf } from "../util";
import { CopyButton } from "./ui";

/** Plain-text body of a mail: its URLs are clickable and shown short (the whole URL is in the tooltip). */
export function MailText({ text }: { text: string }) {
  const parts = useMemo(() => splitLinks(text), [text]);
  return parts.map((p, i) =>
    p.url ? (
      <a
        key={i}
        href={p.url}
        title={p.url}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="break-all text-blue-700 underline underline-offset-2 dark:text-blue-400"
      >
        {p.text}
      </a>
    ) : (
      p.text
    ),
  );
}

/** Links found in a mail: what the button said, and the site it really goes to. */
export function LinkList({ links, copyLabel }: { links: Array<{ url: string; label: string | null }>; copyLabel?: string }) {
  return (
    <ul className="mt-1 divide-y divide-zinc-200 dark:divide-zinc-800">
      {links.map((l) => (
        <li key={l.url} className="flex items-center gap-2 py-1.5 text-sm">
          <a href={l.url} target="_blank" rel="noopener noreferrer nofollow" className="group/link min-w-0 flex-1" title={l.url}>
            <span className="block truncate font-medium underline-offset-2 group-hover/link:underline">{l.label || shortUrl(l.url)}</span>
            {l.label && <span className="block truncate text-xs text-zinc-500">{hostOf(l.url)}</span>}
          </a>
          <CopyButton text={l.url} label={copyLabel} className="btn-ghost shrink-0 px-2 py-0.5 text-xs" />
        </li>
      ))}
    </ul>
  );
}
