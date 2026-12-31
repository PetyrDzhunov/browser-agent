import type { BetaToolUseBlock } from "@anthropic-ai/sdk/resources/beta";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { openBrowser } from "../../src/browser/browser.ts";
import { BrowserToolset } from "../../src/browser/toolset.ts";
import { start } from "../support/browser.ts";
import { html, testServer } from "../support/servers.ts";

const call = (name: string, input: unknown) =>
  ({ type: "tool_use", id: "toolu_1", toolset_name: "browser", name, input }) as BetaToolUseBlock;

// One retry for the reason given in browser.test.ts.
describe("the toolset", { retry: 1 }, () => {
  it.live("answers Claude's calls with the page state, and errors it can read", () =>
    Effect.gen(function* () {
      const site = yield* testServer(html("<title>Hello</title><h1>Hi there</h1>"));
      const toolset = new BrowserToolset(
        yield* openBrowser({ allow: (_, port) => port === site.port }),
      );
      const answer = (name: string, input: unknown = {}) =>
        Effect.promise(() => toolset.toolResult(call(name, input)));

      const opened = yield* answer("navigate", { url: `http://127.0.0.1:${site.port}` });
      expect(opened.is_error).not.toBe(true);
      expect(JSON.stringify(opened.content)).toContain('"title":"Hello"');
      expect(JSON.stringify((yield* answer("read_page")).content)).toContain("Hi there");
      expect(JSON.stringify((yield* answer("screenshot")).content)).toContain("image/jpeg");

      const refused = yield* answer("navigate", { url: "file:///etc/passwd" });
      expect(refused.is_error).toBe(true);
      expect(JSON.stringify(refused.content)).toContain("Only http and https");
    }),
  );

  it.live("hands clicks, text, keys and values to the browser", () =>
    Effect.gen(function* () {
      const site = yield* testServer(
        html(`<input aria-label="Search"><input type="password" aria-label="Password">`),
      );
      const browser = yield* openBrowser({ allow: (_, port) => port === site.port });
      const toolset = new BrowserToolset(browser);
      const answer = (name: string, input: unknown) =>
        Effect.promise(() => toolset.toolResult(call(name, { tab_id: "", ...(input as object) })));
      yield* browser.navigate(`http://127.0.0.1:${site.port}`);
      const page = yield* browser.readPage({});
      const target = (name: string) => ({
        type: "ref",
        ref: new RegExp(`"${name}".*?\\[ref=(\\w+)`).exec(page)?.[1],
      });

      for (const [name, input] of [
        ["left_click", { target: target("Search") }],
        ["type", { text: "abc" }],
        ["key", { text: "BackSpace", repeat: 2 }],
      ] as const) {
        expect((yield* answer(name, input)).is_error, name).not.toBe(true);
      }
      expect(yield* browser.readPage({})).toMatch(/"Search".*: a$/m);
      yield* answer("form_input", { target: target("Search"), value: "lamp" });
      expect(yield* browser.readPage({})).toMatch(/"Search".*: lamp$/m);

      const refused = yield* answer("form_input", { target: target("Password"), value: "x" });
      expect(refused.is_error).toBe(true);
      expect(JSON.stringify(refused.content)).toContain("not allowed");
    }),
  );

  it.live("passes on the tab, and tells Claude once about a refused navigation", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      const toolset = new BrowserToolset(browser);
      const answer = (name: string, input: unknown) =>
        Effect.promise(() => toolset.toolResult(call(name, input)));
      yield* browser.navigate(home);
      const search = { type: "ref", ref: yield* ref('textbox "Search"') };
      yield* browser.click({ type: "ref", ref: yield* ref('link "New tab"') });
      yield* answer("form_input", { target: search, value: "lamp", tab_id: "tab-1" });
      expect(yield* browser.readPage({ tabId: "tab-1" })).toMatch(/"Search".*: lamp$/m);
      const unknown = yield* answer("type", { text: "x", tab_id: "tab-9" });
      expect(JSON.stringify(unknown.content)).toContain("no tab tab-9");

      yield* browser.navigate(`${home}/hostile`);
      const send = { type: "ref", ref: yield* ref('button "Send"') };
      const refusal = "A navigation was refused.";
      expect(JSON.stringify(yield* answer("left_click", { target: send }))).toContain(refusal);
      expect(JSON.stringify(yield* answer("read_page", {}))).not.toContain(refusal);
    }),
  );

  it.live("does not offer scripts, uploads or the browser's logs", () =>
    Effect.gen(function* () {
      const toolset = new BrowserToolset(yield* openBrowser());
      const { configs } = toolset.toJSON();
      for (const member of ["javascript_exec", "file_upload", "read_console", "read_network"]) {
        const enabled = configs?.[member as keyof typeof configs]?.enabled;
        expect(enabled, member).not.toBe(true);
        const result = yield* Effect.promise(() =>
          toolset.toolResult(call(member, { text: "1", target: { type: "ref", ref: "e1" } })),
        );
        expect(result.is_error, member).toBe(true);
      }
    }),
  );
});
