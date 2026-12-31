import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { HttpServer } from "effect/http";
import { chromium, type Page } from "playwright";
import { browse, finish, say, tools, verdict } from "../support/model.ts";
import { server } from "../support/server.ts";
import { html, testServer } from "../support/servers.ts";

/** Set it to a folder to look at the page. */
const SHOTS = process.env.SHOTS;

const openPage = Effect.fnUntraced(function* (viewport: { width: number; height: number }) {
  const { address } = yield* HttpServer.HttpServer;
  const port = "port" in address ? address.port : 0;
  const browser = yield* Effect.acquireRelease(
    Effect.promise(() => chromium.launch()),
    (open) => Effect.promise(() => open.close()),
  );
  const page = yield* Effect.promise(() => browser.newPage({ viewport }));
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    // Without a recording, its address answers with 404.
    if (message.type() === "error" && !message.location().url.endsWith("/recording.json")) {
      errors.push(message.text());
    }
  });
  yield* Effect.promise(() => page.goto(`http://127.0.0.1:${port}/`));
  return { page, errors };
});

const shoot = (page: Page, name: string) =>
  SHOTS
    ? Effect.promise(() => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }))
    : Effect.void;

const seen = (page: Page, text: string | RegExp) =>
  Effect.promise(() => page.getByText(text).first().waitFor({ timeout: 15_000 }));

const focused = (page: Page) =>
  Effect.promise(() => page.evaluate(() => document.activeElement?.id));

/** Nothing may be wider than the screen. */
const fits = (page: Page) =>
  Effect.promise(() =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  );

const SHOP = html("<title>Lamps</title><h1>Lamps</h1><p>A lamp costs <b>20 euro</b>.</p>");

const shop = (port: number) => {
  const url = `http://127.0.0.1:${port}/`;
  return [
    {
      ...tools(browse("navigate", { url }), browse("get_page_text")),
      content: [
        say("<img src=x onerror=alert(1)> I'll look at the shop."),
        browse("navigate", { url }),
        browse("get_page_text"),
      ],
    },
    finish("met", "A lamp costs 20 euro.", url),
    verdict(true, "The page says 20 euro."),
  ];
};

// One retry for the reason given in browser.test.ts.
describe("the demo page", { retry: 1 }, () => {
  for (const [name, viewport] of [
    ["desktop", { width: 1280, height: 800 }],
    ["phone", { width: 360, height: 740 }],
  ] as const) {
    it.live(`shows a whole run on a ${name}, with the keyboard only`, () =>
      Effect.gen(function* () {
        const site = yield* testServer(SHOP);
        const proxy = { allow: (_: string, port: number) => port === site.port };
        yield* Effect.gen(function* () {
          const { page, errors } = yield* openPage(viewport);
          yield* shoot(page, `${name}-start`);
          expect(yield* fits(page)).toBe(true);
          yield* Effect.promise(() => page.getByLabel("Your goal").focus());
          yield* Effect.promise(() => page.keyboard.type("What does a lamp cost?"));
          yield* Effect.promise(() => page.keyboard.press("Enter"));
          expect(yield* focused(page)).toBe("stop");
          yield* seen(page, "Goal met");
          expect(yield* focused(page)).toBe("start");
          yield* seen(page, "A lamp costs 20 euro.");
          // The agent's words are text, never part of the page.
          yield* seen(page, "<img src=x onerror=alert(1)>");
          yield* seen(page, "The check confirms the answer");
          const link = page.getByRole("link", { name: `127.0.0.1:${site.port}` });
          expect(yield* Effect.promise(() => link.getAttribute("href"))).toBe(
            `http://127.0.0.1:${site.port}/`,
          );
          const picture = page.getByRole("img", { name: /The page the agent sees/ });
          expect(yield* Effect.promise(() => picture.isVisible())).toBe(true);
          expect(yield* fits(page)).toBe(true);
          expect(errors).toEqual([]);
          yield* shoot(page, `${name}-end`);
        }).pipe(Effect.provide(server(shop(site.port), { proxy })));
      }),
    );
  }

  it.live("follows the same run after a reload, stops it, and explains a refusal", () =>
    Effect.gen(function* () {
      const { page, errors } = yield* openPage({ width: 1280, height: 800 });
      const start = page.getByRole("button", { name: "Start" });
      yield* Effect.promise(() => page.getByRole("button", { name: /Eiffel/ }).click());
      yield* Effect.promise(() => start.click());
      yield* seen(page, "list tabs");
      yield* shoot(page, "desktop-busy");
      yield* Effect.promise(() => page.reload());
      yield* seen(page, "list tabs");
      yield* Effect.promise(() => page.getByRole("button", { name: "Stop" }).click());
      yield* seen(page, "Stopped");
      expect(errors).toEqual([]);
      yield* Effect.sleep("300 millis");
      yield* Effect.promise(() => start.click());
      yield* seen(page, "You have used your runs for today.");
      expect(yield* Effect.promise(() => start.isEnabled())).toBe(true);
      yield* shoot(page, "desktop-refused");
    }).pipe(
      Effect.provide(
        server([tools(browse("list_tabs")), tools(browse("wait", { duration: 30 }))], {
          runsPerDay: 1,
        }),
      ),
    ),
  );

  it.live("plays a recording and says that it is one", () =>
    Effect.gen(function* () {
      const { page } = yield* openPage({ width: 1280, height: 800 });
      const outcome = {
        status: "met",
        answer: "20 euro",
        sources: ["javascript:alert(1)"],
        steps: 2,
        seconds: 9,
        dollars: 0.01,
      };
      const events = [
        { after: 10, event: { type: "action", text: "Open the shop", ok: true } },
        { after: 10, event: { type: "ended", outcome } },
      ];
      const recording = { goal: "What does a lamp cost?", recorded: "1 June 2026", events };
      yield* Effect.promise(() =>
        page.route("**/recording.json", (route) => route.fulfill({ json: recording })),
      );
      yield* Effect.promise(() => page.reload());
      yield* Effect.promise(() => page.getByRole("button", { name: /recorded run/ }).click());
      yield* seen(page, "Recording: Goal met");
      yield* seen(page, "This is a recording of a real run from 1 June 2026.");
      // Only web addresses may become links.
      yield* seen(page, "javascript:alert(1)");
      expect(yield* Effect.promise(() => page.getByRole("link", { name: /alert/ }).count())).toBe(
        0,
      );
    }).pipe(Effect.provide(server([finish("not_possible", "No.")]))),
  );
});
