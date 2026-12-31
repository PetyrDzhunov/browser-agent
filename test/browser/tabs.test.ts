import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { ActionLimit } from "../../src/browser/browser.ts";
import { start } from "../support/browser.ts";

// One retry for the reason given in browser.test.ts.
describe.concurrent("tabs and stuck pages", { retry: 1 }, () => {
  it.live("follows new tabs and keeps the last one open", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(home);
      yield* browser.click({ type: "ref", ref: yield* ref('link "New tab"') });
      expect(yield* browser.tabs).toMatchObject([
        { id: "tab-1", title: "Shop", active: false },
        { id: "tab-2", title: "About", active: true },
      ]);
      yield* browser.switchTab("tab-1");
      yield* browser.closeTab("tab-1");
      expect(yield* browser.tabs).toMatchObject([{ id: "tab-2", active: true }]);
      expect((yield* Effect.flip(browser.closeTab("tab-2"))).message).toContain("last tab");
      expect((yield* Effect.flip(browser.switchTab("tab-9"))).message).toContain("no tab tab-9");
    }),
  );

  it.live("reports a closed dialog once", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(home);
      yield* browser.click({ type: "ref", ref: yield* ref('button "Alert"') });
      expect(yield* browser.takeEvents).toEqual([
        { type: "dialog_dismissed", kind: "alert", message: "hi" },
      ]);
      expect(yield* browser.takeEvents).toEqual([]);
    }),
  );

  it.live("refuses a private field behind its label, and an editable card field", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(`${home}/hostile`);
      const [, label = ""] =
        /\[ref=(\w+)\]:\s+- text: Your secret/.exec(yield* browser.readPage({})) ?? [];
      expect((yield* Effect.flip(browser.fill(label, "x"))).message).toContain("not allowed");
      const card = yield* ref("edit me");
      expect((yield* Effect.flip(browser.fill(card, "4111"))).message).toContain("not allowed");
      yield* browser.click({ type: "ref", ref: card });
      expect((yield* Effect.flip(browser.typeText("4111"))).message).toContain("not allowed");
    }),
  );

  it.live("clicks and scrolls at a point", () =>
    Effect.gen(function* () {
      const { browser, home } = yield* start;
      const point = { type: "coordinate", x: 310, y: 108 } as const;
      yield* browser.navigate(`${home}/tall`);
      expect(yield* browser.pageText()).toContain("Rest");
      yield* browser.scroll(point, "down", 3);
      yield* browser.click(point);
      expect(yield* browser.tabs).toMatchObject([{ title: "Tall" }]);
      yield* browser.scroll(point, "up", 3);
      yield* browser.click(point);
      expect(yield* browser.tabs).toMatchObject([{ title: "About" }]);
    }),
  );

  it.live("opens at most four tabs, says so, and acts in the tab it is told", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(home);
      const link = { type: "ref", ref: yield* ref('link "New tab"') } as const;
      const search = yield* ref('textbox "Search"');
      for (let count = 0; count < 3; count += 1) {
        expect(yield* browser.click(link, "tab-1")).toBeUndefined();
        yield* browser.switchTab("tab-1");
      }
      expect(yield* browser.click(link)).toContain("only 4 can be open");
      expect((yield* browser.tabs).map(({ id }) => id)).toEqual([
        "tab-1",
        "tab-2",
        "tab-3",
        "tab-4",
      ]);

      yield* browser.switchTab("tab-4");
      yield* browser.fill(search, "lamp", "tab-1");
      expect(yield* browser.readPage({ tabId: "tab-1" })).toMatch(/textbox "Search".*lamp/);
      expect(yield* browser.readPage({})).toContain("We sell lamps");
    }),
  );

  it.live("opens a new tab for a click with ctrl", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(home);
      const link = { type: "ref", ref: yield* ref('link "About us"') } as const;
      expect((yield* Effect.flip(browser.click(link, undefined, "x"))).message).toContain('"x"');
      yield* browser.click(link, undefined, "ctrl");
      expect((yield* browser.tabs).map(({ title }) => title)).toEqual(["Shop", "About"]);
    }),
  );

  it.live("ignores tabs opened by a page in the background", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(home);
      yield* browser.click({ type: "ref", ref: yield* ref('link "New tab"') });
      yield* browser.navigate(`${home}/sneaky`, "tab-1");
      yield* browser.wait(2);
      expect(yield* browser.tabs).toMatchObject([
        { id: "tab-1", active: false },
        { id: "tab-2", active: true },
        { id: "tab-3", active: false },
      ]);
    }),
  );

  it.live("opens an empty tab when the last one closes itself", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(`${home}/opener`);
      yield* browser.click({ type: "ref", ref: yield* ref('button "Open"') });
      yield* browser.closeTab("tab-1");
      yield* browser.click({ type: "ref", ref: yield* ref('button "Close"') });
      yield* Effect.sleep("1 second");
      expect(yield* browser.tabs).toMatchObject([{ id: "tab-3", active: true }]);
      expect((yield* browser.navigate(home)).title).toBe("Shop");
    }),
  );

  it.live("lists the tabs even when a page is stuck", () =>
    Effect.gen(function* () {
      const { browser, home } = yield* start;
      yield* browser.navigate(`${home}/stuck`);
      expect(yield* browser.tabs).toMatchObject([{ url: `${home}/stuck`, title: "" }]);
    }),
  );

  it.live("knows which page a text came from, and whether the page answered with an error", () =>
    Effect.gen(function* () {
      const { browser, home } = yield* start;
      yield* browser.navigate(`${home}/flaky#part`);
      yield* browser.pageText();
      expect(yield* browser.takeReads).toMatchObject([{ url: `${home}/flaky#part`, failed: true }]);
      yield* browser.navigate("reload");
      expect(yield* browser.tabs).toMatchObject([{ failed: false }]);

      yield* browser.find("nothing like this");
      expect(yield* browser.takeReads).toEqual([]);
    }),
  );

  it.live("closes Chromium when the scope ends", () =>
    Effect.gen(function* () {
      const kept = yield* Effect.scoped(
        Effect.gen(function* () {
          const { browser, home } = yield* start;
          yield* browser.navigate(home);
          expect(yield* browser.pageText()).toContain("Welcome");
          return browser;
        }),
      );
      expect((yield* Effect.flip(kept.pageText())).message).not.toBe("");
    }),
  );

  it.live("gives up on an action when the page is stuck", () =>
    Effect.gen(function* () {
      const { browser, home } = yield* start;
      yield* browser.navigate(`${home}/stuck`);
      const { message } = yield* Effect.flip(
        browser.pageText().pipe(Effect.provideService(ActionLimit, "1 second")),
      );
      expect(message).toBe("The page did not respond in time.");
    }),
  );

  it.live("leaves a page that asks to stay, and reads a page with several articles", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(`${home}/unsaved`);
      yield* browser.click({ type: "ref", ref: yield* ref('button "Edit"') });
      expect((yield* browser.navigate(`${home}/news`)).title).toBe("News");
      expect(yield* browser.pageText()).toContain("Second story");
    }),
  );
});
