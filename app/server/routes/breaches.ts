import { and, desc, eq, isNull } from "drizzle-orm";
import type { ApiRouter } from "../lib/http.js";
import { addresses, breaches } from "../db/schema.js";
import { notFound } from "../lib/errors.js";
import { breachChecks } from "../services/breaches.js";
import { breachUrl } from "../services/hibp.js";

/** Public data breaches that concern own addresses (Have I Been Pwned). */
export function registerBreaches(r: ApiRouter) {
  r.add(
    {
      method: "get",
      path: "/v1/breaches",
      summary: "Public data breaches that concern own addresses, newest first",
      description:
        "`confirmed`: the address itself is in the breach (domain search). Otherwise its site was breached after the address was created. " +
        "Data from Have I Been Pwned (https://haveibeenpwned.com), CC BY 4.0. `enabled` is false when the server does not check.",
      tags: ["addresses"],
      auth: "user",
    },
    (c) => {
      const d = c.get("deps");
      const rows = d.db
        .select({ b: breaches, site: addresses.siteName })
        .from(breaches)
        .innerJoin(addresses, eq(addresses.id, breaches.addressId))
        .where(and(eq(breaches.userId, c.get("user")!.id), isNull(breaches.dismissedAt)))
        .orderBy(desc(breaches.breachDate))
        .limit(500)
        .all();
      return c.json({
        enabled: breachChecks(d),
        breaches: rows.map(({ b, site }) => ({
          id: b.id,
          address_id: b.addressId,
          site_name: site,
          title: b.title,
          breach_date: b.breachDate,
          data: JSON.parse(b.dataJson) as string[],
          confirmed: b.confirmed,
          url: breachUrl(b.name),
          found_at: b.foundAt,
        })),
      });
    },
  );
  r.add(
    { method: "post", path: "/v1/breaches/:id/dismiss", summary: "Hide a breach that was dealt with", tags: ["addresses"], auth: "user" },
    (c) => {
      const d = c.get("deps");
      const done = d.db
        .update(breaches)
        .set({ dismissedAt: d.now() })
        .where(and(eq(breaches.id, c.req.param("id")!), eq(breaches.userId, c.get("user")!.id)))
        .run().changes;
      if (!done) throw notFound("Breach");
      return c.json({ ok: true });
    },
  );
}
