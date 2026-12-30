import { describe, expect, it } from "vitest";
import { extractDeadlines } from "../../app/server/parser/deadlines.js";

const find = (text: string, o: { subject?: string; bulk?: boolean } = {}) =>
  extractDeadlines({ text, today: "2026-12-30", ...o }).map((d) => `${d.kind} ${d.day}`);

describe("deadlines in a mail", () => {
  it.each([
    ["Your free trial ends on January 15, 2027.", "trial_end 2027-01-15"],
    ["Your trial started on December 30, 2026 and will end on Jan 13th.", "trial_end 2027-01-13"],
    ["Votre essai gratuit se termine le 1er février 2027.", "trial_end 2027-02-01"],
    ["Votre période d’essai prend fin le 05/02/2027.", "trial_end 2027-02-05"],
    ["Dein Probeabo endet am 15. Januar 2027.", "trial_end 2027-01-15"],
    ["Tu prueba gratuita termina el 15 de enero de 2027.", "trial_end 2027-01-15"],
    ["La prova gratuita scade il 15 gennaio 2027.", "trial_end 2027-01-15"],
    ["Your subscription renews on 2027-03-01 for $9.99.", "renewal 2027-03-01"],
    ["Next billing date\n\nMarch 1, 2027\n\nTotal $9.99", "renewal 2027-03-01"],
    ["On 3 March, your plan will be renewed.", "renewal 2027-03-03"],
    ["Votre abonnement sera renouvelé automatiquement le 3 mars 2027.", "renewal 2027-03-03"],
    ["Prochain prélèvement : 03/03/2027", "renewal 2027-03-03"],
    ["Ihr Abo verlängert sich am 03.02.2027.", "renewal 2027-02-03"],
    ["Tu suscripción se renovará el 3 de marzo de 2027.", "renewal 2027-03-03"],
    ["L'abbonamento si rinnova il 3 marzo 2027.", "renewal 2027-03-03"],
    ["Your trial ends in 3 days. Upgrade now.", "trial_end 2027-01-02"],
    ["Votre essai se termine demain.", "trial_end 2026-12-31"],
  ])("%s", (text, expected) => expect(find(text)).toEqual([expected]));

  it("tells a trial from the renewal that follows", () => {
    expect(find("Your trial ends on January 15, 2027. Your plan then renews on January 15, 2027.")).toEqual(["trial_end 2027-01-15"]);
  });

  it.each([
    ["Your subscription was renewed on December 30, 2026."],
    ["Your trial ended on December 1, 2026."],
    ["Your subscription renews on 01/02/2027."],
    ["Your subscription renews on February 31, 2027."],
    ["Your subscription renews on March 1, 2031."],
    ["Your order arrives on January 15, 2027."],
    ["Start a trial today. Our office is closed on January 1, 2027."],
    ["Your password expires on January 15, 2027."],
  ])("nothing in: %s", (text) => expect(find(text)).toEqual([]));

  it("reads newsletters only when their subject is about a subscription", () => {
    const text = "Your trial ends on January 15, 2027.";
    expect(find(text, { bulk: true, subject: "New arrivals" })).toEqual([]);
    expect(find(text, { bulk: true, subject: "Your trial is ending" })).toEqual(["trial_end 2027-01-15"]);
  });

  it("stays fast on hostile text", () => {
    const start = performance.now();
    find("trial renewal subscription ".repeat(4000));
    find("1 ".repeat(40_000));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
