import { and, eq, isNull, or } from "drizzle-orm";
import type { Deps } from "../context.js";
import { shareAddresses, shareSubscriptions, shares, users, type Address } from "../db/schema.js";
import { safeFetchNoRedirect } from "../lib/outbound.js";
import { parseList } from "../lib/senders.js";
import { getState } from "./state.js";
import { webPushRequestFor } from "./webpush.js";

/** Same switch as routes/shares.ts (kept here to avoid an import cycle). */
const sharingOn = (deps: Pick<Deps, "db">) => getState<{ enabled: boolean }>(deps, "sharing")?.enabled ?? false;

/**
 * Web Push to the visitors of every live share that includes this address and asked to be told (all mail, or only
 * mail with a code, possibly only some of the shared addresses). The link opens the share page; dead subscriptions
 * (404 / 410 from the push service) are dropped.
 */
export async function notifyShareVisitors(
  deps: Deps,
  address: Address,
  m: { subject: string | null; from: string | null; code: string | null },
): Promise<void> {
  if (!sharingOn(deps) || address.isUnassigned) return;
  const now = deps.now();
  const list = deps.db
    .selectDistinct({ s: shares })
    .from(shares)
    .innerJoin(users, eq(users.id, shares.userId))
    .leftJoin(shareAddresses, eq(shareAddresses.shareId, shares.id))
    .where(
      and(
        eq(shares.userId, address.userId),
        eq(users.disabled, false),
        or(eq(shareAddresses.addressId, address.id), address.categoryId ? eq(shares.categoryId, address.categoryId) : isNull(shares.id)),
      ),
    )
    .all()
    .map((r) => r.s)
    .filter((s) => s.expiresAt === null || s.expiresAt > now);
  const base = deps.config.APP_URL.replace(/\/$/, "");
  const jobs: Promise<void>[] = [];
  for (const s of list) {
    const subs = deps.db.select().from(shareSubscriptions).where(eq(shareSubscriptions.shareId, s.id)).all();
    for (const sub of subs) {
      if (sub.mode === "codes" && !m.code) continue;
      const only = parseList(sub.addressIdsJson);
      if (sub.addressIdsJson && !only.includes(address.id)) continue;
      const payload = {
        title: m.code ? `Code ${m.code} · ${address.siteName}` : `New mail · ${address.siteName}`,
        body: `${m.from ?? "?"}: ${m.subject ?? "(no subject)"}`,
        url: `${base}/s#${s.token}`,
        tag: `share-${s.id}`,
        ...(m.code
          ? {
              code: m.code,
              actions: [
                { action: "copy" as const, title: "Copy code" },
                { action: "open" as const, title: "Open" },
              ],
            }
          : {}),
      };
      jobs.push(
        (async () => {
          try {
            const { url, init } = webPushRequestFor(
              deps,
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              payload,
              !!m.code,
            );
            const res = await safeFetchNoRedirect(deps, url, init, { allowPrivate: false, timeoutMs: 8000 });
            await res.body?.cancel().catch(() => {});
            if (res.status === 404 || res.status === 410) deps.db.delete(shareSubscriptions).where(eq(shareSubscriptions.id, sub.id)).run();
          } catch (err) {
            deps.logger.warn("share push failed", { share_id: s.id, err: (err as Error).message.slice(0, 200) });
          }
        })(),
      );
    }
  }
  await Promise.all(jobs);
}
