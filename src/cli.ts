import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeRuntime } from "@effect/platform-node";
import { Console, Effect } from "effect";
import type { RunEvent } from "./agent/events.ts";
import { Model } from "./agent/model.ts";
import { print } from "./agent/print.ts";
import { runGoal } from "./agent/run.ts";
import { settings } from "./settings.ts";

const RECORDING = fileURLToPath(new URL("../public/recording.json", import.meta.url));

/**
 * npm run goal -- "Which year was the Eiffel Tower finished?"
 * With --record in front of the goal, a met goal becomes the recording on the demo page.
 */
const main = Effect.gen(function* () {
  process.exitCode = 1;
  const [first, ...rest] = process.argv.slice(2);
  const record = first === "--record";
  const goal = (record ? rest : [first, ...rest]).join(" ").trim();
  if (!goal) return yield* Console.error('Usage: npm run goal -- [--record] "your goal"');
  const { maxSteps, maxRunSeconds, maxRunDollars, apiKey, model } = yield* settings;
  const events: Array<{ after: number; event: RunEvent }> = [];
  let last = Date.now();
  const { status } = yield* runGoal({
    goal,
    maxSteps,
    maxSeconds: maxRunSeconds,
    maxDollars: maxRunDollars,
    emit: (event) => {
      const now = Date.now();
      events.push({ after: now - last, event });
      last = now;
      const text = print(event);
      return text === undefined ? Effect.void : Console.log(text);
    },
  }).pipe(Effect.provide(Model.layer({ apiKey, model })));
  if (status !== "met") return;
  process.exitCode = 0;
  if (!record) return;
  const recorded = new Date().toLocaleDateString("en-GB", { dateStyle: "long" });
  yield* Effect.promise(() => writeFile(RECORDING, JSON.stringify({ goal, recorded, events })));
  yield* Console.log(`\nSaved as ${RECORDING}`);
});

NodeRuntime.runMain(main);
