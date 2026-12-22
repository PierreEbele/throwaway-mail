import { describe, expect, it } from "vitest";
import { siteFromShare } from "../../app/web/src/siteFromShare.js";

describe("siteFromShare", () => {
  it("finds the site in any field and keeps only its origin", () => {
    expect(siteFromShare({ url: "https://www.github.com/signup?token=secret" })).toEqual({ name: "Github", url: "https://www.github.com" });
    // Android browsers put the link in the text.
    expect(siteFromShare({ title: "Sign up", text: "Look: https://accounts.shop.co.uk/new" })).toEqual({
      name: "Shop",
      url: "https://accounts.shop.co.uk",
    });
  });
  it("falls back to the title or the text, and copes with nothing", () => {
    expect(siteFromShare({ title: " My shop ", text: "hello" })).toEqual({ name: "My shop", url: "" });
    expect(siteFromShare({ text: "Some shop" })).toEqual({ name: "Some shop", url: "" });
    expect(siteFromShare({ url: "http://192.168.1.5:8080/x", title: "NAS" })).toEqual({ name: "NAS", url: "http://192.168.1.5:8080" });
    expect(siteFromShare({ url: "javascript:alert(1)" })).toEqual({ name: "", url: "" });
    expect(siteFromShare({})).toEqual({ name: "", url: "" });
  });
});
