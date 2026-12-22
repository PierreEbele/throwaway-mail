import { compact, seg, type HttpClient, type RequestOptions } from "../http.js";
import type {
  ApiKey,
  CreateApiKeyOptions,
  Destination,
  Directory,
  NotifyEvent,
  NotifyKind,
  NotifyOptions,
  NotifyScope,
  NotifyTarget,
  QuietHours,
  Share,
  ShareVisit,
  SmartFolder,
  WebhookDelivery,
} from "../types.js";

export class SmartFolders {
  constructor(private http: HttpClient) {}
  async list(opts?: RequestOptions): Promise<SmartFolder[]> {
    return (await this.http.get<{ searches: SmartFolder[] }>("/v1/saved-searches", undefined, opts)).searches;
  }
  /** `params` are `GET /v1/addresses` query parameters in their API (snake_case) form, e.g. `{ has_code: "true" }`. */
  async create(name: string, params: Record<string, string>, opts?: RequestOptions): Promise<SmartFolder> {
    return (await this.http.post<{ search: SmartFolder }>("/v1/saved-searches", { name, params }, opts)).search;
  }
  async delete(id: string, opts?: RequestOptions): Promise<void> {
    await this.http.delete(`/v1/saved-searches/${seg(id)}`, opts);
  }
}

export class Directories {
  constructor(private http: HttpClient) {}
  async list(opts?: RequestOptions): Promise<Directory[]> {
    return (await this.http.get<{ directories: Directory[] }>("/v1/directories", undefined, opts)).directories;
  }
  async create(name: string, opts?: RequestOptions): Promise<Directory> {
    return (await this.http.post<{ directory: Directory }>("/v1/directories", { name }, opts)).directory;
  }
  /** Addresses created through the directory are kept. */
  async delete(id: string, opts?: RequestOptions): Promise<void> {
    await this.http.delete(`/v1/directories/${seg(id)}`, opts);
  }
}

export class Destinations {
  constructor(private http: HttpClient) {}
  async list(opts?: RequestOptions): Promise<Destination[]> {
    return (await this.http.get<{ destinations: Destination[] }>("/v1/destinations", undefined, opts)).destinations;
  }
  async create(email: string, opts?: RequestOptions): Promise<Destination> {
    return (await this.http.post<{ destination: Destination }>("/v1/destinations", { email }, opts)).destination;
  }
  /** Sets or clears (`null`) the PGP public key used to encrypt forwarded mail. */
  async update(id: string, p: { pgpPublicKey?: string | null; pgpHideSubject?: boolean }, opts?: RequestOptions): Promise<Destination> {
    const body = compact({ pgp_public_key: p.pgpPublicKey, pgp_hide_subject: p.pgpHideSubject });
    return (await this.http.patch<{ destination: Destination }>(`/v1/destinations/${seg(id)}`, body, opts)).destination;
  }
  async refresh(id: string, opts?: RequestOptions): Promise<Destination> {
    return (await this.http.post<{ destination: Destination }>(`/v1/destinations/${seg(id)}/refresh`, {}, opts)).destination;
  }
  async resendVerification(id: string, opts?: RequestOptions): Promise<Destination> {
    return (await this.http.post<{ destination: Destination }>(`/v1/destinations/${seg(id)}/resend`, {}, opts)).destination;
  }
  async delete(id: string, opts?: RequestOptions): Promise<void> {
    await this.http.delete(`/v1/destinations/${seg(id)}`, opts);
  }
}

export interface NotifyTargetParams {
  name?: string;
  url?: string;
  token?: string;
  chatId?: string;
  events?: NotifyEvent[];
  enabled?: boolean;
  /** Own texts with variables such as `{site}` or `{code}`; null: the built-in text. */
  titleTemplate?: string | null;
  bodyTemplate?: string | null;
  options?: NotifyOptions;
  /** null: every address. */
  scope?: NotifyScope | null;
  codesOnly?: boolean;
  /** 0 turns grouping off. */
  groupSeconds?: number;
}

const notifyBody = (p: NotifyTargetParams) =>
  compact({
    name: p.name,
    url: p.url,
    token: p.token,
    chat_id: p.chatId,
    events: p.events,
    enabled: p.enabled,
    title_template: p.titleTemplate,
    body_template: p.bodyTemplate,
    options: p.options,
    scope: p.scope,
    codes_only: p.codesOnly,
    group_seconds: p.groupSeconds,
  });

export class Notifications {
  constructor(private http: HttpClient) {}
  async list(opts?: RequestOptions): Promise<NotifyTarget[]> {
    return (await this.http.get<{ targets: NotifyTarget[] }>("/v1/notify-targets", undefined, opts)).targets;
  }
  async create(p: NotifyTargetParams & { kind: NotifyKind; name: string }, opts?: RequestOptions): Promise<NotifyTarget> {
    const { enabled: _e, ...rest } = p;
    return (await this.http.post<{ target: NotifyTarget }>("/v1/notify-targets", { kind: p.kind, ...notifyBody(rest) }, opts)).target;
  }
  async update(id: string, p: NotifyTargetParams, opts?: RequestOptions): Promise<NotifyTarget> {
    return (await this.http.patch<{ target: NotifyTarget }>(`/v1/notify-targets/${seg(id)}`, notifyBody(p), opts)).target;
  }
  async delete(id: string, opts?: RequestOptions): Promise<void> {
    await this.http.delete(`/v1/notify-targets/${seg(id)}`, opts);
  }
  /** Sends a test notification; resolves with the server's delivery result. */
  test(id: string, opts?: RequestOptions): Promise<Record<string, unknown>> {
    return this.http.post(`/v1/notify-targets/${seg(id)}/test`, {}, opts);
  }
  /** Recent deliveries of a webhook target, newest first. */
  async deliveries(id: string, p: { limit?: number } = {}, opts?: RequestOptions): Promise<WebhookDelivery[]> {
    return (await this.http.get<{ deliveries: WebhookDelivery[] }>(`/v1/notify-targets/${seg(id)}/deliveries`, { limit: p.limit }, opts))
      .deliveries;
  }
  /** Sends a delivery again (same event id). */
  async resend(id: string, deliveryId: string, opts?: RequestOptions): Promise<{ ok: boolean; error?: string; delivery: WebhookDelivery }> {
    return this.http.post(`/v1/notify-targets/${seg(id)}/deliveries/${seg(deliveryId)}/resend`, {}, opts);
  }
  /** Resumes a webhook paused after repeated failures. */
  async resume(id: string, opts?: RequestOptions): Promise<NotifyTarget> {
    return (await this.http.post<{ target: NotifyTarget }>(`/v1/notify-targets/${seg(id)}/resume`, {}, opts)).target;
  }
  async quietHours(opts?: RequestOptions): Promise<QuietHours> {
    return (await this.http.get<{ quiet_hours: QuietHours }>("/v1/settings/notifications", undefined, opts)).quiet_hours;
  }
  /** During quiet hours only codes, leaks and system alerts are sent (webhooks are not affected). */
  async setQuietHours(q: QuietHours, opts?: RequestOptions): Promise<QuietHours> {
    return (await this.http.put<{ quiet_hours: QuietHours }>("/v1/settings/notifications", { quiet_hours: q }, opts)).quiet_hours;
  }
}

export interface ShareParams {
  name?: string | null;
  addressIds?: string[];
  /** At least 6 characters; null removes it. */
  password?: string | null;
  /** null: never expires. */
  expiresInDays?: number | null;
  /** Visitors get the verification codes, not the mail. */
  codesOnly?: boolean;
  /** Only mail received from now on, closed 15 minutes after the first code. `true` on a used share reopens it. */
  singleUse?: boolean;
}

const shareBody = (p: ShareParams) =>
  compact({
    name: p.name,
    address_ids: p.addressIds,
    password: p.password,
    expires_in_days: p.expiresInDays,
    codes_only: p.codesOnly,
    single_use: p.singleUse,
  });

/** Read-only links to addresses. An admin must turn sharing on for the server first. */
export class Shares {
  constructor(private http: HttpClient) {}
  async list(opts?: RequestOptions): Promise<Share[]> {
    return (await this.http.get<{ shares: Share[] }>("/v1/shares", undefined, opts)).shares;
  }
  /** Give one of `addressIds`, `categoryId` or `domainId` (every address you have on it, now and later). */
  async create(p: ShareParams & { categoryId?: string; domainId?: string }, opts?: RequestOptions): Promise<Share> {
    return (
      await this.http.post<{ share: Share }>(
        "/v1/shares",
        { ...shareBody(p), ...compact({ category_id: p.categoryId, domain_id: p.domainId }) },
        opts,
      )
    ).share;
  }
  /** `newLink` replaces the link; a new link or password signs every visitor out. */
  async update(id: string, p: ShareParams & { newLink?: boolean }, opts?: RequestOptions): Promise<Share> {
    const body = { ...shareBody(p), ...compact({ new_link: p.newLink }) };
    return (await this.http.patch<{ share: Share }>(`/v1/shares/${seg(id)}`, body, opts)).share;
  }
  async delete(id: string, opts?: RequestOptions): Promise<void> {
    await this.http.delete(`/v1/shares/${seg(id)}`, opts);
  }
  /** Who opened the link and when, newest first. */
  async visits(id: string, p: { limit?: number } = {}, opts?: RequestOptions): Promise<ShareVisit[]> {
    return (await this.http.get<{ visits: ShareVisit[] }>(`/v1/shares/${seg(id)}/visits`, { limit: p.limit }, opts)).visits;
  }
}

export class Keys {
  constructor(private http: HttpClient) {}
  async list(opts?: RequestOptions): Promise<ApiKey[]> {
    return (await this.http.get<{ keys: ApiKey[] }>("/v1/keys", undefined, opts)).keys;
  }
  /** The secret (`key`) is only returned here, once. */
  /** Read-only and address-restricted keys get 403 here. */
  async create(name: string, scope?: CreateApiKeyOptions, opts?: RequestOptions): Promise<{ key: string; apiKey: ApiKey }> {
    const r = await this.http.post<{ key: string; api_key: ApiKey }>("/v1/keys", { name, ...scope }, opts);
    return { key: r.key, apiKey: r.api_key };
  }
  async revoke(id: string, opts?: RequestOptions): Promise<void> {
    await this.http.delete(`/v1/keys/${seg(id)}`, opts);
  }
}
