import type {
  BetaContentBlockParam,
  BetaMessageParam,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
  BetaUsage,
} from "@anthropic-ai/sdk/resources/beta";
import { Data, Effect, Schema } from "effect";
import { type AgentBrowser, openBrowser } from "../browser/browser.ts";
import { BrowserToolset } from "../browser/toolset.ts";
import type { ProxyOptions } from "../safety/proxy.ts";
import { checkAnswer } from "./check.ts";
import { costOf, guessCost, MAX_TOKENS } from "./cost.ts";
import { describe, type Outcome, type RunEvent, type Status } from "./events.ts";
import { Model, type ModelError, type ModelRequest } from "./model.ts";
import { Pages } from "./pages.ts";
import { Finish, finishTool, systemPrompt, webSearch } from "./prompt.ts";

export interface RunOptions {
  readonly goal: string;
  readonly maxSteps: number;
  readonly maxSeconds: number;
  readonly maxDollars: number;
  readonly emit: (event: RunEvent) => Effect.Effect<void>;
  /** Completes when the visitor stops the run. */
  readonly cancelled?: Effect.Effect<unknown>;
  /** Tests let the browser reach their own local site. */
  readonly proxy?: ProxyOptions;
}

type Ending = Pick<Outcome, "status" | "answer" | "sources">;

class ToolCrash extends Data.TaggedError("ToolCrash")<{ readonly cause: unknown }> {}

const SKIPPED = "Not executed: an earlier action in this turn failed.";
const MAX_REMINDERS = 2;
const MAX_SOURCES = 5;
/** Often the answer is right and only holds something extra that the pages don't show. */
const SECOND_TRY =
  "You have one more try. Leave out everything that the named pages don't show, or read more, and call finish again. If the answer was wrong, correct it.";
const OVER_BUDGET = "The run used up its budget.";

const ending = (status: Status, answer: string, sources: ReadonlyArray<string> = []): Ending => ({
  status,
  answer,
  sources,
});

/** Asks Claude for the next step until the run has an ending. */
const work = Effect.fnUntraced(function* (
  options: RunOptions,
  browser: AgentBrowser,
  spent: { steps: number; dollars: number },
) {
  const model = yield* Model;
  const toolset = new BrowserToolset(browser);
  const pages = new Pages();
  const today = new Date().toISOString().slice(0, 10);
  const messages: BetaMessageParam[] = [{ role: "user", content: options.goal }];
  let lastCost = 0;
  /**
   * Counts a guess until the real cost is known, so that a stopped run is not free of charge. A
   * request that broke off is sent once more, and its guess stays counted.
   */
  const paid = <A extends { readonly usage: BetaUsage }, R>(
    call: Effect.Effect<A, ModelError, R>,
  ) =>
    Effect.retry(payOnce(call), {
      while: ({ free }) => free === false && spent.dollars < options.maxDollars,
      times: 1,
    });
  const payOnce = Effect.fnUntraced(function* <A extends { readonly usage: BetaUsage }, R>(
    call: Effect.Effect<A, ModelError, R>,
  ) {
    const guess = guessCost(model.name, lastCost);
    spent.dollars += guess;
    const reply = yield* call.pipe(
      Effect.tapError(({ free }) =>
        Effect.sync(() => {
          if (free) spent.dollars -= guess;
        }),
      ),
    );
    lastCost = costOf(model.name, reply.usage);
    spent.dollars += lastCost - guess;
    return reply;
  });
  const request: ModelRequest = {
    max_tokens: MAX_TOKENS,
    system: systemPrompt(today),
    tools: [webSearch, finishTool, toolset.toJSON()],
    messages,
    output_config: { effort: "medium" },
    cache_control: { type: "ephemeral" },
    // The API drops old page contents itself. Claude's thinking is only valid while the history we
    // send stays unchanged, and Haiku costs five times as much above 100,000 tokens.
    betas: ["context-management-2025-06-27"],
    context_management: {
      edits: [
        {
          type: "clear_tool_uses_20250919",
          trigger: { type: "input_tokens", value: 50_000 },
          keep: { type: "tool_uses", value: 4 },
          clear_at_least: { type: "input_tokens", value: 15_000 },
        },
      ],
    },
  };

  const useBrowser = Effect.fnUntraced(function* (call: BetaToolUseBlock) {
    const result = yield* Effect.tryPromise({
      try: () => toolset.toolResult(call),
      catch: (cause) => new ToolCrash({ cause }),
    });
    const ok = result.is_error !== true;
    yield* options.emit({ type: "action", text: describe(call.name, call.input), ok });
    if (ok) pages.record(call, yield* browser.tabs, yield* browser.takeReads);
    return result;
  });

  /** Lets the visitor see the page. A page that gives no picture must not stop the run. */
  const show = Effect.gen(function* () {
    const active = (yield* browser.tabs).find((tab) => tab.active);
    if (!active?.url.startsWith("http")) return;
    yield* options.emit({ type: "screen", url: active.url, jpeg: yield* browser.screenshot() });
  }).pipe(Effect.ignore);

  /** A second look by a model call that did not see the run. */
  const confirm = Effect.fnUntraced(function* (answer: string, sources: ReadonlyArray<string>) {
    if (spent.dollars >= options.maxDollars) return ending("limit_reached", OVER_BUDGET);
    const read = pages.collect(sources);
    const claim = { goal: options.goal, answer, sources: read };
    const { confirmed, reason } = yield* paid(checkAnswer(claim, today));
    yield* options.emit({ type: "check", confirmed, reason });
    if (!confirmed) return ending("not_confirmed", reason);
    return ending(
      "met",
      answer,
      read.map(({ url }) => url),
    );
  });

  /** Why a met goal cannot be checked yet, in words for the visitor and for Claude. */
  const missing = (sources: ReadonlyArray<string>): [string, string] | undefined => {
    if (sources.length === 0) {
      return [
        "The agent named no page that shows the answer.",
        "A met goal needs at least one source that you opened in this run.",
      ];
    }
    if (sources.length > MAX_SOURCES) {
      return [
        "The agent named too many pages.",
        `Name at most ${MAX_SOURCES} sources, the ones that show the answer best.`,
      ];
    }
    const unopened = sources.filter((source) => !pages.isOpened(source));
    if (unopened.length > 0) {
      return [
        "The agent named pages that it did not open.",
        `Not opened in this run: ${unopened.join(", ")}. Open them, or name the pages you did open.`,
      ];
    }
    const unread = sources.filter((source) => !pages.isRead(source));
    if (unread.length === 0) return undefined;
    return [
      "The agent did not read the pages that it named.",
      `Not read in this run: ${unread.join(", ")}. Read the part with the answer with get_page_text or find.`,
    ];
  };

  let reminders = 0;
  /** Corrects Claude, but not for ever. */
  const mayRemind = () => {
    reminders += 1;
    return reminders <= MAX_REMINDERS;
  };

  /** How the run ends when the second try finds no room or no better answer. */
  let rejected: Ending | undefined;
  let warned = false;
  const warnBeforeTheEnd = () => {
    if (warned || options.maxSteps - spent.steps > 2) return;
    warned = true;
    messages.push({
      role: "system",
      content: "At most two steps are left. Call finish now with what the opened pages show.",
    });
  };

  while (true) {
    if (spent.steps >= options.maxSteps) {
      return (
        rejected ?? ending("limit_reached", `The run used all of its ${options.maxSteps} steps.`)
      );
    }
    if (spent.dollars >= options.maxDollars) {
      return rejected ?? ending("limit_reached", OVER_BUDGET);
    }
    spent.steps += 1;
    const reply = yield* paid(model.reply({ ...request, messages: [...messages] }));
    // An empty message is refused by the API, and there is nothing in it to remember.
    if (reply.content.length > 0) {
      messages.push({ role: "assistant", content: reply.content as BetaContentBlockParam[] });
    }

    for (const block of reply.content) {
      if (block.type === "text" && block.text.trim()) {
        yield* options.emit({ type: "note", text: block.text.trim() });
      }
      if (block.type === "server_tool_use" && block.name === "web_search") {
        const { query } = block.input as { query?: unknown };
        yield* options.emit({ type: "search", query: String(query ?? "") });
      }
    }

    if (reply.stop_reason === "refusal") {
      return ending("not_possible", "Claude declined to work on this goal.");
    }
    if (reply.stop_reason === "pause_turn") continue;
    if (reply.stop_reason === "end_turn") {
      if (!mayRemind()) return ending("error", "The agent stopped without a result.");
      // After an empty answer the warning is still last, and only Claude may follow it.
      if (messages.at(-1)?.role === "system") continue;
      messages.push({ role: "user", content: "Go on, or call finish to end the run." });
      warnBeforeTheEnd();
      continue;
    }
    if (reply.stop_reason !== "tool_use") {
      yield* Effect.logError("Unexpected end of an answer", reply.stop_reason);
      return ending("error", "Claude's answer was cut off.");
    }

    const results: BetaToolResultBlockParam[] = [];
    let failed = false;
    let usedBrowser = false;
    for (const call of reply.content) {
      if (call.type !== "tool_use") continue;
      const answer = (content: string): BetaToolResultBlockParam => ({
        type: "tool_result",
        tool_use_id: call.id,
        ...(call.toolset_name ? { toolset_name: call.toolset_name } : {}),
        is_error: true,
        content,
      });
      if (failed) {
        results.push(answer(SKIPPED));
      } else if (call.toolset_name) {
        const result = yield* useBrowser(call);
        usedBrowser = true;
        failed = result.is_error === true;
        results.push(result);
      } else if (call.name === "finish") {
        const finish = Schema.decodeUnknownOption(Finish)(call.input);
        if (finish._tag === "None") {
          if (!mayRemind()) return ending("error", "The agent gave no usable result.");
          results.push(answer("Give a status, an answer and a list of sources."));
          failed = true;
          continue;
        }
        const { status, answer: text, sources } = finish.value;
        if (status === "not_possible") return ending(status, text);
        const problem = missing(sources);
        if (!problem) {
          const end = yield* confirm(text, sources);
          if (end.status !== "not_confirmed" || rejected) return end;
          rejected = end;
          results.push(answer(`Your answer was not confirmed: ${end.answer} ${SECOND_TRY}`));
          failed = true;
          continue;
        }
        const [reason, correction] = problem;
        if (!mayRemind()) return ending("not_confirmed", reason);
        results.push(answer(correction));
        failed = true;
      } else {
        results.push(answer(`There is no tool ${call.name}.`));
        failed = true;
      }
    }
    messages.push({ role: "user", content: results });
    // A search asked for together with other tools runs next, and nothing may come before it.
    const searches = reply.content.filter(({ type }) => type === "server_tool_use").length;
    const searched = reply.content.filter(({ type }) => type === "web_search_tool_result").length;
    if (searches === searched) warnBeforeTheEnd();
    if (usedBrowser) yield* show;
  }
});

/** Works towards one goal in a fresh browser. It never fails: every run has exactly one ending. */
export const runGoal = Effect.fn("runGoal")(function* (options: RunOptions) {
  const started = Date.now();
  const spent = { steps: 0, dollars: 0 };
  const end: Ending = yield* openBrowser(options.proxy).pipe(
    Effect.flatMap((browser) => work(options, browser, spent)),
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: `${options.maxSeconds} seconds`,
      orElse: () =>
        Effect.succeed(
          ending("limit_reached", `The run took longer than ${options.maxSeconds} seconds.`),
        ),
    }),
    Effect.raceFirst(
      Effect.as(options.cancelled ?? Effect.never, ending("cancelled", "The run was stopped.")),
    ),
    Effect.catchTag("ModelError", ({ message }) => Effect.succeed(ending("error", message))),
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logError("The run broke down", cause),
        ending("error", "Something went wrong in the browser."),
      ),
    ),
  );
  const outcome: Outcome = {
    ...end,
    ...spent,
    seconds: Math.round((Date.now() - started) / 1000),
  };
  yield* options.emit({ type: "ended", outcome });
  return outcome;
});
