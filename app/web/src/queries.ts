import { useQuery, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { get } from "./api";
import type { AgendaItem, Breach, Parcel, Share, SnoozedMessage } from "./types";

/** Shares of the signed-in user and whether sharing is turned on for the server (cached for the menus). */
export function useShares() {
  return useQuery({ queryKey: ["shares"], queryFn: () => get<{ enabled: boolean; shares: Share[] }>("/v1/shares"), staleTime: 60_000 });
}

/** Mail put off for later, all addresses together. */
export function useSnoozed(enabled = true) {
  return useQuery({
    queryKey: ["snoozed"],
    enabled,
    queryFn: () => get<{ messages: SnoozedMessage[] }>("/v1/snoozed").then((r) => r.messages),
  });
}

/** Parcels found in the mail, those on their way first. */
export function useParcels(enabled = true) {
  return useQuery({ queryKey: ["parcels"], enabled, queryFn: () => get<{ parcels: Parcel[] }>("/v1/parcels").then((r) => r.parcels) });
}

/** Public data breaches; `enabled` is false when the server does not check. */
export function useBreaches() {
  return useQuery({ queryKey: ["breaches"], queryFn: () => get<{ enabled: boolean; breaches: Breach[] }>("/v1/breaches") });
}

/** Upcoming dates found in the mail, and the calendar feed's token. */
export function useAgenda(enabled = true) {
  return useQuery({
    queryKey: ["agenda"],
    enabled,
    queryFn: () => get<{ feed_token: string | null; reminder_days: number; items: AgendaItem[] }>("/v1/agenda"),
  });
}

/** Invalidates each of the given query keys. */
export function invalidate(qc: QueryClient, ...keys: QueryKey[]) {
  for (const queryKey of keys) qc.invalidateQueries({ queryKey });
}

/** An address changed (status, category, pin, deletion...): lists, the address, its mail, sidebar counts. */
export function invalidateAddress(qc: QueryClient, id: string) {
  invalidate(qc, ["addresses"], ["address", id], ["messages", id], ["categories"], ["stale"], ["snoozed"]);
}

/** Several addresses changed: every address-related query. */
export function invalidateMailbox(qc: QueryClient) {
  invalidate(qc, ["addresses"], ["address"], ["categories"], ["stale"], ["messages"]);
}

/** A message of `addressId` changed (archived, deleted). */
export function invalidateMessage(qc: QueryClient, id: string, addressId: string) {
  invalidate(qc, ["messages", addressId], ["message", id], ["address", addressId], ["addresses"], ["code", addressId], ["snoozed"]);
}

/** A new mail arrived on `addressId`. */
export function invalidateNewMail(qc: QueryClient, addressId: string) {
  invalidate(
    qc,
    ["addresses"],
    ["address", addressId],
    ["messages", addressId],
    ["code", addressId],
    ["stats", addressId],
    ["categories"],
    ["digest"],
    ["review"],
    ["review-count"],
    ["parcels"],
    ["agenda"],
  );
}

/** The review queue changed. */
export function invalidateReview(qc: QueryClient) {
  invalidate(qc, ["review"], ["review-count"], ["addresses"]);
}
