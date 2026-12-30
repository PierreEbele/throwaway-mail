import { z } from "zod";

/** PAPERLESS_ROUTES: which addresses are filed in Paperless-ngx, with whose token. */
export const routesSchema = z
  .array(
    z
      .object({
        address: z.string().email().toLowerCase(),
        token: z.string().min(1),
        tags: z.array(z.number().int().positive()).default([]),
        content: z.enum(["attachments", "mail", "both"]).default("attachments"),
      })
      .strict(),
  )
  .refine((r) => new Set(r.map((x) => x.address)).size === r.length, "an address is listed twice");
export type PaperlessRoute = z.infer<typeof routesSchema>[number];
