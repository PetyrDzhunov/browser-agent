import { NodeRuntime } from "@effect/platform-node";
import { Console, Effect } from "effect";
import { Model } from "./agent/model.ts";
import { print } from "./agent/print.ts";
import { runGoal } from "./agent/run.ts";
import { settings } from "./settings.ts";

/** npm run goal -- "Which year was the Eiffel Tower finished?" */
const main = Effect.gen(function* () {
  process.exitCode = 1;
  const goal = process.argv.slice(2).join(" ").trim();
  if (!goal) return yield* Console.error('Usage: npm run goal -- "your goal"');
  const { maxSteps, maxRunSeconds, maxRunDollars, apiKey, model } = yield* settings;
  const { status } = yield* runGoal({
    goal,
    maxSteps,
    maxSeconds: maxRunSeconds,
    maxDollars: maxRunDollars,
    emit: (event) => {
      const text = print(event);
      return text === undefined ? Effect.void : Console.log(text);
    },
  }).pipe(Effect.provide(Model.layer({ apiKey, model })));
  if (status === "met") process.exitCode = 0;
});

NodeRuntime.runMain(main);
