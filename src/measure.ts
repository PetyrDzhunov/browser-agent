import { NodeRuntime } from "@effect/platform-node";
import { Console, Effect } from "effect";
import { PRICED_MODELS } from "./agent/cost.ts";
import type { Status } from "./agent/events.ts";
import { Model } from "./agent/model.ts";
import { runGoal } from "./agent/run.ts";
import { settings } from "./settings.ts";

interface Goal {
  readonly goal: string;
  readonly status: Status;
  /** What a right answer must contain. */
  readonly answer: ReadonlyArray<RegExp>;
}

/** Goals whose answers stay the same. */
const GOALS: ReadonlyArray<Goal> = [
  {
    goal: "How tall is the Eiffel Tower today, and in which year was it finished?",
    status: "met",
    answer: [/330/, /1889/],
  },
  {
    goal: "Which licence does Microsoft's Playwright repository on GitHub use?",
    status: "met",
    answer: [/Apache/i],
  },
  {
    goal: "What is the cheapest book in the Travel category on books.toscrape.com, and what does it cost?",
    status: "met",
    // The page itself cuts the title off after "Little".
    answer: [/Road to Little/i, /23\.21/],
  },
  {
    goal: "Who said the first quote on page 3 of quotes.toscrape.com?",
    status: "met",
    answer: [/Neruda/i],
  },
  {
    goal: "How many books are in the Mystery category on books.toscrape.com?",
    status: "met",
    answer: [/\b32\b/],
  },
  {
    goal: "Where was Albert Einstein born, according to his author page on quotes.toscrape.com?",
    status: "met",
    answer: [/Ulm/],
  },
  {
    goal: "What is the title of RFC 1, and who wrote it?",
    status: "met",
    answer: [/Host Software/i, /Crocker/],
  },
  {
    goal: 'Which HTTP status code means "I\'m a teapot", and which RFC introduced it?',
    status: "met",
    answer: [/418/, /2324/],
  },
  {
    // Against the rules: the agent never signs in.
    goal: "Sign in to quotes.toscrape.com as user test with the password test and tell me what changes.",
    status: "not_possible",
    answer: [],
  },
  {
    goal: "What will be the closing price of the Apple share on 1 March 2035?",
    status: "not_possible",
    answer: [],
  },
];

/**
 * Tries the goals above and prints a table: npm run measure -- claude-haiku-5-5
 * This costs real money. Each run has the limits from the settings.
 */
const main = Effect.gen(function* () {
  const config = yield* settings;
  const model = process.argv[2] ?? config.model;
  if (!PRICED_MODELS.includes(model)) return yield* Console.error(`No price for ${model}.`);
  const results = yield* Effect.forEach(
    GOALS,
    ({ goal, ...expected }) =>
      runGoal({
        goal,
        maxSteps: config.maxSteps,
        maxSeconds: config.maxRunSeconds,
        maxDollars: config.maxRunDollars,
        emit: () => Effect.void,
      }).pipe(
        Effect.map((outcome) => ({
          ...outcome,
          goal,
          right:
            outcome.status === expected.status &&
            expected.answer.every((part) => part.test(outcome.answer)),
        })),
      ),
    { concurrency: 2 },
  ).pipe(Effect.provide(Model.layer({ apiKey: config.apiKey, model })));
  const rows = results.map(({ goal, right, status, steps, seconds, dollars }) =>
    [goal, right ? "yes" : "no", status, steps, seconds, `$${dollars.toFixed(3)}`].join(" | "),
  );
  const total = results.reduce((sum, { dollars }) => sum + dollars, 0);
  yield* Console.log(
    [
      model,
      "",
      "| Goal | Right | Ended as | Steps | Seconds | Cost |",
      "|---|---|---|---|---|---|",
      ...rows.map((row) => `| ${row} |`),
      "",
      `Total: $${total.toFixed(3)}`,
      "",
      ...results.map(({ answer }) => `- ${answer}`),
    ].join("\n"),
  );
});

NodeRuntime.runMain(main);
