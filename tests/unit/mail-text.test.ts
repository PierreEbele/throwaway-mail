import { describe, expect, it } from "vitest";
import { textPreview } from "../../app/server/lib/preview.js";
import { shortUrl, splitLinks } from "../../app/web/src/mailText.js";

const long = `https://links.example.test/ls/click?upn=${"a".repeat(1200)}`;

describe("links in the text of a mail", () => {
  it("shows a long tracking URL short, and keeps the whole URL", () => {
    const parts = splitLinks(`Verify Email [${long}]\nBye`);
    expect(parts).toEqual([{ text: "Verify Email [" }, { url: long, text: "links.example.test/ls/click…" }, { text: "]\nBye" }]);
  });
  it("leaves the punctuation of the sentence out of the link", () => {
    expect(splitLinks("See (https://ex.test/a).").map((p) => p.url ?? p.text)).toEqual(["See (", "https://ex.test/a", ")."]);
    expect(splitLinks("https://ex.test/a_(b)")[0]!.url).toBe("https://ex.test/a_(b)");
  });
  it("keeps every character of a text without links", () => {
    expect(splitLinks("a <b> & http nothing")).toEqual([{ text: "a <b> & http nothing" }]);
    expect(splitLinks("")).toEqual([]);
  });
  it("only links http and https", () => expect(splitLinks("javascript:alert(1) data:text/html,x").some((p) => p.url)).toBe(false));
  it("always shows the whole host", () => {
    const host = `${"sub.".repeat(20)}example.test`;
    expect(shortUrl(`https://${host}/path`)).toBe(`${host}…`);
    expect(shortUrl("https://user:pw@ex.test/")).toBe("ex.test");
  });
});

describe("text preview", () => {
  it("drops URLs and the brackets around them", () =>
    expect(textPreview(`Logo [${long}]\n\nConfirm (https://ex.test/x) your  account`, 160)).toBe("Logo Confirm your account"));
  it("handles a missing text and the limit", () => {
    expect(textPreview(null, 10)).toBe("");
    expect(textPreview("a".repeat(50), 10)).toHaveLength(10);
  });
});
