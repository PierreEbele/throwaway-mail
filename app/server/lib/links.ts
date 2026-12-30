import type { Deps } from "../context.js";

/** Public URL of the app, without a trailing slash. */
export const appUrl = (deps: Pick<Deps, "config">) => deps.config.APP_URL.replace(/\/$/, "");

/** Page of an address, or of one of its mails. */
export const addressUrl = (deps: Pick<Deps, "config">, addressId: string, messageId?: string | null) =>
  `${appUrl(deps)}/addresses/${addressId}${messageId ? `?message=${messageId}` : ""}`;
