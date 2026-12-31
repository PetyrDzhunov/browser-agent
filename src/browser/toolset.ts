import {
  BetaAbstractBrowserToolset20260801,
  type BetaToolsetCallContext as Context,
  ToolError,
} from "@anthropic-ai/sdk/helpers/beta/toolsets";
import type {
  BetaBrowserCloseTabInput,
  BetaBrowserFindInput,
  BetaBrowserFormInputInput,
  BetaBrowserGetPageTextInput,
  BetaBrowserKeyInput,
  BetaBrowserLeftClickInput,
  BetaBrowserNavigateInput,
  BetaBrowserReadPageInput,
  BetaBrowserScreenshotInput,
  BetaBrowserScrollInput,
  BetaBrowserScrollToInput,
  BetaBrowserSwitchTabInput,
  BetaBrowserTypeInput,
  BetaBrowserWaitInput,
} from "@anthropic-ai/sdk/resources/beta";
import { Effect } from "effect";
import type { AgentBrowser, BrowserError, TabInfo } from "./browser.ts";

const run = <A>(action: Effect.Effect<A, BrowserError>): Promise<A> =>
  Effect.runPromise(Effect.result(action)).then((result) => {
    if (result._tag === "Failure") throw new ToolError(result.failure.message);
    return result.success;
  });

/** The API allows both a missing and an empty id for the active tab. */
const tabOf = (input: { readonly tab_id?: string | null }) => input.tab_id || undefined;

const entry = ({ id, url, title, active }: TabInfo) => ({ tab_id: id, url, title, active });

/**
 * The only file that knows the SDK's beta browser toolset: it hands Claude's calls to the browser.
 * Members that are not here, such as uploads and scripts, are switched off by the SDK.
 */
export class BrowserToolset extends BetaAbstractBrowserToolset20260801 {
  private readonly browser: AgentBrowser;

  constructor(browser: AgentBrowser) {
    super({
      browserState: async () => {
        const tabs = await run(browser.tabs);
        return { tabs: tabs.map(entry), state_changes: await run(browser.takeEvents) };
      },
    });
    this.browser = browser;
  }

  protected override navigate(_: Context, input: BetaBrowserNavigateInput) {
    return run(this.browser.navigate(input.url, tabOf(input)));
  }

  protected override read_page(_: Context, input: BetaBrowserReadPageInput) {
    return run(
      this.browser.readPage({
        interactiveOnly: input.filter === "interactive",
        depth: input.depth ?? undefined,
        ref: input.ref ?? undefined,
        tabId: tabOf(input),
      }),
    );
  }

  protected override find(_: Context, input: BetaBrowserFindInput) {
    return run(this.browser.find(input.query, tabOf(input)));
  }

  protected override get_page_text(_: Context, input: BetaBrowserGetPageTextInput) {
    return run(this.browser.pageText(tabOf(input)));
  }

  protected override left_click(_: Context, input: BetaBrowserLeftClickInput) {
    return run(this.browser.click(input.target, tabOf(input), input.modifiers ?? undefined));
  }

  protected override type_(_: Context, input: BetaBrowserTypeInput) {
    return run(this.browser.typeText(input.text, tabOf(input)));
  }

  protected override key(_: Context, input: BetaBrowserKeyInput) {
    return run(this.browser.press(input.text, input.repeat ?? 1, tabOf(input)));
  }

  protected override form_input(_: Context, input: BetaBrowserFormInputInput) {
    return run(this.browser.fill(input.target.ref, input.value, tabOf(input)));
  }

  protected override scroll(_: Context, input: BetaBrowserScrollInput) {
    const { target, scroll_direction, scroll_amount } = input;
    return run(this.browser.scroll(target, scroll_direction, scroll_amount ?? 3, tabOf(input)));
  }

  protected override scroll_to(_: Context, input: BetaBrowserScrollToInput) {
    return run(this.browser.scrollTo(input.target.ref, tabOf(input)));
  }

  protected override async screenshot(_: Context, input: BetaBrowserScreenshotInput) {
    const data = await run(this.browser.screenshot(tabOf(input)));
    return { data, mediaType: "image/jpeg" as const };
  }

  protected override wait(_: Context, input: BetaBrowserWaitInput) {
    return run(this.browser.wait(input.duration, tabOf(input)));
  }

  protected override async list_tabs() {
    return (await run(this.browser.tabs)).map(entry);
  }

  protected override async switch_tab(_: Context, input: BetaBrowserSwitchTabInput) {
    await run(this.browser.switchTab(input.tab_id));
    const tabs = await run(this.browser.tabs);
    const current = tabs.find(({ active }) => active);
    if (!current) throw new ToolError("There is no open tab.");
    return entry(current);
  }

  protected override close_tab(_: Context, input: BetaBrowserCloseTabInput) {
    return run(this.browser.closeTab(input.tab_id));
  }
}
