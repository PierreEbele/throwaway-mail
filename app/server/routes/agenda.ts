import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { ApiRouter, Ctx } from "../lib/http.js";
import { addresses, agendaItems, users } from "../db/schema.js";
import { randomString } from "../lib/crypto.js";
import { badRequest, notFound } from "../lib/errors.js";
import { buildIcs } from "../lib/ics.js";
import { isAhead } from "../services/agenda.js";
import type { Deps } from "../context.js";

const rowsOf = (d: Deps, userId: string) =>
  d.db
    .select({ e: agendaItems, site: addresses.siteName })
    .from(agendaItems)
    .innerJoin(addresses, eq(addresses.id, agendaItems.addressId))
    .where(eq(agendaItems.userId, userId))
    .orderBy(asc(agendaItems.startsAt))
    .limit(1000)
    .all()
    .filter(({ e }) => isAhead(e, d.now()));

/** Invitations and deadlines found in the mail, and the private calendar feed. */
export function registerAgenda(r: ApiRouter) {
  r.add(
    {
      method: "get",
      path: "/v1/agenda",
      summary: "Upcoming entries found in own mail, soonest first, and the token of the calendar feed",
      description:
        "`kind`: `event` (an invitation), `trial_end` or `renewal` (found in the text, added by themselves). `status`: `proposed` (an invitation not added yet), `added` (in the calendar feed), `dismissed` or `cancelled` (by its sender). " +
        "`day` is set for all-day entries.",
      tags: ["agenda"],
      auth: "user",
    },
    (c) => {
      const user = c.get("user")!;
      return c.json({
        feed_token: user.calendarToken,
        reminder_days: user.deadlineReminderDays,
        items: rowsOf(c.get("deps"), user.id).map(({ e, site }) => ({
          id: e.id,
          kind: e.kind,
          status: e.status,
          title: e.title,
          location: e.location,
          starts_at: e.startsAt,
          ends_at: e.endsAt,
          day: e.day,
          recurring: !!e.rrule,
          sender: e.sender,
          address_id: e.addressId,
          site_name: site,
          message_id: e.messageId,
        })),
      });
    },
  );

  r.add(
    {
      method: "put",
      path: "/v1/agenda/reminder",
      summary: "Choose how many days before the end of a trial or a renewal its reminder is sent (0: none)",
      tags: ["agenda"],
      auth: "user",
      body: z.object({ days: z.number().int().min(0).max(30) }),
    },
    (c, { body }) => {
      c.get("deps")
        .db.update(users)
        .set({ deadlineReminderDays: body.days })
        .where(eq(users.id, c.get("user")!.id))
        .run();
      return c.json({ reminder_days: body.days });
    },
  );

  const owned = (c: Ctx) => {
    const row = c
      .get("deps")
      .db.select()
      .from(agendaItems)
      .where(and(eq(agendaItems.id, c.req.param("id")!), eq(agendaItems.userId, c.get("user")!.id)))
      .get();
    if (!row) throw notFound("Agenda entry");
    return row;
  };
  r.add(
    {
      method: "patch",
      path: "/v1/agenda/:id",
      summary: "Add an entry to the calendar feed, or dismiss it",
      description: "Nothing is sent to the organiser.",
      tags: ["agenda"],
      auth: "user",
      body: z.object({ status: z.enum(["added", "dismissed"]) }),
    },
    (c, { body }) => {
      const d = c.get("deps");
      const e = owned(c);
      if (e.status === "cancelled" && body.status === "added") throw badRequest("The organiser cancelled this event");
      d.db.update(agendaItems).set({ status: body.status, updatedAt: d.now() }).where(eq(agendaItems.id, e.id)).run();
      return c.json({ ok: true });
    },
  );

  r.add(
    {
      method: "post",
      path: "/v1/agenda/feed",
      summary: "Enable, renew or disable the private calendar feed",
      description: "The feed is `/feeds/calendar/<token>.ics`: anyone with the URL can read the agenda.",
      tags: ["agenda"],
      auth: "user",
      body: z.object({ enabled: z.boolean() }),
    },
    (c, { body }) => {
      const token = body.enabled ? randomString(32).toLowerCase() : null;
      c.get("deps")
        .db.update(users)
        .set({ calendarToken: token })
        .where(eq(users.id, c.get("user")!.id))
        .run();
      return c.json({ feed_token: token });
    },
  );

  r.add(
    {
      method: "get",
      path: "/feeds/calendar/:file",
      summary: "Private calendar feed (<token>.ics) of the entries added to the agenda",
      tags: ["agenda"],
      auth: "none",
    },
    (c) => {
      const d = c.get("deps");
      const m = /^([a-z0-9]{32})\.ics$/.exec(c.req.param("file")!);
      const user =
        m &&
        d.db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.calendarToken, m[1]!), eq(users.disabled, false)))
          .get();
      if (!user) throw notFound("Feed");
      const base = d.config.APP_URL.replace(/\/$/, "");
      const events = rowsOf(d, user.id)
        .filter(({ e }) => e.status === "added")
        .map(({ e, site }) => ({
          ...e,
          url: `${base}/addresses/${e.addressId}${e.messageId ? `?message=${e.messageId}` : ""}`,
          description: [site, e.sender].filter(Boolean).join(" · "),
        }));
      c.header("cache-control", "private, max-age=300");
      c.header("x-robots-tag", "noindex");
      return c.body(buildIcs("Throwaway Mail", events), 200, { "content-type": "text/calendar; charset=utf-8" });
    },
  );
}
