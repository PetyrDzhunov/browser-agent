import { NodeRuntime } from "@effect/platform-node";
import { Console, Effect } from "effect";
import type { RunEvent } from "./agent/events.ts";
import { Model } from "./agent/model.ts";
import { runGoal } from "./agent/run.ts";
import { settings } from "./settings.ts";

const line = (event: RunEvent): string | undefined => {
  switch (event.type) {
    case "note":
      return `  ${event.text}`;
    case "search":
      return `- Search for "${event.query}"`;
    case "action":
      return `- ${event.text}${event.ok ? "" : " (failed)"}`;
    case "screen":
      return undefined;
    case "ended": {
      const { status, answer, sources, steps, seconds, dollars } = event.outcome;
      const cost = `${steps} steps, ${seconds} s, $${dollars.toFixed(4)}`;
      return ["", `${status} (${cost})`, answer, ...sources].join("\n");
    }
  }
};

/** Text from a web page must not be able to control the terminal. */
const plain = (text: string) => text.replace(/[^\P{Cc}\n\t]/gu, "");

/** npm run goal -- "Which year was the Eiffel Tower finished?" */
const main = Effect.gen(function* () {
  const goal = process.argv.slice(2).join(" ").trim();
  if (!goal) return yield* Console.error('Usage: npm run goal -- "your goal"');
  const { maxSteps, maxRunSeconds, maxRunDollars, apiKey, model } = yield* settings;
  yield* runGoal({
    goal,
    maxSteps,
    maxSeconds: maxRunSeconds,
    maxDollars: maxRunDollars,
    emit: (event) => {
      const text = line(event);
      return text === undefined ? Effect.void : Console.log(plain(text));
    },
  }).pipe(Effect.provide(Model.layer({ apiKey, model })));
});

NodeRuntime.runMain(main);
