import { Context, Data, type Duration, Effect } from "effect";
import { chromium, type Locator, type Page } from "playwright";
import {
  isPrivateField,
  isWebUrl,
  onlyReadingNavigations,
  safeLaunchOptions,
} from "../safety/browser-rules.ts";
import { type ProxyOptions, startProxy } from "../safety/proxy.ts";
import { parseKey, parseModifiers } from "./keys.ts";

/** A problem the model can read and act on. The message never holds local paths. */
export class BrowserError extends Data.TaggedError("BrowserError")<{ readonly message: string }> {}

export const VIEWPORT = { width: 1024, height: 768 };
const ACTION_TIMEOUT_MS = 10_000;
const LOAD_TIMEOUT_MS = 45_000;
const SETTLE_MS = 500;
const TITLE_TIMEOUT_MS = 2_000;
const MAX_EVENTS = 20;
const MAX_TEXT = 20_000;
const MAX_TABS = 4;

export type Target =
  | { readonly type: "ref"; readonly ref: string }
  | { readonly type: "coordinate"; readonly x: number; readonly y: number };

export interface TabInfo {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly active: boolean;
  /** The page answered with an error. */
  readonly failed: boolean;
}

/** Text that was read, and the address it was read from. */
export interface PageRead extends Pick<TabInfo, "url" | "failed"> {
  readonly text: string;
}

export type BrowserEvent =
  | { readonly type: "navigation_refused" }
  | { readonly type: "dialog_dismissed"; readonly kind: string; readonly message: string };

/** A line starts with a quote when the element's name holds a character that YAML reserves. */
const INTERACTIVE =
  /^\s*- '?(link|button|textbox|searchbox|combobox|listbox|checkbox|radio|switch|slider|spinbutton|option|menuitem|tab)\b/;

const shorten = (text: string) =>
  text.length <= MAX_TEXT
    ? text
    : `${text.slice(0, MAX_TEXT)}\n[Cut at ${MAX_TEXT} characters. Read a part of the page by ref to see more.]`;

/** Keeps the first line of Playwright's message, without its colour codes. */
const explain = (error: unknown) => {
  const [line = ""] = (error instanceof Error ? error.message : String(error)).split("\n");
  if (/ERR_TUNNEL_CONNECTION_FAILED|ERR_BLOCKED_BY_CLIENT/.test(line)) {
    return "This address cannot be reached, or it is not allowed.";
  }
  if (/Timeout \d+ms exceeded/.test(line)) return "The page did not respond in time.";
  return line.slice(0, 300);
};

/** No action may take longer, whatever the page does. A page stuck in a loop answers nothing. */
export const ActionLimit = Context.Reference<Duration.Input>("ActionLimit", {
  defaultValue: () => "70 seconds",
});

const act = <A>(run: (signal: AbortSignal) => Promise<A>): Effect.Effect<A, BrowserError> =>
  Effect.flatMap(ActionLimit, (duration) =>
    Effect.tryPromise({
      try: run,
      catch: (error) =>
        error instanceof BrowserError ? error : new BrowserError({ message: explain(error) }),
    }).pipe(
      Effect.timeoutOrElse({
        duration,
        orElse: () => Effect.fail(refuse("The page did not respond in time.")),
      }),
    ),
  );

const refuse = (message: string) => new BrowserError({ message });

/** Playwright waits for a title for ever when the page is stuck, so this gives up. */
const titleOf = (page: Page): Promise<string> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(""), TITLE_TIMEOUT_MS);
    page
      .title()
      .catch(() => "")
      .then((title) => {
        clearTimeout(timer);
        resolve(title);
      });
  });

/** Fails when the element that would receive typed text is a private field, in any frame. */
const checkFocusIsNotPrivate = async (page: Page) => {
  for (const frame of page.frames()) {
    const focused = frame.locator(
      "input:focus, textarea:focus, select:focus, [contenteditable]:focus",
    );
    if ((await focused.count()) > 0 && (await isPrivateField(focused.first()))) {
      throw refuse("This is a password, payment or identity field. Typing into it is not allowed.");
    }
  }
};

/** One fresh browser for one run. It is closed, with everything in it, when the scope ends. */
export const openBrowser = Effect.fn("openBrowser")(function* (proxyOptions?: ProxyOptions) {
  const proxy = yield* startProxy(proxyOptions);
  const browser = yield* Effect.acquireRelease(
    // The original message would show where the browser is installed.
    act(() => chromium.launch(safeLaunchOptions(proxy.url))).pipe(
      Effect.tapError((error) => Effect.logError(error.message)),
      Effect.mapError(() => refuse("The browser could not start.")),
    ),
    (opened) => Effect.promise(() => opened.close().catch(() => {})),
  );

  const tabs = new Map<string, Page>();
  let events: BrowserEvent[] = [];
  let active = "";
  let opened = 0;
  let tabRefused = false;

  const context = yield* act(() =>
    browser.newContext({
      viewport: VIEWPORT,
      serviceWorkers: "block",
      acceptDownloads: false,
      locale: "en-US",
    }),
  );
  /** Addresses that answered with an error, such as "not found" or a check for robots. */
  const failed = new Set<string>();
  context.on("response", (response) => {
    if (!response.request().isNavigationRequest()) return;
    if (response.status() >= 400) failed.add(response.url());
    else failed.delete(response.url());
  });
  const hasFailed = (url: string) => failed.has(url.replace(/#.*/, ""));
  let reads: PageRead[] = [];
  /** Notes where a text came from. A page that moved on meanwhile could pass it off as another's. */
  const reading = async (page: Page, read: () => Promise<string>) => {
    const url = page.url();
    const text = await read();
    if (text.trim() && page.url() === url) reads.push({ url, text, failed: hasFailed(url) });
    return text;
  };
  /** A page can cause events without end, so only the first ones are kept. */
  const report = (event: BrowserEvent) => {
    if (events.length < MAX_EVENTS) events.push(event);
  };
  context.setDefaultTimeout(ACTION_TIMEOUT_MS);
  yield* act(() => onlyReadingNavigations(context, () => report({ type: "navigation_refused" })));
  context.on("page", (page) => {
    if (tabs.size >= MAX_TABS) {
      tabRefused = true;
      page.close().catch(() => {});
      return;
    }
    opened += 1;
    const id = `tab-${opened}`;
    tabs.set(id, page);
    if (tabs.size === 1) active = id;
    // Only the tab in use may bring a new one to the front, not a page left in the background.
    page.on("popup", (popup) => {
      const popupId = [...tabs].find(([, candidate]) => candidate === popup)?.[0];
      if (active === id && popupId) active = popupId;
    });
    page.on("close", () => {
      tabs.delete(id);
      if (active === id) active = [...tabs.keys()].at(-1) ?? "";
      // A page can close itself. This fails, as it should, when the whole browser is closing.
      if (tabs.size === 0) context.newPage().catch(() => {});
    });
    // A crashed page stays open but answers nothing.
    page.on("crash", () => page.close().catch(() => {}));
    page.on("dialog", (dialog) => {
      // "Leave this page?" is answered with yes, or the agent could never leave.
      if (dialog.type() === "beforeunload") return dialog.accept().catch(() => {});
      report({
        type: "dialog_dismissed",
        kind: dialog.type(),
        message: dialog.message().slice(0, 300),
      });
      return dialog.dismiss().catch(() => {});
    });
  });
  yield* act(() => context.newPage());

  const tab = (id: string | undefined): Page => {
    const page = tabs.get(id ?? active);
    if (!page) throw refuse(`There is no tab ${id ?? ""}.`);
    return page;
  };

  const element = async (page: Page, ref: string): Promise<Locator> => {
    const stale = refuse(`${ref} is not on the page any more. Read the page again.`);
    if (!/^[a-z\d]+$/.test(ref)) throw stale;
    const found = page.locator(`aria-ref=${ref}`);
    if ((await found.count().catch(() => 0)) !== 1) throw stale;
    return found;
  };

  const checkPoint = (x: number, y: number) => {
    if (!(x >= 0 && y >= 0 && x < VIEWPORT.width && y < VIEWPORT.height)) {
      throw refuse(`${x}, ${y} is outside the ${VIEWPORT.width}x${VIEWPORT.height} page.`);
    }
  };

  /** Gives a click or a key time to start a navigation, then waits until there is something to read. */
  const settle = async (page: Page) => {
    // The action may have closed its own tab.
    await page.waitForTimeout(SETTLE_MS).catch(() => undefined);
    await page
      .waitForLoadState("domcontentloaded", { timeout: LOAD_TIMEOUT_MS })
      .catch(() => undefined);
  };

  const snapshot = async (page: Page, depth?: number, ref?: string) => {
    if (depth === undefined && ref === undefined) return page.ariaSnapshot({ mode: "ai" });
    const settings = { mode: "ai", ...(depth === undefined ? {} : { depth }) } as const;
    const part = await (ref === undefined ? page : await element(page, ref)).ariaSnapshot(settings);
    // References only work for the latest snapshot, so a full one keeps the earlier ones valid.
    await page.ariaSnapshot({ mode: "ai" });
    return part;
  };

  /** Runs a click or a key and says so when it tried to open one tab too many. */
  const withTabNotice = async (page: Page, action: () => Promise<void>) => {
    tabRefused = false;
    await action();
    await settle(page);
    return tabRefused
      ? `A new tab was closed at once: only ${MAX_TABS} can be open. Close one first.`
      : undefined;
  };

  return {
    tabs: act(async () => {
      const titles = new Map<Page, string>();
      await Promise.all(
        [...tabs.values()].map(async (page) => titles.set(page, await titleOf(page))),
      );
      // Built in one go after the waiting, so that exactly one of the listed tabs is active.
      return [...tabs].map(
        ([id, page]): TabInfo => ({
          id,
          url: page.url(),
          title: titles.get(page) ?? "",
          active: id === active,
          failed: hasFailed(page.url()),
        }),
      );
    }),

    /** What happened since the last call. */
    takeEvents: Effect.sync(() => {
      const since = events;
      events = [];
      return since;
    }),

    /** What was read since the last call. */
    takeReads: Effect.sync(() => {
      const since = reads;
      reads = [];
      return since;
    }),

    navigate: (to: string, tabId?: string) =>
      act(async () => {
        const page = tab(tabId);
        const wait = { waitUntil: "domcontentloaded", timeout: LOAD_TIMEOUT_MS } as const;
        const go = () => {
          if (to === "back") return page.goBack(wait);
          if (to === "forward") return page.goForward(wait);
          if (to === "reload") return page.reload(wait);
          // "example.com:8080" is a host with a port, not a scheme.
          const hasScheme = /^[a-z][a-z\d+.-]*:(?!\d+(\/|$))/i.test(to);
          const url = hasScheme ? to : `https://${to}`;
          if (!isWebUrl(url)) throw refuse("Only http and https addresses can be opened.");
          return page.goto(url, wait);
        };
        const response = await go().catch(async (error) => {
          // Chromium still opens its own error page, which would interrupt the next navigation.
          await settle(page);
          throw error;
        });
        await settle(page);
        return { url: page.url(), title: await titleOf(page), status: response?.status() };
      }),

    readPage: (options: {
      readonly interactiveOnly?: boolean;
      readonly depth?: number | undefined;
      readonly ref?: string | undefined;
      readonly tabId?: string | undefined;
    }) =>
      act(() => {
        const page = tab(options.tabId);
        return reading(page, async () => {
          const text = await snapshot(page, options.depth, options.ref);
          if (!options.interactiveOnly) return shorten(text);
          const lines = text.split("\n").filter((line) => INTERACTIVE.test(line));
          return shorten(lines.map((line) => line.trim()).join("\n"));
        });
      }),

    /** The lines of the page that share the most words with the query. */
    find: (query: string, tabId?: string) =>
      act(() => {
        const page = tab(tabId);
        return reading(page, async () => {
          const wanted = query.toLowerCase().match(/[\p{L}\d]{2,}/gu) ?? [];
          const lines = (await snapshot(page)).split("\n").filter((l) => l.includes("[ref="));
          return lines
            .map((line) => {
              const text = line.toLowerCase();
              return {
                line: line.trim(),
                score: wanted.filter((word) => text.includes(word)).length,
              };
            })
            .filter(({ score }) => score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, 20)
            .map(({ line }) => line.slice(0, 300))
            .join("\n");
        });
      }),

    pageText: (tabId?: string) =>
      act(() => {
        const page = tab(tabId);
        return reading(page, async () => {
          const main = page.locator("main, [role=main]").first();
          const article = page.locator("article");
          // Several articles are a list, and then the whole page counts.
          const part =
            (await main.count()) > 0 ? main : (await article.count()) === 1 ? article : undefined;
          const text = part ? await part.innerText() : "";
          return shorten(text.trim().length > 200 ? text : await page.locator("body").innerText());
        });
      }),

    click: (target: Target, tabId?: string, held?: string) =>
      act(async () => {
        const page = tab(tabId);
        const modifiers = held ? parseModifiers(held) : [];
        if (!modifiers) throw refuse(`"${held}" is not a modifier key such as ctrl or shift.`);
        return withTabNotice(page, async () => {
          if (target.type === "ref") {
            await (await element(page, target.ref)).click({ modifiers });
            return;
          }
          checkPoint(target.x, target.y);
          try {
            for (const modifier of modifiers) await page.keyboard.down(modifier);
            await page.mouse.click(target.x, target.y);
          } finally {
            for (const modifier of modifiers) await page.keyboard.up(modifier);
          }
        });
      }),

    /** Inserts text at the focus in one step, so it cannot spill over into another field. */
    typeText: (text: string, tabId?: string) =>
      act(async () => {
        const page = tab(tabId);
        await checkFocusIsNotPrivate(page);
        await page.keyboard.insertText(text);
      }),

    press: (keys: string, repeat = 1, tabId?: string) =>
      act(async (signal) => {
        const page = tab(tabId);
        const sequence = keys.trim().split(/\s+/);
        if (sequence.length * repeat > 100 || repeat < 1) throw refuse("Press 1 to 100 keys.");
        // Every name is checked first, so that an unknown one stops nothing halfway.
        const pressed = sequence.map((name) => {
          const key = parseKey(name);
          if (!key) throw refuse(`There is no key "${name}". Use the type tool for text.`);
          return key;
        });
        return withTabNotice(page, async () => {
          for (let round = 0; round < repeat; round += 1) {
            for (const key of pressed) {
              // After the time limit nothing may go on pressing keys in the background.
              if (signal.aborted) return;
              await checkFocusIsNotPrivate(page);
              await page.keyboard.press(key);
            }
          }
        });
      }),

    fill: (ref: string, value: string | number | boolean, tabId?: string) =>
      act(async () => {
        const field = await element(tab(tabId), ref);
        if (await isPrivateField(field)) {
          throw refuse("This is a password, payment or identity field. Filling it is not allowed.");
        }
        if (typeof value === "boolean") return field.setChecked(value);
        const isSelect = await field.evaluate((node) => node.nodeName === "SELECT");
        if (isSelect) await field.selectOption(String(value));
        else await field.fill(String(value));
      }),

    scroll: (
      at: { readonly x: number; readonly y: number },
      direction: "up" | "down" | "left" | "right",
      amount = 3,
      tabId?: string,
    ) =>
      act(async () => {
        const page = tab(tabId);
        checkPoint(at.x, at.y);
        const distance = Math.min(Math.max(amount, 1), 10) * 100;
        await page.mouse.move(at.x, at.y);
        await page.mouse.wheel(
          direction === "left" ? -distance : direction === "right" ? distance : 0,
          direction === "up" ? -distance : direction === "down" ? distance : 0,
        );
        await page.waitForTimeout(SETTLE_MS);
      }),

    scrollTo: (ref: string, tabId?: string) =>
      act(async () => (await element(tab(tabId), ref)).scrollIntoViewIfNeeded()),

    /** The visible part of the page as a base64 JPEG. */
    screenshot: (tabId?: string) =>
      act(async () => {
        const image = await tab(tabId).screenshot({ type: "jpeg", quality: 60, scale: "css" });
        return image.toString("base64");
      }),

    wait: (seconds: number, tabId?: string) =>
      act(() => tab(tabId).waitForTimeout(Math.min(Math.max(seconds, 0), 30) * 1000)),

    switchTab: (tabId: string) =>
      act(async () => {
        await tab(tabId).bringToFront();
        active = tabId;
      }),

    closeTab: (tabId: string) =>
      act(async () => {
        if (tabs.size === 1) throw refuse("The last tab stays open.");
        await tab(tabId).close();
      }),
  };
});

export type AgentBrowser = Effect.Success<ReturnType<typeof openBrowser>>;
