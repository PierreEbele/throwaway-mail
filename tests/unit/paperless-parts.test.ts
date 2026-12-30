import { describe, expect, it } from "vitest";
import type { Email } from "postal-mime";
import { mailParts } from "../../app/server/services/paperless.js";

const pdf = { filename: "bill.pdf", mimeType: "application/pdf", disposition: "attachment", content: new Uint8Array([1, 2]).buffer };
const names = (
  m: { subject?: string; text?: string; html?: string; attachments?: unknown[] },
  content: "both" | "mail" | "attachments" = "both",
) => mailParts(new Uint8Array(), { subject: "Bill", attachments: [pdf], ...m } as unknown as Email, content).map((p) => p.filename);

describe("what is filed in Paperless for one mail", () => {
  it.each([
    [{}],
    [{ text: "\n" }],
    [{ text: "\n\nEnvoyé de mon iPhone\n" }],
    [{ text: "--\nSent from my Galaxy" }],
    [{ text: "Von meinem iPhone gesendet" }],
    [{ html: '<div dir="auto"><br>&nbsp;</div>' }],
    [{ html: '<body>\u200b<img src="cid:scan"></body>' }],
    [{ text: "[cid:scan]" }],
  ])("only the files of an empty mail: %j", (m) => expect(names(m)).toEqual(["bill.pdf"]));

  it.each([
    [{ text: "ok" }],
    [{ text: "Here it is\n\nSent from my iPhone" }],
    [{ text: "Sent from the office yesterday, please pay before Friday.\nThanks" }],
    [{ html: "<p>Your bill</p>" }],
    [{ html: '<img src="https://shop.example/bill.png">' }],
  ])("the mail too when it says something: %j", (m) => expect(names(m)).toEqual(["Bill.eml", "bill.pdf"]));

  it("only the files of a mail without a subject, unless there are none", () => {
    for (const subject of [undefined, "", "  "]) expect(names({ subject, text: "Here it is" })).toEqual(["bill.pdf"]);
    expect(names({ subject: "", text: "Here it is", attachments: [] })).toEqual(["Mail.eml"]);
  });

  it("keeps an empty mail that has nothing else to file, or that was asked for", () => {
    expect(names({ attachments: [] })).toEqual(["Bill.eml"]);
    expect(names({}, "mail")).toEqual(["Bill.eml"]);
    expect(names({ text: "Hello" }, "attachments")).toEqual(["bill.pdf"]);
  });
});
