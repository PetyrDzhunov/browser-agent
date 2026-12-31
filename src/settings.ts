import { Config, Schema } from "effect";
import { PRICED_MODELS } from "./agent/cost.ts";

const PositiveInt = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThan(0));

const PositiveNumber = Schema.FiniteFromString.check(Schema.isGreaterThan(0));

/** Everything the app reads from environment variables. The key stays redacted in logs. */
export const settings = Config.all({
  apiKey: Config.Redacted("ANTHROPIC_API_KEY"),
  model: Config.schema(Schema.Literals(PRICED_MODELS), "AGENT_MODEL").pipe(
    Config.withDefault("claude-haiku-5-5"),
  ),
  maxSteps: Config.schema(PositiveInt, "MAX_STEPS").pipe(Config.withDefault(20)),
  maxRunSeconds: Config.schema(PositiveInt, "MAX_RUN_SECONDS").pipe(Config.withDefault(180)),
  maxRunDollars: Config.schema(PositiveNumber, "MAX_RUN_DOLLARS").pipe(Config.withDefault(0.1)),
  runsPerDay: Config.schema(PositiveInt, "RUNS_PER_DAY").pipe(Config.withDefault(4)),
  dollarsPerDay: Config.schema(PositiveNumber, "DOLLARS_PER_DAY").pipe(Config.withDefault(0.5)),
  /** Render sets this variable on its servers. */
  onRender: Config.Boolean("RENDER").pipe(Config.withDefault(false)),
  port: Config.Port("PORT").pipe(Config.withDefault(3000)),
});

export type Settings = Config.Success<typeof settings>;
