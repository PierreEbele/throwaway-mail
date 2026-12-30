import { compact, seg, type HttpClient, type RequestOptions } from "../http.js";
import type { Message, SearchResult } from "../types.js";

export type BulkMessageAction = "read" | "archive" | "unarchive" | "delete";
export type BulkMessageScope = "inbox" | "archived" | "read" | "all";

export class Messages {
  constructor(private http: HttpClient) {}

  async get(id: string, opts?: RequestOptions): Promise<Message> {
    return (await this.http.get<{ message: Message }>(`/v1/messages/${seg(id)}`, undefined, opts)).message;
  }

  /** Mail containing every word of `q` in its text, subject or sender, newest first. */
  async search(q: string, p: { limit?: number } = {}, opts?: RequestOptions): Promise<SearchResult[]> {
    return (await this.http.get<{ messages: SearchResult[] }>("/v1/search", { q, limit: p.limit }, opts)).messages;
  }

  async update(id: string, p: { read?: boolean; archived?: boolean; snooze_until?: number | null }, opts?: RequestOptions): Promise<void> {
    await this.http.patch(`/v1/messages/${seg(id)}`, compact(p), opts);
  }

  markRead(id: string, opts?: RequestOptions) {
    return this.update(id, { read: true }, opts);
  }

  /** Takes the mail out of the inbox until `at`; it then comes back unread, with a notification. `null`: now. */
  snooze(id: string, at: Date | number | null, opts?: RequestOptions) {
    return this.update(id, { snooze_until: at === null ? null : Number(at) }, opts);
  }

  /** Mail put off for later, soonest first. */
  async snoozed(opts?: RequestOptions): Promise<SearchResult[]> {
    return (await this.http.get<{ messages: SearchResult[] }>("/v1/snoozed", undefined, opts)).messages;
  }

  /** Content of an attachment, when the server keeps them (`message.attachments[i].id` is not null). */
  async attachment(id: string, attachmentId: string, opts?: RequestOptions): Promise<Uint8Array> {
    const path = `/v1/messages/${seg(id)}/attachments/${seg(attachmentId)}`;
    const res = await this.http.raw({ method: "GET", path, accept: "*/*", ...opts });
    return new Uint8Array(await res.arrayBuffer());
  }

  async delete(id: string, opts?: RequestOptions): Promise<void> {
    await this.http.delete(`/v1/messages/${seg(id)}`, opts);
  }

  /** Bulk action on one address's messages: give either `ids` or `scope`. Returns the affected count. */
  async bulk(
    addressId: string,
    action: BulkMessageAction,
    target: { ids: string[] } | { scope: BulkMessageScope },
    opts?: RequestOptions,
  ): Promise<number> {
    const r = await this.http.post<{ affected: number }>(`/v1/addresses/${seg(addressId)}/messages/bulk`, { action, ...target }, opts);
    return r.affected;
  }

  /** Follows the message's List-Unsubscribe header. */
  async unsubscribe(id: string, p: { block?: boolean } = {}, opts?: RequestOptions) {
    return this.http.post<{ done: boolean; error: string | null; url: string | null; mailto: string | null; blocked: boolean }>(
      `/v1/messages/${seg(id)}/unsubscribe`,
      { block: p.block ?? false },
      opts,
    );
  }
}
