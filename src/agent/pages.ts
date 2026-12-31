import type { BetaToolUseBlock } from "@anthropic-ai/sdk/resources/beta";
import type { PageRead, TabInfo } from "../browser/browser.ts";
import { isWebUrl } from "../safety/browser-rules.ts";

/** What the check may read in total. It keeps the prompt below Haiku's higher price. */
const MAX_TEXT = 120_000;

/** The same page can be written with or without a fragment or a last slash. */
const pageKey = (url: string): string | undefined => {
  const parsed = URL.parse(url);
  // Sources end up as links, so "javascript:" and misleading addresses such as
  // "https://trusted.com@evil.com" are no pages.
  if (!parsed || !isWebUrl(url) || parsed.username || parsed.password) return undefined;
  return `${parsed.host}${parsed.pathname.replace(/\/$/, "")}${parsed.search}`;
};

interface Page {
  readonly url: string;
  readonly texts: string[];
}

/** Remembers which pages were really opened in a run, and the text the agent read on them. */
export class Pages {
  /** Several addresses, such as before and after a redirect, can lead to one page. */
  readonly #pages = new Map<string, Page>();

  #open(url: string, page: Page = { url, texts: [] }): Page | undefined {
    const key = pageKey(url);
    if (key === undefined) return undefined;
    const known = this.#pages.get(key) ?? page;
    this.#pages.set(key, known);
    return known;
  }

  /** Call it after every action that worked, with the tabs as they are now. */
  record(call: BetaToolUseBlock, tabs: ReadonlyArray<TabInfo>, reads: ReadonlyArray<PageRead>) {
    for (const { url, failed } of tabs) if (!failed) this.#open(url);
    for (const { url, failed, text } of reads) {
      const page = failed ? undefined : this.#open(url);
      if (page && !page.texts.includes(text)) page.texts.push(text);
    }
    // The page may have sent the browser on, so the address Claude asked for counts as well.
    const { url, tab_id } = call.input as { url?: unknown; tab_id?: unknown };
    const tab = tabs.find(({ id, active }) => (tab_id ? id === tab_id : active));
    if (call.name === "navigate" && typeof url === "string" && tab && !tab.failed) {
      const page = this.#open(tab.url);
      if (page) this.#open(/^https?:/i.test(url) ? url : `https://${url}`, page);
    }
  }

  #find = (url: string) => this.#pages.get(pageKey(url) ?? "");

  isOpened = (url: string): boolean => this.#find(url) !== undefined;

  isRead = (url: string): boolean => (this.#find(url)?.texts.length ?? 0) > 0;

  /**
   * The pages behind these addresses, each once and under the address that it really has. Of very
   * long texts the end is kept, because the agent reads until it finds the answer.
   */
  collect(urls: ReadonlyArray<string>): ReadonlyArray<{ url: string; text: string }> {
    const pages = [...new Set(urls.flatMap((url) => this.#find(url) ?? []))];
    const limit = Math.floor(MAX_TEXT / pages.length);
    return pages.map(({ url, texts }) => ({ url, text: texts.join("\n\n").slice(-limit) }));
  }
}
