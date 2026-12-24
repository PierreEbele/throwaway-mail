import { describe, expect, it } from "vitest";
import { parseMessage, unwrapRedirect, htmlToText, runParser, type ParserStrategy } from "../../app/server/parser/index.js";

const code = (text: string, subject = "") => parseMessage({ subject, text }).code?.value ?? null;

describe("code extraction", () => {
  it("finds a code next to an English keyword", () => expect(code("Your verification code is 123456.")).toBe("123456"));
  it("finds a code before a keyword", () => expect(code("123456 is your one-time passcode")).toBe("123456"));
  it("finds a French code", () => expect(code("Votre code de vérification : 908172")).toBe("908172"));
  it("finds a German code", () => expect(code("Ihr Bestätigungscode lautet: 551902")).toBe("551902"));
  it("finds a Spanish code", () => expect(code("Tu código de verificación es 730418")).toBe("730418"));
  it("finds an Italian code", () => expect(code("Il tuo codice è 264051")).toBe("264051"));
  it("rejects German order numbers", () => expect(code("Bestellnummer: 482913\nRechnungsnummer 557812")).toBeNull());
  it("rejects Spanish order numbers", () => expect(code("Número de pedido: 482913. Factura nº 557812")).toBeNull());
  it("rejects Italian order numbers", () => expect(code("Numero ordine: 482913. Fattura n. 557812")).toBeNull());
  it("finds German, Spanish and Italian activation links", () => {
    const links = (html: string) => parseMessage({ html }).links.map((l) => l.url);
    expect(links('<a href="https://ex.test/x?token=abcdefgh12">Konto bestätigen</a>')).toHaveLength(1);
    expect(links('<a href="https://ex.test/activar?id=1">Activar cuenta</a>')).toHaveLength(1);
    expect(links('<a href="https://ex.test/attiva?id=1">Attiva il tuo account</a>')).toHaveLength(1);
    expect(links('<a href="https://ex.test/newsletter/abmelden">Abmelden</a>')).toHaveLength(0);
  });
  it("rejects years", () => expect(code("Copyright 2024 – thanks for being with us since 2019")).toBeNull());
  it("rejects phone numbers", () => expect(code("Call us: +33 1 23 45 67 89 for help with your account")).toBeNull());
  it("rejects amounts", () => expect(code("Your code purchase total is $1299 and €4500")).toBeNull());
  it("rejects order numbers", () => expect(code("Order #482913 confirmed. Order number: 557812")).toBeNull());
  it("rejects zip codes", () => expect(code("Sent from 75011 Paris and Springfield, IL 62704")).toBeNull());
  it("does not offer street numbers as alternatives", () => {
    const r = parseMessage({ text: "Your verification code: 482910\nX Corp. 1355 Market Street, Suite 900\n10 rue de Rivoli, Paris" });
    expect(r.code?.value).toBe("482910");
    expect(r.alternatives.map((a) => a.value)).not.toContain("1355");
  });
  it("ignores digits inside URLs and e-mails", () => expect(code("Visit https://x.com/a/123456 or mail 654321@x.com")).toBeNull());
  it("ignores hidden HTML preheaders", () => {
    const html = `<div style="display:none">code 111111</div><p>Your code is <b>222222</b></p>`;
    expect(parseMessage({ html }).code?.value).toBe("222222");
  });
  it("falls back to the subject when the body has no text", () => {
    const html = '<img src="https://ex.test/a.png">';
    expect(parseMessage({ subject: "Example confirmation code: 274-905", html }).code?.value).toBe("274905");
    expect(parseMessage({ subject: "274905 is your code" }).code?.value).toBe("274905");
    expect(parseMessage({ subject: "20% off with code SAVE20", html }).code).toBeNull();
    expect(parseMessage({ subject: "Order number: 482913", html }).code).toBeNull();
  });
  it("prefers the keyword-adjacent candidate over others", () => {
    const r = parseMessage({ text: "Ticket 4821 opened.\nYour login code: 739201\nValid 10 minutes." });
    expect(r.code?.value).toBe("739201");
  });
  it("returns alternatives with confidence", () => {
    const r = parseMessage({ text: "Your code: 739201\nBackup code: 112233" });
    expect(r.code?.value).toBe("739201");
    expect(r.alternatives.map((a) => a.value)).toContain("112233");
    expect(r.code!.confidence).toBeGreaterThan(r.alternatives[0]!.confidence - 0.0001);
  });
});

describe("links", () => {
  it("unwraps redirect params", () => {
    expect(unwrapRedirect("https://t.example.com/c?url=https%3A%2F%2Fapp.io%2Fverify%3Ft%3D1")).toBe("https://app.io/verify?t=1");
    expect(unwrapRedirect("https://www.google.com/url?q=https://a.io/confirm&sa=D")).toBe("https://a.io/confirm");
  });
  it("leaves normal links alone", () => expect(unwrapRedirect("https://a.io/x?y=1")).toBe("https://a.io/x?y=1"));
  it("skips unsubscribe links", () => {
    const r = parseMessage({ text: "Unsubscribe https://a.io/unsubscribe?token=abcdefghijkl" });
    expect(r.links).toEqual([]);
  });

  const links = (input: { text?: string; html?: string }) => parseMessage(input).links.map((l) => [l.label, l.url]);
  const token = "token=abcdefgh12";
  it("lists a button once when the mail repeats it with other tracking URLs or as a bare URL", () => {
    const html = `<a href="https://t.ex.test/c/1"><img alt="Confirm my account"></a> <a href="https://t.ex.test/c/2">Confirm my account</a>
      or copy <a href="https://t.ex.test/c/3">https://ex.test/confirm?${token}</a>`;
    expect(links({ html, text: "Confirm my account (https://t.ex.test/c/4)" })).toHaveLength(1);
    expect(links({ html })[0]![0]).toBe("Confirm my account");
  });
  it("never uses a URL as the label", () => {
    const url = `https://ex.test/confirm?${token}`;
    expect(links({ html: `<a href="${url}">${url}</a>` })).toEqual([[undefined, url]]);
  });
  it("uses the text part when the HTML part has no useful link", () =>
    expect(links({ html: "<p>Hello</p>", text: `Confirm your account: https://ex.test/confirm?${token}` })).toEqual([
      ["Confirm your account", `https://ex.test/confirm?${token}`],
    ]));
  it("labels a text link with the words before it, never with another URL", () => {
    const verify = `https://ex.test/verify?${token}`;
    expect(links({ text: `Verify your email [${verify}]` })).toEqual([["Verify your email", verify]]);
    expect(links({ text: `Click to verify your email:\n\n${verify}\n` })).toEqual([["Click to verify your email", verify]]);
    expect(links({ text: `Home https://ex.test/?utm_campaign=Verification+%28x%29&utm_id=1 ${verify}` })).toEqual([[undefined, verify]]);
    expect(links({ text: `https://ex.test/home\n${verify}` })).toEqual([[undefined, verify]]);
  });
  it("ignores campaign names in tracking parameters", () =>
    expect(
      links({ html: `<a href="https://ex.test/blog?utm_campaign=Email+Verification&utm_content=${"a".repeat(20)}">Blog</a>` }),
    ).toEqual([]));
  it("tells confirming a subscription from managing subscriptions", () => {
    const a = (label: string) => links({ html: `<a href="https://t.ex.test/c/${"a".repeat(40)}">${label}</a>` });
    expect(a("Confirm your subscription")).toHaveLength(1);
    expect(a("Confirmer mon abonnement")).toHaveLength(1);
    expect(a("Vous aimez les promos ? Vérifiez vos abonnements")).toEqual([]);
  });
  it("keeps two different actions of similar weight, and drops much weaker ones", () => {
    const html = `<a href="https://ex.test/invite/accept?${token}">Accept the invitation and confirm</a>
      <a href="https://ex.test/verify?${token}">Verify it is you</a> <a href="https://ex.test/login?x=1&key=abcdefgh12">Log in</a>`;
    expect(links({ html }).map(([label]) => label)).toEqual(["Verify it is you", "Accept the invitation and confirm"]);
  });
  it("skips malformed URLs", () => expect(links({ html: '<a href="https://[bad/verify">Verify</a>' })).toEqual([]));
});

describe("html to text", () => {
  it("drops style, script and hidden blocks", () => {
    const t = htmlToText(`<style>.a{}</style><script>x()</script><span style="display: none">hidden</span><p>Visible</p>`);
    expect(t).toBe("Visible");
  });
  it("keeps readable text inside zero-size layout cells", () => {
    const cell = (inner: string) => `<table><tr><td style="font-size:0px;padding:0">${inner}</td></tr></table>`;
    expect(htmlToText(cell('<div style="font-size:13px"><p>Visible</p></div>'))).toBe("Visible");
    expect(htmlToText(cell(cell('<p style="font:700 26px/1 Arial">Visible</p>')))).toBe("Visible");
  });
  it("still drops zero-size text", () => {
    const visible = '<p style="font-size:14px">Visible</p>';
    expect(htmlToText(`${visible}<div style="font-size:0">hidden</div>`)).toBe("Visible");
    expect(htmlToText(`${visible}<div style="font-size:0"><span style="font-size:1em">hidden</span></div>${visible}`)).not.toContain(
      "hidden",
    );
    expect(htmlToText(`${visible}<div style="font-size:0px"><p style="display:none;font-size:14px">hidden</p>x</div>`)).toBe("Visible");
    expect(htmlToText(`<div style="display:none">${visible}</div>`)).toBe("");
  });
});

describe("strategies", () => {
  it("calls fallback strategies only when nothing is found", async () => {
    let called = 0;
    const s: ParserStrategy = {
      name: "fake",
      async extract(_i, base) {
        called++;
        return { ...base, code: { value: "999000", raw: "999000", confidence: 0.5, method: "fake" } };
      },
    };
    expect((await runParser({ text: "Your code is 123456" }, [s])).code?.value).toBe("123456");
    expect(called).toBe(0);
    const r = await runParser({ text: "nothing here" }, [s]);
    expect(r.code?.value).toBe("999000");
    expect(r.strategy).toBe("fake");
  });
});

describe("display sanitiser", async () => {
  const { sanitizeEmailHtml } = await import("../../app/server/lib/sanitize.js");
  it("removes scripts, handlers and titles, blocks remote images, keeps data images", () => {
    const out = sanitizeEmailHtml(
      `<html><head><title>T</title></head><body><script>alert(1)</script><a href="javascript:alert(1)" onclick="x()">a</a><img src="https://tracker.example/p.gif"><img src="data:image/png;base64,AAAA"><form><input></form><iframe src="https://x"></iframe><p style="color:red">ok</p></body></html>`,
    );
    expect(out).not.toMatch(/script|onclick|javascript:|<form|<iframe|<input|>T</);
    expect(out).toContain('data-blocked-src="https://tracker.example/p.gif"');
    expect(out).toContain('src="data:image/png;base64,AAAA"');
    expect(out).toContain('<p style="color:red">ok</p>');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
  });
});

describe("authentication results", async () => {
  const { authResult } = await import("../../app/server/services/ingest/index.js");
  const { authservId } = await import("../../app/server/services/ingest/auth.js");
  // Exactly what Cloudflare wrote for the test mail on 2026-11-01
  const cf = [
    {
      key: "authentication-results",
      value:
        "mx.cloudflare.net;\tdkim=pass header.d=gmail.com header.s=20260707 header.b=AbCdEf12;\tdmarc=pass header.from=gmail.com policy.dmarc=none;\tspf=none (mx.cloudflare.net: no SPF records found for postmaster@mail-yw1-x1135.google.com) smtp.helo=mail-yw1-x1135.google.com;\tspf=pass (mx.cloudflare.net: domain of you@example.com designates 2607:f8b0:4864:20::1135 as permitted sender) smtp.mailfrom=you@example.com;\tarc=pass",
    },
  ];
  it("uses the MAIL FROM SPF result, not the HELO one", () => {
    expect(authResult(cf, "spf")).toBe("pass");
    expect(authResult(cf, "dkim")).toBe("pass");
    expect(authResult(cf, "dmarc")).toBe("pass");
  });
  it("still reads a single SPF clause", () => {
    expect(authResult([{ key: "authentication-results", value: "mx; spf=softfail smtp.helo=x" }], "spf")).toBe("softfail");
    expect(authResult([], "spf")).toBeNull();
  });
  it("only reads headers from trusted authserv-ids when a list is given", () => {
    const forged = { key: "authentication-results", value: "evil.example; dkim=pass header.d=bank.example; dmarc=pass" };
    const real = { key: "authentication-results", value: "MX.Cloudflare.NET (comment) 1; dkim=fail; dmarc=fail" };
    expect(authResult([forged, real], "dmarc")).toBe("pass"); // unset: every header counts, as before
    expect(authResult([forged, real], "dmarc", ["mx.cloudflare.net"])).toBe("fail");
    expect(authResult([forged, real], "dkim", ["mx.cloudflare.net", "other.example"])).toBe("fail");
    expect(authResult([forged], "dmarc", ["mx.cloudflare.net"])).toBeNull();
    expect(authservId("mx.cloudflare.net;\tdkim=pass")).toBe("mx.cloudflare.net");
    expect(authservId("(c) Example.ORG 1 ; spf=pass")).toBe("example.org");
  });
});
