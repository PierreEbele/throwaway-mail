import { compact, type HttpClient, type RequestOptions } from "../http.js";
import type {
  Address,
  AddressSettings,
  AgendaItem,
  Breach,
  Parcel,
  Digest,
  ExportCategory,
  ExportAddress,
  ExportData,
  ImportResult,
  Leak,
} from "../types.js";
import { Keys } from "./misc.js";

export class Account {
  readonly keys: Keys;
  constructor(private http: HttpClient) {
    this.keys = new Keys(http);
  }

  /**
   * New-address settings: local-part format and the expiry / max mails applied when `addresses.create()` does not
   * pass them.
   */
  async addressSettings(opts?: RequestOptions): Promise<AddressSettings> {
    return (await this.http.get<{ settings: AddressSettings }>("/v1/settings/addresses", undefined, opts)).settings;
  }

  /** Replaces the new-address settings (omitted fields take their default). */
  async setAddressSettings(s: Partial<AddressSettings>, opts?: RequestOptions): Promise<AddressSettings> {
    return (await this.http.put<{ settings: AddressSettings }>("/v1/settings/addresses", s, opts)).settings;
  }

  /** Summary of the last `days` days (1–90, default 7). */
  digest(p: { days?: number } = {}, opts?: RequestOptions): Promise<Digest> {
    return this.http.get<Digest>("/v1/digest", { days: p.days }, opts);
  }

  /** Leak history grouped by sender domain, newest first. */
  async leaks(opts?: RequestOptions): Promise<Leak[]> {
    return (await this.http.get<{ leaks: Leak[] }>("/v1/leaks", undefined, opts)).leaks;
  }

  /** Public data breaches that concern own addresses, newest first ([] when the server does not check). */
  async breaches(opts?: RequestOptions): Promise<Breach[]> {
    return (await this.http.get<{ breaches: Breach[] }>("/v1/breaches", undefined, opts)).breaches;
  }

  /** Upcoming invitations, ends of trials and renewals found in the mail, soonest first. */
  async agenda(opts?: RequestOptions): Promise<AgendaItem[]> {
    return (await this.http.get<{ items: AgendaItem[] }>("/v1/agenda", undefined, opts)).items;
  }

  /** Parcels found in the mail. */
  async parcels(opts?: RequestOptions): Promise<Parcel[]> {
    return (await this.http.get<{ parcels: Parcel[] }>("/v1/parcels", undefined, opts)).parcels;
  }

  /** Rejects future mail from `senderDomain` on every address that leaked to it. */
  async blockLeak(senderDomain: string, opts?: RequestOptions): Promise<number> {
    return (await this.http.post<{ affected: number }>("/v1/leaks/block", { sender_domain: senderDomain }, opts)).affected;
  }

  /** Addresses without mail for `days` days (default 30). */
  async staleAddresses(p: { days?: number } = {}, opts?: RequestOptions): Promise<Address[]> {
    return (await this.http.get<{ addresses: Address[] }>("/v1/stale-addresses", { days: p.days }, opts)).addresses;
  }

  cleanupStale(action: "archive" | "delete" | "keep", ids: string[], p: { days?: number } = {}, opts?: RequestOptions) {
    return this.http.post<{ affected: number; skipped: number }>("/v1/stale-addresses", compact({ action, ids, days: p.days }), opts);
  }

  /** Pauses every address (or one category's); `undo` resumes them. */
  async panic(p: { action?: "pause" | "undo"; categoryId?: string | null } = {}, opts?: RequestOptions): Promise<number> {
    return (
      await this.http.post<{ affected: number }>("/v1/panic", compact({ action: p.action ?? "pause", category_id: p.categoryId }), opts)
    ).affected;
  }

  /** Categories and addresses as JSON (no messages). */
  export(opts?: RequestOptions): Promise<ExportData> {
    return this.http.get<ExportData>("/v1/export", undefined, opts);
  }

  import(data: { categories?: ExportCategory[]; addresses?: ExportAddress[] }, opts?: RequestOptions): Promise<ImportResult> {
    return this.http.post<ImportResult>("/v1/import", { categories: data.categories ?? [], addresses: data.addresses ?? [] }, opts);
  }
}
