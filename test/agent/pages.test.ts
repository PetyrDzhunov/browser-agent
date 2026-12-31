import type { BetaToolUseBlock } from "@anthropic-ai/sdk/resources/beta";
import { expect, it } from "vitest";
import { Pages } from "../../src/agent/pages.ts";

const open = (url: string) => ({ name: "navigate", input: { url } }) as BetaToolUseBlock;
const tab = (url: string, failed = false) => ({
  id: "tab-1",
  url,
  active: true,
  failed,
  title: "",
});
const read = (url: string, text: string, failed = false) => ({ url, text, failed });

it("keeps what was read under the page it was read on, each text once", () => {
  const pages = new Pages();
  const reads = [
    read("https://a.com/x", "text of a"),
    read("https://b.com/", "text of b"),
    read("https://b.com/", "text of b"),
  ];
  pages.record(open("https://b.com"), [tab("https://b.com/")], reads);
  expect(pages.collect(["https://a.com/x/#part", "https://b.com", "https://b.com/#x"])).toEqual([
    { url: "https://a.com/x", text: "text of a" },
    { url: "https://b.com/", text: "text of b" },
  ]);
  // Sources end up as links, so these must not pass for the page above.
  for (const url of ["https://c.com", "javascript://b.com/", "https://trusted.com@b.com/"]) {
    expect(pages.isOpened(url)).toBe(false);
  }
});

it("names the page that was really shown after a redirect", () => {
  const pages = new Pages();
  const shown = "https://other.com/page";
  pages.record(open("known.com/go"), [tab(shown)], [read(shown, "text")]);
  expect(pages.collect(["https://known.com/go"])).toEqual([{ url: shown, text: "text" }]);
});

it("shares the limit between the pages and keeps the last part", () => {
  const pages = new Pages();
  const urls = ["https://a.com/", "https://b.com/"];
  const reads = urls.flatMap((url) => [read(url, "a".repeat(80_000)), read(url, "the answer")]);
  pages.record(open("https://a.com/"), [], reads);
  for (const { text } of pages.collect(urls)) {
    expect(text).toHaveLength(60_000);
    expect(text).toMatch(/the answer$/);
  }
});

it("does not count a page that answered with an error", () => {
  const pages = new Pages();
  const gone = "https://a.com/gone";
  pages.record(open(gone), [tab(gone, true)], [read(gone, "Not found", true)]);
  expect(pages.isOpened(gone)).toBe(false);
});
