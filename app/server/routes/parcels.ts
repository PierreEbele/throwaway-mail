import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { ApiRouter, Ctx } from "../lib/http.js";
import { addresses, messages, parcels } from "../db/schema.js";
import { notFound } from "../lib/errors.js";
import { trackingUrl } from "../parser/parcels.js";

/** Parcels found in the user's mail. */
export function registerParcels(r: ApiRouter) {
  const list = (c: Ctx) =>
    c
      .get("deps")
      .db.select({ p: parcels, site: addresses.siteName, subject: messages.subject })
      .from(parcels)
      .innerJoin(addresses, eq(addresses.id, parcels.addressId))
      .leftJoin(messages, eq(messages.id, parcels.messageId))
      .where(eq(parcels.userId, c.get("user")!.id))
      .orderBy(sql`${parcels.deliveredAt} is not null`, desc(parcels.lastAt))
      .limit(500)
      .all()
      .map(({ p, site, subject }) => ({
        id: p.id,
        carrier: p.carrier,
        number: p.number,
        /** The carrier's tracking page; null when the carrier is not known. */
        url: trackingUrl(p.carrier, p.number),
        address_id: p.addressId,
        site_name: site,
        /** Last mail about it (null: deleted since). */
        message_id: p.messageId,
        subject,
        first_at: p.firstAt,
        last_at: p.lastAt,
        delivered_at: p.deliveredAt,
      }));
  const owned = (c: Ctx) => {
    const row = c
      .get("deps")
      .db.select()
      .from(parcels)
      .where(and(eq(parcels.id, c.req.param("id")!), eq(parcels.userId, c.get("user")!.id)))
      .get();
    if (!row) throw notFound("Parcel");
    return row;
  };

  r.add(
    {
      method: "get",
      path: "/v1/parcels",
      summary: "Parcels found in own mail: those on their way first",
      description:
        "Read from the mail only: the app never asks the carrier. Delivered parcels are kept 30 days, the others 90 days after the last mail about them.",
      tags: ["parcels"],
      auth: "user",
    },
    (c) => c.json({ parcels: list(c) }),
  );

  r.add(
    {
      method: "patch",
      path: "/v1/parcels/:id",
      summary: "Mark a parcel as delivered, or not",
      tags: ["parcels"],
      auth: "user",
      body: z.object({ delivered: z.boolean() }),
    },
    (c, { body }) => {
      const d = c.get("deps");
      const p = owned(c);
      d.db
        .update(parcels)
        .set({ deliveredAt: body.delivered ? (p.deliveredAt ?? d.now()) : null })
        .where(eq(parcels.id, p.id))
        .run();
      return c.json({ ok: true });
    },
  );

  r.add({ method: "delete", path: "/v1/parcels/:id", summary: "Forget a parcel", tags: ["parcels"], auth: "user" }, (c) => {
    c.get("deps")
      .db.delete(parcels)
      .where(eq(parcels.id, owned(c).id))
      .run();
    return c.json({ ok: true });
  });
}
