import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { start } from "../support/browser.ts";

// One retry: on a Windows computer every running Chromium was seen to pause for ten seconds at once.
describe.concurrent("the browser", { retry: 1 }, () => {
  it.live("opens a page, reads it and follows a link", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      expect(yield* browser.navigate(home)).toEqual({
        url: `${home}/`,
        title: "Shop",
        status: 200,
      });
      expect(yield* browser.readPage({ interactiveOnly: true })).not.toContain("Welcome");
      expect(yield* browser.find("the about link")).toMatch(/^- link "About us" \[ref=/);
      yield* browser.click({ type: "ref", ref: yield* ref('link "About us"') });
      const text = yield* browser.pageText();
      expect(text).toContain("We sell lamps.");
      expect(text).not.toContain("Menu");
      expect((yield* browser.navigate("back")).title).toBe("Shop");
    }),
  );

  it.live("searches by typing and pressing Enter", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(home);
      yield* browser.click({ type: "ref", ref: yield* ref('textbox "Search"') });
      yield* browser.typeText("red lamp");
      yield* browser.press("Enter");
      expect(yield* browser.tabs).toMatchObject([{ url: `${home}/search?q=red+lamp` }]);
    }),
  );

  it.live("fills text, lists and checkboxes", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(home);
      yield* browser.fill(yield* ref('textbox "Search"'), "lamp");
      yield* browser.fill(yield* ref('combobox "Colour"'), "Blue");
      yield* browser.fill(yield* ref('checkbox "In stock"'), true);
      const page = yield* browser.readPage({});
      expect(page).toMatch(/textbox "Search".*lamp/);
      expect(page).toMatch(/option "Blue" \[selected\]/);
      expect(page).toMatch(/checkbox "In stock" \[checked\]/);
    }),
  );

  it.live("refuses private fields, however they are reached", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      const refused = (action: Effect.Effect<unknown, { readonly message: string }>) =>
        Effect.map(Effect.flip(action), ({ message }) => expect(message).toContain("not allowed"));
      yield* browser.navigate(home);
      const password = yield* ref('textbox "Password"');
      yield* refused(browser.fill(password, "x"));
      yield* browser.click({ type: "ref", ref: password });
      yield* refused(browser.typeText("x"));
      yield* refused(browser.press("x"));

      yield* browser.navigate(`${home}/frame`);
      yield* browser.click({ type: "ref", ref: yield* ref('textbox "Number"') });
      yield* refused(browser.typeText("4111"));
    }),
  );

  it.live("opens only web addresses and explains refused ones", () =>
    Effect.gen(function* () {
      const { browser } = yield* start;
      for (const url of ["file:///etc/passwd", "javascript:alert(1)", "chrome://version"]) {
        expect((yield* Effect.flip(browser.navigate(url))).message).toContain(
          "Only http and https",
        );
      }
      const { message } = yield* Effect.flip(browser.navigate("https://10.0.0.1/"));
      expect(message).toBe("This address cannot be reached, or it is not allowed.");
    }),
  );

  it.live("refuses old references and points outside the page, and cuts long text", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(home);
      const old = yield* ref('link "About us"');
      yield* browser.navigate(`${home}/long`);
      for (const stale of [old, "x' or 1"]) {
        const { message } = yield* Effect.flip(browser.click({ type: "ref", ref: stale }));
        expect(message).toContain("Read the page again");
      }
      const outside = { type: "coordinate", x: 2000, y: 5 } as const;
      expect((yield* Effect.flip(browser.click(outside))).message).toContain("outside");
      const cut = yield* browser.pageText();
      expect(cut).toMatch(/^word word/);
      expect(cut).toContain("[Cut at 20000 characters.");
      expect(cut.length).toBeLessThan(20_200);
      expect(yield* browser.screenshot()).toMatch(/^\/9j\//);
    }),
  );

  it.live("stops a form that would send data, and reports it once", () =>
    Effect.gen(function* () {
      const { browser, home, ref, requests } = yield* start;
      yield* browser.navigate(`${home}/hostile`);
      yield* browser.click({ type: "ref", ref: yield* ref('button "Send"') });
      expect(requests).not.toContain("/send");
      expect(yield* browser.takeEvents).toEqual([{ type: "navigation_refused" }]);
      expect(yield* browser.takeEvents).toEqual([]);
    }),
  );

  it.live("checks the focus before every key and knows Claude's key names", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(`${home}/keys`);
      yield* browser.click({ type: "ref", ref: yield* ref('checkbox "Start"') });
      expect((yield* Effect.flip(browser.press("Tab x"))).message).toContain("not allowed");

      const text = yield* ref('textbox "Text"');
      const value = Effect.map(
        browser.readPage({}),
        (page) => /textbox "Text".*?(?:: (\w+))?$/m.exec(page)?.[1],
      );
      yield* browser.click({ type: "ref", ref: text });
      expect((yield* Effect.flip(browser.press("a nonsense"))).message).toContain('"nonsense"');
      for (const [keys, repeat] of [
        ["a", 101],
        ["a b", 51],
        ["a", 0],
      ] as const) {
        const { message } = yield* Effect.flip(browser.press(keys, repeat));
        expect(message).toBe("Press 1 to 100 keys.");
      }
      expect(yield* value).toBeUndefined();
      yield* browser.press("a", 100);
      expect(yield* value).toBe("a".repeat(100));
      yield* browser.press("cmd+a BackSpace b");
      expect(yield* value).toBe("b");
    }),
  );

  it.live("keeps references after reading a part, and lists names with special signs", () =>
    Effect.gen(function* () {
      const { browser, home, ref } = yield* start;
      yield* browser.navigate(`${home}/keys`);
      expect(yield* browser.readPage({ interactiveOnly: true })).toContain("Review: best {lamps}");
      const link = yield* ref("Review: best");
      yield* browser.readPage({ ref: yield* ref('textbox "Text"') });
      yield* browser.click({ type: "ref", ref: link });
      expect(yield* browser.tabs).toMatchObject([{ title: "About" }]);
    }),
  );

  it.live("reaches a host with a port and blocks service workers", () =>
    Effect.gen(function* () {
      const { browser, home, requests } = yield* start;
      const { message } = yield* Effect.flip(browser.navigate("localhost:1/x"));
      expect(message).not.toContain("Only http and https");
      yield* browser.navigate(`${home}/worker`);
      yield* browser.wait(1);
      expect(requests).toContain("/worker");
      expect(requests).not.toContain("/sw.js");
    }),
  );
});
