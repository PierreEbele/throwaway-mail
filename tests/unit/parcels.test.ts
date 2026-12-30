import { describe, expect, it } from "vitest";
import { extractParcels, saysDelivered, trackingUrl, validS10, validUps } from "../../app/server/parser/parcels.js";

const find = (text: string, o: { subject?: string; html?: string; sender?: string } = {}) =>
  extractParcels({ text, ...o }).map((p) => `${p.carrier} ${p.number}`);

describe("parcel numbers", () => {
  it("checks the digits of UPS and postal numbers", () => {
    expect(validUps("1Z999AA10123456784")).toBe(true);
    expect(validUps("1Z999AA10123456785")).toBe(false);
    expect(validS10("RR473124829GB")).toBe(true);
    expect(validS10("RR473124828GB")).toBe(false);
  });

  it("finds numbers that prove themselves, wherever they are", () => {
    expect(find("Your order 1Z 999 AA1 01 2345 6784 left.")).toEqual(["ups 1Z999AA10123456784"]);
    expect(find("Ref RR473124829GB")).toEqual(["other RR473124829GB"]);
    expect(find("Ref RR 473 124 829 FR")).toEqual(["laposte RR473124829FR"]);
    expect(find("Votre envoi Chronopost RR473124829FR")).toEqual(["chronopost RR473124829FR"]);
  });

  it("needs a carrier and a word such as tracking for plain digits", () => {
    expect(find("Colissimo\nNuméro de suivi : 6A12345678901")).toEqual(["laposte 6A12345678901"]);
    expect(find("Votre colis Mondial Relay\nN° d’expédition : 12345678")).toEqual(["mondialrelay 12345678"]);
    expect(find("Sendungsnummer:\n01234567890123", { sender: "noreply@dpd.de" })).toEqual(["dpd 01234567890123"]);
    expect(find("Numéro de suivi : 12345678901234")).toEqual([]);
    expect(find("DPD. Order number: 12345678901234")).toEqual([]);
    expect(find("DHL. Call us at 0123456789")).toEqual([]);
    expect(find("Your verification code is 12345678")).toEqual([]);
  });

  it("reads links to the carrier's site only", () => {
    const html = (u: string) => ({ html: `<a href="${u}">Track</a>` });
    expect(find("", html("https://www.laposte.fr/outils/suivre-vos-envois?a=1&amp;code=6A12345678901"))).toEqual(["laposte 6A12345678901"]);
    expect(find("", html("https://trace.dpd.fr/fr/trace/12345678901234"))).toEqual(["dpd 12345678901234"]);
    expect(find("https://www.fedex.com/fedextrack/?trknbr=123456789012")).toEqual(["fedex 123456789012"]);
    expect(find("", html("https://laposte.fr.evil.example/?code=6A12345678901"))).toEqual([]);
    expect(find("", html("https://www.laposte.fr/?code=SUMMER"))).toEqual([]);
  });

  it("links to the carrier, never to an address of the mail", () => {
    expect(trackingUrl("ups", "1Z999AA10123456784")).toBe("https://www.ups.com/track?tracknum=1Z999AA10123456784");
    expect(trackingUrl("other", "RR473124829GB")).toBeNull();
  });

  it("tells a delivered parcel from one on its way", () => {
    for (const s of [
      "Your package was delivered",
      "Delivered: your order",
      "Votre colis est livré",
      "Colis livré !",
      "Ihr Paket wurde zugestellt",
    ])
      expect(saysDelivered(s), s).toBe(true);
    for (const s of [
      "Your package will be delivered today",
      "Votre colis sera livré demain",
      "Votre colis va être livré",
      "Votre colis n’a pas pu être livré",
      "Package Scheduled for Delivery Today",
      "Votre livraison",
      null,
    ])
      expect(saysDelivered(s), String(s)).toBe(false);
  });

  it("stays fast on hostile input", () => {
    const start = performance.now();
    find("tracking " + "1Z ".repeat(60_000) + "A1".repeat(60_000) + "suivi ".repeat(20_000), { subject: "UPS DPD" });
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
