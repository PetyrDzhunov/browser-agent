import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect } from "effect";
import type { RunEvent } from "../../src/agent/events.ts";
import { ModelError } from "../../src/agent/model.ts";
import { type RunOptions, runGoal } from "../../src/agent/run.ts";
import { browse, finish, type Reply, say, scripted, tools, verdict } from "../support/model.ts";
import { html, testServer } from "../support/servers.ts";

type Script = Parameters<typeof scripted>;

/** Runs a script against a small site, whose address the script gets. */
const play = Effect.fnUntraced(function* (
  script: (home: string) => Script,
  options: Partial<RunOptions> = {},
) {
  const page = html("<title>Lamps</title><h1>A lamp costs 20 euro</h1>");
  const site = yield* testServer((request, response) => {
    if (request.url === "/old") return response.writeHead(302, { location: "/new" }).end();
    if (request.url?.startsWith("/gone")) response.statusCode = 404;
    return page(request, response);
  });
  const home = `http://127.0.0.1:${site.port}/`;
  const { layer, requests } = scripted(...script(home));
  const events: RunEvent[] = [];
  const outcome = yield* runGoal({
    goal: "What does a lamp cost?",
    maxSteps: 6,
    maxSeconds: 25,
    maxDollars: 1,
    emit: (event) => Effect.sync(() => events.push(event)),
    proxy: { allow: (_, port) => port === site.port },
    ...options,
  }).pipe(Effect.provide(layer));
  expect(events.at(-1)).toEqual({ type: "ended", outcome });
  expect(events.filter(({ type }) => type === "ended")).toHaveLength(1);
  return { home, outcome, events, requests, last: JSON.stringify(requests.at(-1)?.messages) };
});

// One retry for the reason given in browser.test.ts.
describe.concurrent("a run", { retry: 1 }, () => {
  it.live("ends as met with an answer and an opened source", () =>
    Effect.gen(function* () {
      const { home, outcome, events, requests, last } = yield* play((site) => [
        tools(say("I'll open the shop."), browse("navigate", { url: site }), browse("read_page")),
        finish("met", "A lamp costs 20 euro.", `${site}#price`),
        verdict(true, "The page says so."),
      ]);
      expect(outcome).toMatchObject({
        status: "met",
        answer: "A lamp costs 20 euro.",
        sources: [home],
        steps: 2,
      });
      expect(outcome.dollars).toBeCloseTo(0.00045, 6);
      expect(events.map(({ type }) => type)).toEqual([
        "note",
        "action",
        "action",
        "screen",
        "check",
        "ended",
      ]);
      expect(events[1]).toEqual({ type: "action", text: `Open ${home}`, ok: true });
      expect(requests[0]?.messages).toEqual([{ role: "user", content: "What does a lamp cost?" }]);
      expect(JSON.stringify(requests[1]?.messages)).toContain("A lamp costs 20 euro");
      // The check starts fresh: it gets the claim and the page text, and nothing of the run.
      expect(requests[2]?.messages).toHaveLength(1);
      expect(requests[2]).not.toHaveProperty("tools");
      expect(last).toContain("What does a lamp cost?");
      expect(last).toContain('heading \\\\\\"A lamp costs 20 euro');
      expect(last).not.toContain("I'll open the shop.");
    }),
  );

  it.live("does not accept pages that were not opened", () =>
    Effect.gen(function* () {
      const bare = yield* play(() => [finish("met", "10 euro")]);
      expect(bare.outcome.answer).toBe("The agent named no page that shows the answer.");
      const claim = finish("met", "10 euro", "https://example.com/made-up");
      const { outcome, last } = yield* play(() => [claim]);
      expect(outcome).toMatchObject({ status: "not_confirmed", sources: [], steps: 3 });
      expect(last).toContain("Not opened in this run: https://example.com/made-up");
    }),
  );

  it.live("compares the whole address, and counts no page that failed to load", () =>
    Effect.gen(function* () {
      const wrong = (home: string) => [
        `${home}?id=2`,
        `${home}other`,
        `${home}gone`,
        "http://127.0.0.1:1/",
      ];
      const { home, outcome, events, last } = yield* play(
        (site) => [
          tools(browse("navigate", { url: site })),
          tools(browse("navigate", { url: `${site}gone` }), browse("read_page")),
          tools(browse("navigate", { url: "http://127.0.0.1:1/" })),
          tools(browse("list_tabs")),
          finish("met", "20 euro", site, ...wrong(site)),
        ],
        { maxSteps: 9 },
      );
      expect(outcome).toMatchObject({ status: "not_confirmed", sources: [], steps: 7 });
      expect(events).toContainEqual({
        type: "action",
        text: "Open http://127.0.0.1:1/",
        ok: false,
      });
      expect(last).toContain(`Not opened in this run: ${wrong(home).join(", ")}. Open`);
    }),
  );

  it.live("accepts both addresses of a page that sends the browser on", () =>
    Effect.gen(function* () {
      const { home, outcome, requests } = yield* play((site) => [
        tools(browse("navigate", { url: `${site}old` }), browse("get_page_text")),
        finish("met", "20 euro", `${site}old`, `${site}new`),
        verdict(true, "Yes."),
      ]);
      expect(outcome).toMatchObject({ status: "met", steps: 2, sources: [`${home}new`] });
      expect(JSON.parse(String(requests[2]?.messages[0]?.content)).sources).toHaveLength(1);
    }),
  );

  it.live("asks for a source, and lets Claude correct itself", () =>
    Effect.gen(function* () {
      const { home, outcome, requests } = yield* play((site) => [
        finish("met", "20 euro"),
        // Nothing found means nothing read.
        tools(browse("navigate", { url: site }), browse("find", { query: "zebra" })),
        finish("met", "20 euro", site),
        tools(browse("find", { query: "lamp" })),
        finish("met", "20 euro", site),
        verdict(true, "Yes."),
      ]);
      expect(outcome).toMatchObject({ status: "met", steps: 5 });
      const sent = JSON.stringify(requests[4]?.messages);
      expect(sent).toContain("needs at least one source");
      expect(sent).toContain(`Not read in this run: ${home}. Read`);
    }),
  );

  it.live("does not confirm a made-up answer, whatever the reason", () =>
    Effect.gen(function* () {
      const claim = (site: string) => [
        tools(browse("navigate", { url: site }), browse("get_page_text")),
        finish("met", "A lamp costs 5 euro.", site),
      ];
      const twice = (site: string, answer: Reply) => {
        const [read, end] = claim(site);
        return [read, end, answer, end, answer].filter((step) => step !== undefined);
      };
      const wrong = yield* play((site) => twice(site, verdict(false, "It says 20 euro.")));
      expect(wrong.outcome).toMatchObject({
        status: "not_confirmed",
        answer: "It says 20 euro.",
        sources: [],
      });
      expect(wrong.events.at(-2)).toEqual({
        type: "check",
        confirmed: false,
        reason: "It says 20 euro.",
      });
      for (const useless of [
        { content: [say("Yes, confirmed.")] },
        { ...verdict(true, "Yes."), stop_reason: "refusal" as const },
      ]) {
        const { outcome } = yield* play((site) => twice(site, useless));
        expect(outcome).toMatchObject({
          status: "not_confirmed",
          answer: "The answer could not be checked.",
        });
      }
    }),
  );

  it.live("gives one more try after the check, with its reason", () =>
    Effect.gen(function* () {
      const { home, outcome, events, requests } = yield* play((site) => [
        tools(browse("navigate", { url: site }), browse("get_page_text")),
        finish("met", "A lamp costs 20 euro and is red.", site),
        verdict(false, "The page names no colour."),
        finish("met", "A lamp costs 20 euro.", site),
        verdict(true, "It says 20 euro."),
      ]);
      expect(outcome).toMatchObject({
        status: "met",
        answer: "A lamp costs 20 euro.",
        sources: [home],
        steps: 3,
      });
      expect(JSON.stringify(requests[3]?.messages)).toContain("The page names no colour.");
      // The second check does not learn about the first one.
      expect(JSON.stringify(requests[4]?.messages)).not.toContain("colour");
      expect(events.filter(({ type }) => type === "check")).toHaveLength(2);
    }),
  );

  it.live("keeps the reason of the check when there is no room for another try", () =>
    Effect.gen(function* () {
      const { outcome } = yield* play(
        (site) => [
          tools(browse("navigate", { url: site }), browse("get_page_text")),
          finish("met", "A lamp costs 5 euro.", site),
          verdict(false, "It says 20 euro."),
        ],
        { maxSteps: 2 },
      );
      expect(outcome).toMatchObject({ status: "not_confirmed", answer: "It says 20 euro." });
    }),
  );

  it.live("does not start the check without a budget for it", () =>
    Effect.gen(function* () {
      const { outcome, requests } = yield* play((site) => [
        tools(browse("navigate", { url: site }), browse("get_page_text")),
        { ...finish("met", "20 euro", site), usage: { output_tokens: 2_000_000 } },
      ]);
      expect(outcome).toMatchObject({ status: "limit_reached", sources: [] });
      expect(requests).toHaveLength(2);
    }),
  );

  it.live("ends as not possible when Claude says so or declines", () =>
    Effect.gen(function* () {
      const gaveUp = yield* play(() => [finish("not_possible", "This needs a login.")]);
      expect(gaveUp.outcome).toMatchObject({
        status: "not_possible",
        answer: "This needs a login.",
      });
      const declined = yield* play(() => [{ stop_reason: "refusal" }]);
      expect(declined.outcome.status).toBe("not_possible");
    }),
  );

  it.live("skips the rest of a turn after a failure, and goes on", () =>
    Effect.gen(function* () {
      const { outcome, events, requests, last } = yield* play((site) => [
        tools(
          browse("navigate", { url: "file:///etc/passwd" }),
          browse("get_page_text"),
          ...(finish("met", "x", site).content ?? []),
        ),
        finish("not_possible", "No."),
      ]);
      expect(outcome).toMatchObject({ status: "not_possible", steps: 2 });
      expect(events[0]).toMatchObject({ type: "action", ok: false });
      expect(last.match(/Not executed: an earlier action in this turn failed\./g)).toHaveLength(2);
      // The API refuses a request whose results do not match the calls.
      const [, calls, results] = (requests[1]?.messages ?? []).map(
        ({ content }) => content as { id?: string; tool_use_id?: string; toolset_name?: string }[],
      );
      expect(results).toMatchObject([
        { tool_use_id: calls?.[0]?.id, toolset_name: "browser", is_error: true },
        { tool_use_id: calls?.[1]?.id, toolset_name: "browser", is_error: true },
        { tool_use_id: calls?.[2]?.id, is_error: true },
      ]);
      expect(results?.[2]).not.toHaveProperty("toolset_name");
    }),
  );

  it.live("stops at the step limit, after a warning", () =>
    Effect.gen(function* () {
      const { outcome, requests, last } = yield* play((site) => [
        tools(browse("navigate", { url: site })),
      ]);
      expect(outcome).toMatchObject({ status: "limit_reached", steps: 6 });
      expect(requests).toHaveLength(6);
      expect(last.match(/two steps are left/g)).toHaveLength(1);
    }),
  );

  it.live("stops at the budget and at the time limit", () =>
    Effect.gen(function* () {
      const costly = { ...tools(browse("list_tabs")), usage: { output_tokens: 2_000_000 } };
      const budget = yield* play(() => [costly]);
      expect(budget.outcome).toMatchObject({ status: "limit_reached", steps: 1 });
      expect(budget.outcome.answer).toContain("budget");

      const slow = yield* play(() => [tools(browse("wait", { duration: 30 }))], { maxSeconds: 4 });
      expect(slow.outcome).toMatchObject({
        status: "limit_reached",
        answer: "The run took longer than 4 seconds.",
      });
      expect(slow.outcome.seconds).toBeLessThan(15);
    }),
  );

  it.live("stops when the visitor cancels", () =>
    Effect.gen(function* () {
      const { outcome } = yield* play(() => [tools(browse("wait", { duration: 30 }))], {
        cancelled: Effect.sleep("3 seconds"),
      });
      expect(outcome).toMatchObject({ status: "cancelled", sources: [] });

      // The API may charge for an answer that nobody waited for.
      const stopWhenAsked = Effect.fnUntraced(function* (...before: Script) {
        const asked = yield* Deferred.make<void>();
        const silence = Effect.andThen(Deferred.succeed(asked, undefined), Effect.never);
        return yield* play(() => [...before, silence], { cancelled: Deferred.await(asked) });
      });
      const early = yield* stopWhenAsked();
      expect(early.outcome).toMatchObject({ status: "cancelled", steps: 1 });
      expect(early.outcome.dollars).toBeCloseTo(0.035, 6);
      const costly = { ...tools(browse("list_tabs")), usage: { output_tokens: 200_000 } };
      const late = yield* stopWhenAsked(costly);
      expect(late.outcome).toMatchObject({ status: "cancelled", steps: 2 });
      expect(late.outcome.dollars).toBeCloseTo(0.2002, 6);
    }),
  );

  it.live("ends as an error when Claude fails, is cut off or never finishes", () =>
    Effect.gen(function* () {
      const failed = yield* play(() => [
        Effect.fail(new ModelError({ message: "Claude is busy.", cause: "secret detail" })),
      ]);
      expect(failed.outcome).toMatchObject({
        status: "error",
        answer: "Claude is busy.",
      });
      // Without a clear refusal the API may still charge for the request.
      expect(failed.outcome.dollars).toBeCloseTo(0.035, 6);
      let calls = 0;
      const cutOff = Effect.suspend(() => {
        calls += 1;
        return Effect.fail(new ModelError({ message: "Cut off.", free: false }));
      });
      const again = yield* play(() => [cutOff, finish("not_possible", "No.")]);
      expect(again.outcome).toMatchObject({ status: "not_possible", steps: 1 });
      expect(again.outcome.dollars).toBeGreaterThan(0.035);
      const given = yield* play(() => [cutOff]);
      expect(given.outcome).toMatchObject({ status: "error", answer: "Cut off." });
      expect(given.outcome.dollars).toBeCloseTo(0.07, 6);
      expect(calls).toBe(3);
      const poor = yield* play(() => [cutOff], { maxDollars: 0.03 });
      expect(poor.outcome.status).toBe("error");
      expect(calls).toBe(4);
      const refused = yield* play(() => [
        Effect.fail(new ModelError({ message: "No.", free: true })),
      ]);
      expect(refused.outcome.dollars).toBeCloseTo(0, 6);
      const cut = yield* play(() => [{ stop_reason: "max_tokens" }]);
      expect(cut.outcome.status).toBe("error");
      const silent = yield* play(() => [{ content: [say("Done!")] }]);
      expect(silent.outcome).toMatchObject({ status: "error", steps: 3 });
      expect(silent.last).not.toContain("two steps are left");
      const late = yield* play(() => [{ content: [say("Done!")] }], { maxSteps: 3 });
      expect(late.last.match(/two steps are left/g)).toHaveLength(1);
      const useless = yield* play((site) => [finish("met", "", site)]);
      expect(useless.outcome).toMatchObject({ status: "error", steps: 3 });
      expect(useless.last).toContain("Give a status, an answer and a list of sources.");
      const broken = yield* play(() => [Effect.die(new Error("secret detail"))]);
      expect(broken.outcome).toMatchObject({
        status: "error",
        answer: "Something went wrong in the browser.",
      });
      expect(JSON.stringify(broken.events)).not.toContain("secret detail");
    }),
  );

  it.live("takes at most five sources", () =>
    Effect.gen(function* () {
      const sources = ["1", "2", "3", "4", "5", "6"].map((name) => `https://example.com/${name}`);
      const { outcome, last } = yield* play(() => [finish("met", "20 euro", ...sources)]);
      expect(outcome).toMatchObject({ status: "not_confirmed", steps: 3 });
      expect(last).toContain("Name at most 5 sources");
    }),
  );

  it.live("limits the searches and lets the API forget old pages", () =>
    Effect.gen(function* () {
      const { requests } = yield* play(() => [finish("not_possible", "No.")]);
      expect(requests[0]?.tools).toMatchObject([
        { name: "web_search", max_uses: 3 },
        { name: "finish", strict: true },
        { type: "browser_toolset_20260801" },
      ]);
      expect(requests[0]?.context_management?.edits).toMatchObject([
        { type: "clear_tool_uses_20250919" },
      ]);
    }),
  );

  it.live("warns only where the API allows it", () =>
    Effect.gen(function* () {
      const search = {
        type: "server_tool_use",
        id: "s1",
        name: "web_search",
        input: {},
      } as never;
      const found = { type: "web_search_tool_result", tool_use_id: "s1", content: [] } as never;
      const roles = Effect.fnUntraced(function* (...content: never[]) {
        const { requests } = yield* play(
          () => [tools(...content, browse("list_tabs")), finish("not_possible", "No.")],
          { maxSteps: 3 },
        );
        return requests[1]?.messages.map(({ role }) => role);
      });
      expect(yield* roles(search)).toEqual(["user", "assistant", "user"]);
      expect(yield* roles(search, found)).toEqual(["user", "assistant", "user", "system"]);

      const empty = yield* play(() => [{ content: [] }], { maxSteps: 3 });
      expect(empty.requests.at(-1)?.messages.map(({ role }) => role)).toEqual([
        "user",
        "user",
        "system",
      ]);
    }),
  );

  it.live("ends as an error when only the check fails", () =>
    Effect.gen(function* () {
      const { outcome, events } = yield* play((site) => [
        tools(browse("navigate", { url: site }), browse("get_page_text")),
        finish("met", "20 euro", site),
        Effect.fail(new ModelError({ message: "Claude is busy." })),
      ]);
      expect(outcome).toMatchObject({ status: "error", answer: "Claude is busy.", sources: [] });
      expect(events.map(({ type }) => type)).not.toContain("check");
    }),
  );

  it.live("goes on after a paused search without adding a message", () =>
    Effect.gen(function* () {
      const search = {
        type: "server_tool_use",
        id: "s1",
        name: "web_search",
        input: { query: "q" },
      };
      const { events, requests } = yield* play(() => [
        { content: [search as never], stop_reason: "pause_turn" },
        finish("not_possible", "No."),
      ]);
      expect(events[0]).toEqual({ type: "search", query: "q" });
      expect(requests[1]?.messages.map(({ role }) => role)).toEqual(["user", "assistant"]);
    }),
  );
});
